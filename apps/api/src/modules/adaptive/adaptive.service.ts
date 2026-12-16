import { prisma } from "../../infrastructure/prisma.js";
import { buildAdaptiveProfile, type AdaptiveProfile } from "./adaptive-learning.js";
import { buildBehavioralLearningProfile } from "./behavior-learning.js";
import { getWorkspaceAccess } from "../workspaces/workspace-access.js";

const OBSERVATION_DAYS = 180;

export async function getAdaptiveProfile(userId: string, now = new Date(), requestedWorkspaceId?: string): Promise<AdaptiveProfile> {
  const since = new Date(now.getTime() - OBSERVATION_DAYS * 24 * 60 * 60 * 1000);
  const workspace = await getWorkspaceAccess(userId, requestedWorkspaceId);
  const workspaceId = workspace.id;
  const [user, sessions, tasks] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { timezone: true } }),
    prisma.focusSession.findMany({
      where: { userId, workspaceId, mode: "focus", status: "completed", startedAt: { gte: since, lte: now } },
      select: {
        taskId: true,
        mode: true,
        status: true,
        elapsedSeconds: true,
        startedAt: true,
        qualityRating: true,
        distractionCount: true,
      },
      orderBy: { startedAt: "desc" },
      take: 2000,
    }),
    prisma.task.findMany({
      where: { workspaceId, ...(workspace.type === "team" ? { assigneeId: userId } : {}), status: "done", completedAt: { gte: since, lte: now }, estimatedMinutes: { not: null } },
      select: { id: true, status: true, estimatedMinutes: true, completedAt: true, energyRequirement: true, focusRequirement: true },
      orderBy: { completedAt: "desc" },
      take: 1000,
    }),
  ]);
  return buildAdaptiveProfile({ timezone: user.timezone, now, sessions, tasks });
}

const BEHAVIOR_OBSERVATION_DAYS = 180;

/** Read-only behavior signals derived from existing tasks, calendar blocks and focus sessions. */
export async function getBehavioralLearningProfile(userId: string, now = new Date(), requestedWorkspaceId?: string) {
  const since = new Date(now.getTime() - BEHAVIOR_OBSERVATION_DAYS * 24 * 60 * 60 * 1000);
  const workspace = await getWorkspaceAccess(userId, requestedWorkspaceId);
  const workspaceId = workspace.id;
  const [user, blocks, tasks, focusSessions, events] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { timezone: true } }),
    prisma.scheduleBlock.findMany({
      where: {
        userId,
        workspaceId,
        startsAt: { gte: since, lte: now },
        status: { in: ["completed", "missed", "cancelled", "planned"] },
      },
      select: { status: true, startsAt: true, endsAt: true },
      orderBy: { startsAt: "desc" },
      take: 2000,
    }),
    prisma.task.findMany({
      where: { workspaceId, ...(workspace.type === "team" ? { assigneeId: userId } : {}), status: "done", completedAt: { gte: since, lte: now }, dueAt: { not: null } },
      select: { dueAt: true, completedAt: true },
      orderBy: { completedAt: "desc" },
      take: 1000,
    }),
    prisma.focusSession.findMany({
      where: { userId, workspaceId, mode: "focus", status: "completed", startedAt: { gte: since, lte: now } },
      select: { startedAt: true, elapsedSeconds: true, qualityRating: true, status: true },
      orderBy: { startedAt: "desc" },
      take: 2000,
    }),
    prisma.behaviorEvent.findMany({
      where: { userId, occurredAt: { gte: since, lte: now } },
      select: { eventType: true, occurredAt: true },
      orderBy: { occurredAt: "desc" },
      take: 5000,
    }),
  ]);

  return buildBehavioralLearningProfile({
    timezone: user.timezone,
    blocks,
    tasks,
    focusSessions,
    events,
  });
}

const PREDICTIVE_HORIZON_DAYS = 14;

/** Read-only forecast of schedule and deadline risks; no task or calendar writes occur. */
export async function getPredictiveIntelligence(userId: string, now = new Date(), requestedWorkspaceId?: string) {
  const workspace = await getWorkspaceAccess(userId, requestedWorkspaceId);
  const workspaceId = workspace.id;
  const { buildPredictiveIntelligence } = await import("./predictive-intelligence.js");
  const horizonEnd = new Date(now.getTime() + PREDICTIVE_HORIZON_DAYS * 24 * 60 * 60 * 1000);
  const staleWindowStart = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const [user, tasks, blocks] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { timezone: true } }),
    prisma.task.findMany({
      where: {
        workspaceId,
        ...(workspace.type === "team" ? { assigneeId: userId } : {}),
        status: { in: ["todo", "in_progress"] },
        dueAt: { not: null, lte: horizonEnd },
      },
      select: { id: true, title: true, priority: true, status: true, dueAt: true, estimatedMinutes: true },
      orderBy: [{ dueAt: "asc" }, { priority: "desc" }],
      take: 1000,
    }),
    prisma.scheduleBlock.findMany({
      where: {
        userId,
        workspaceId,
        status: "planned",
        startsAt: { gte: staleWindowStart, lte: horizonEnd },
      },
      select: { id: true, taskId: true, title: true, startsAt: true, endsAt: true, status: true },
      orderBy: { startsAt: "asc" },
      take: 2000,
    }),
  ]);

  return buildPredictiveIntelligence({
    now,
    timezone: user.timezone,
    horizonDays: PREDICTIVE_HORIZON_DAYS,
    // The Prisma query above already restricts rows to these two statuses.
    // Materialize the narrowed DTO shape for the predictive engine.
    tasks: tasks.map((task) => ({ ...task, status: task.status as "todo" | "in_progress" })),
    blocks,
  });
}
