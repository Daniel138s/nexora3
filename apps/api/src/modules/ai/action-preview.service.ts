import { AppError } from "../../common/errors/app-error.js";
import { prisma } from "../../infrastructure/prisma.js";

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function proposalArgs(tool: string, args: unknown): { proposalId: string; scenarioId: string } | null {
  if (tool !== "commit_schedule" || !isRecord(args)) return null;
  const proposalId = stringValue(args.proposalId);
  const scenarioId = stringValue(args.scenarioId);
  return proposalId && scenarioId ? { proposalId, scenarioId } : null;
}

/**
 * An approval for calendar content that is still in the future has not gone
 * stale: it can be reviewed and applied exactly as prepared. Never expire such
 * an action before the earliest block it would write, so a user who comes back
 * later can still approve the plan that was shown to them. Content in the past
 * keeps the plain TTL (it will fail policy checks anyway).
 */
function contentWindowExpiry(tool: string, args: unknown, defaultExpiry: Date): Date {
  if (tool !== "commit_schedule" || !isRecord(args)) return defaultExpiry;
  const starts = asArray(args.blocks)
    .filter(isRecord)
    .map((block) => {
      // Validated tool args may already hold Date instances, not ISO strings.
      const raw = block.startsAt;
      if (raw instanceof Date) return raw;
      const text = stringValue(raw);
      return text ? new Date(text) : undefined;
    })
    .filter((date): date is Date => date !== undefined && Number.isFinite(date.getTime()))
    .sort((a, b) => a.getTime() - b.getTime());
  const earliest = starts[0];
  if (!earliest || earliest.getTime() <= defaultExpiry.getTime()) return defaultExpiry;
  return earliest;
}

/**
 * A My Work proposal expires before the general 24-hour action TTL. Keep the
 * approval window aligned with the proposal so the user is never shown an
 * apparently valid approval that can no longer be committed.
 */
export async function resolvePendingActionExpiry(
  userId: string,
  tool: string,
  args: unknown,
  now: Date,
  defaultTtlMs: number,
): Promise<Date> {
  const defaultExpiry = contentWindowExpiry(tool, args, new Date(now.getTime() + defaultTtlMs));
  const proposal = proposalArgs(tool, args);
  if (!proposal) return defaultExpiry;

  const record = await prisma.schedulePlanProposal.findFirst({
    where: { id: proposal.proposalId, userId },
    select: { status: true, expiresAt: true },
  });
  if (!record || record.status !== "draft" || record.expiresAt <= now) {
    throw AppError.conflict("This My Work schedule proposal has expired or is no longer available. Generate a fresh proposal.", "SCHEDULE_PLAN_EXPIRED");
  }
  return record.expiresAt < defaultExpiry ? record.expiresAt : defaultExpiry;
}

/** Load the canonical, server-stored details shown in the approval review UI. */
export async function getPendingActionPreview(userId: string, tool: string, args: unknown) {
  const selected = proposalArgs(tool, args);
  if (!selected) return undefined;

  const record = await prisma.schedulePlanProposal.findFirst({
    where: { id: selected.proposalId, userId },
    select: { status: true, expiresAt: true, proposal: true },
  });
  if (!record) return {
    kind: "my_work_schedule" as const,
    available: false,
    scenarioId: selected.scenarioId,
    scenarioTitle: selected.scenarioId,
    taskSummary: null,
    metrics: null,
    tradeoffs: [],
    totalBlocks: 0,
    blocks: [],
    totalUnscheduled: 0,
    unscheduled: [],
    warnings: [],
    rescheduling: null,
  };

  const stored = isRecord(record.proposal) ? record.proposal : {};
  const scenarios = asArray(stored.scenarios).filter(isRecord);
  const scenario = scenarios.find((item) => item.id === selected.scenarioId);
  const scenarioProposal: JsonRecord = scenario && isRecord(scenario.proposal) ? scenario.proposal : {};
  const recovery = scenario && isRecord(scenario.rescheduling) ? scenario.rescheduling : null;
  const rawBlocks = asArray(scenarioProposal.blocks);
  const rawUnscheduled = asArray(scenarioProposal.unscheduled);
  const blocks = rawBlocks.slice(0, 20).filter(isRecord).map((block) => ({
    taskId: stringValue(block.taskId) ?? null,
    title: stringValue(block.title) ?? "Scheduled work",
    startsAt: stringValue(block.startsAt) ?? null,
    endsAt: stringValue(block.endsAt) ?? null,
    source: stringValue(block.source) ?? null,
    workspaceName: stringValue(block.workspaceName) ?? null,
    projectName: stringValue(block.projectName) ?? null,
  }));
  const unscheduled = rawUnscheduled.slice(0, 8).filter(isRecord).map((item) => ({
    title: stringValue(item.title) ?? "Unscheduled task",
    reason: stringValue(item.reason) ?? "Could not be scheduled",
  }));

  return {
    kind: "my_work_schedule" as const,
    available: Boolean(scenario),
    status: record.status,
    proposalExpiresAt: record.expiresAt.toISOString(),
    scenarioId: selected.scenarioId,
    scenarioTitle: scenario ? stringValue(scenario.title) ?? selected.scenarioId : selected.scenarioId,
    taskSummary: isRecord(stored.taskSummary) ? stored.taskSummary : null,
    metrics: scenario && isRecord(scenario.metrics) ? scenario.metrics : null,
    tradeoffs: scenario ? asArray(scenario.tradeoffs).slice(0, 5) : [],
    totalBlocks: rawBlocks.length,
    blocks,
    totalUnscheduled: rawUnscheduled.length,
    unscheduled,
    warnings: asArray(scenarioProposal.warnings).slice(0, 5),
    rescheduling: recovery ? { ...recovery, taskActions: asArray(recovery.taskActions).slice(0, 8) } : null,
  };
}
