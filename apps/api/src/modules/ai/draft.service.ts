import { AppError } from "../../common/errors/app-error.js";
import { pageMeta } from "../../common/http/schemas.js";
import { recordAudit } from "../../common/utils/audit.js";
import { lockUserMutation } from "../../common/utils/lock-user.js";
import { enqueueScheduleTrigger } from "../schedule/schedule-trigger.service.js";
import { endOfLocalDay, startOfLocalDay, toLocalIsoDate } from "../../common/utils/time.js";
import { prisma, type Prisma } from "../../infrastructure/prisma.js";
import { getPreferences } from "../users/user.service.js";
import {
  clarifySchema,
  goalPlanSchema,
  replanSchema,
  type ClarifyRequest,
  type GoalPlan,
  type PlanRequest,
  type Replan,
} from "./ai.schema.js";
import { validateGoalPlan, validateReplan } from "./plan-validation.js";
import { CLARIFY_SYSTEM, PLAN_SYSTEM, REPLAN_SYSTEM, userData } from "./prompts.js";
import { generateParsedStructured, generateValidated } from "./structured.js";
import { buildWorkspaceContext } from "./workspace-context.js";
import { canManageWorkspace, getPersonalWorkspaceId, getWorkspaceAccess } from "../workspaces/workspace-access.js";
import { calculateKeyResultProgress } from "../goals/goal-progress.js";
import { assertPlanCapacity } from "../billing/entitlements.js";
import { normalizeDialogueText } from "./dialogue-intelligence.js";

async function userContext(userId: string, now = new Date()) {
  const [user, preferences] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { timezone: true } }),
    getPreferences(userId),
  ]);
  const weeklyAvailabilityMinutes = preferences.availability.reduce((sum, w) => {
    const [sh, sm] = w.start.split(":").map(Number) as [number, number];
    const [eh, em] = w.end.split(":").map(Number) as [number, number];
    return sum + (eh * 60 + em - (sh * 60 + sm));
  }, 0);

  return {
    timezone: user.timezone,
    locale: preferences.locale,
    today: toLocalIsoDate(now, user.timezone),
    weeklyAvailabilityMinutes,
    preferences,
  };
}

export async function clarifyGoal(userId: string, input: ClarifyRequest) {
  const ctx = await userContext(userId);
  return generateParsedStructured({
    userId,
    feature: "goal_clarification",
    name: "clarify_goal",
    description: "Ask clarifying questions about the user's goal.",
    system: CLARIFY_SYSTEM(ctx.locale),
    prompt: `Today is ${ctx.today}.\n${userData("goal", input)}`,
    schema: clarifySchema,
    context: { goalText: input.goal },
    maxOutputTokens: 768,
  });
}

export type DraftDto = Awaited<ReturnType<typeof getDraft>>;

export async function createGoalPlanDraft(userId: string, input: PlanRequest, now = new Date(), requestedWorkspaceId?: string, signal?: AbortSignal) {
  const ctx = await userContext(userId, now);
  const workspaceId = requestedWorkspaceId ?? await getPersonalWorkspaceId(userId);
  const workspaceAccess = await getWorkspaceAccess(userId, workspaceId);
  const timezone = workspaceAccess.timezone;
  const today = toLocalIsoDate(now, timezone);

  if (input.deadline <= today) {
    throw AppError.unprocessable("The deadline must be in the future.");
  }
  const weeklyCapacityMinutes = input.weeklyHours
    ? Math.round(input.weeklyHours * 60)
    : ctx.weeklyAvailabilityMinutes;
  const workspace = await buildWorkspaceContext(userId, timezone, ctx.preferences, now, workspaceId, {
    // Learning plans are not scheduling requests; calendar data is read only
    // after the user asks to schedule concrete, approved tasks.
    includeCalendar: !input.goalContextId,
  });

  const { value, warnings } = await generateValidated({
    userId,
    feature: "goal_plan",
    name: "goal_plan",
    description: "A structured plan of milestones and tasks for the user's goal.",
    system: PLAN_SYSTEM(ctx.locale),
    prompt:
      `Today is ${today}. The goal deadline is ${input.deadline}. ` +
      `Weekly time available (minutes): ${weeklyCapacityMinutes}. Treat this as the user's maximum ` +
      `availability, not necessarily free time; review existing commitments before estimating feasibility. ` +
      (input.milestoneWeeks
        ? `Return exactly ${input.milestoneWeeks} consecutive weekly milestones, one per week. ` +
          `Each milestone must have a measurable deliverable and no more than three substantial tasks. `
        : "") +
      `If the user's skill level was not stated, do not present one as fact; label a starting level as an assumption.\n` +
      `${userData("goal", input)}\n${userData("current_workspace", workspace)}`,
    schema: goalPlanSchema,
    context: { goalText: input.goal, today, deadline: input.deadline, locale: ctx.locale },
    maxOutputTokens: 2300,
    ...(signal ? { signal } : {}),
    check: (plan) => {
      const validation = validateGoalPlan(plan, { today, weeklyCapacityMinutes });
      if (input.milestoneWeeks && plan.milestones.length !== input.milestoneWeeks) {
        validation.errors.push(`Expected exactly ${input.milestoneWeeks} weekly milestones.`);
      }
      return validation;
    },
  });

  if (signal?.aborted) throw new AppError("The AI request was cancelled.", 499, { code: "AI_CANCELLED" });
  const draftInput = { ...input, workspaceId, timezone, today } as Prisma.InputJsonValue;
  const { draft, updated } = await prisma.$transaction(async (tx) => {
    // Keep retries/concurrent repeated requests from creating duplicate drafts
    // for one user and workspace-scoped active goal.
    await lockUserMutation(tx, userId);
    if (input.goalContextId) {
      const candidates = await tx.aiDraft.findMany({
        where: { userId, kind: "goal_plan", status: "draft" },
        orderBy: { createdAt: "desc" },
        take: 30,
      });
      const existing = candidates.find((candidate) => candidate.input && typeof candidate.input === "object"
        && !Array.isArray(candidate.input)
        && (candidate.input as Record<string, unknown>).workspaceId === workspaceId
        && ((candidate.input as Record<string, unknown>).goalContextId === input.goalContextId
          || (typeof (candidate.input as Record<string, unknown>).goal === "string"
            && normalizeDialogueText((candidate.input as Record<string, unknown>).goal as string) === normalizeDialogueText(input.goal))));
      if (existing) {
        const draft = await tx.aiDraft.update({
          where: { id: existing.id },
          data: { input: draftInput, plan: value as Prisma.InputJsonValue, warnings },
        });
        return { draft, updated: true };
      }
    }
    const draft = await tx.aiDraft.create({
      data: { userId, kind: "goal_plan", input: draftInput, plan: value as Prisma.InputJsonValue, warnings },
    });
    return { draft, updated: false };
  });
  await recordAudit({ userId, action: updated ? "ai.draft_updated" : "ai.draft_created", entity: "AiDraft", entityId: draft.id });
  return draft;
}

export async function createReplanDraft(userId: string, goalId: string, reason?: string, now = new Date(), requestedWorkspaceId?: string) {
  const workspaceId = requestedWorkspaceId ?? await getPersonalWorkspaceId(userId);
  const access = await getWorkspaceAccess(userId, workspaceId);
  const goal = await prisma.goal.findFirst({ where: { id: goalId, workspaceId } });
  if (!goal) throw AppError.notFound("Goal");
  if (goal.ownerId !== userId && !canManageWorkspace(access.role)) throw new AppError("Only the goal owner or a workspace admin can re-plan this goal", 403);
  if (!goal.deadline) throw AppError.unprocessable("Re-planning needs a goal deadline.");

  const ctx = await userContext(userId, now);
  const timezone = access.timezone;
  const today = toLocalIsoDate(now, timezone);
  const deadline = toLocalIsoDate(goal.deadline, timezone);
  if (deadline <= today) throw AppError.unprocessable("The goal deadline has already passed.");

  const openTasks = await prisma.task.findMany({
    where: { workspaceId, goalId, status: { in: ["todo", "in_progress"] } },
    select: { id: true, title: true, dueAt: true, estimatedMinutes: true, status: true, userId: true, assigneeId: true },
    orderBy: { createdAt: "asc" },
    take: 100,
  });
  if (openTasks.length === 0) throw AppError.unprocessable("This goal has no open tasks to re-plan.");
  if (access.type === "team" && !canManageWorkspace(access.role) && openTasks.some((task) => (task.assigneeId ?? task.userId) !== userId)) {
    throw new AppError("A team member can only re-plan tasks they own; ask a workspace admin to re-plan the shared goal", 403);
  }

  const missedBlocks = await prisma.scheduleBlock.count({
    where: { userId, status: "missed", task: { workspaceId, goalId } },
  });

  const taskView = openTasks.map((t) => ({
    id: t.id,
    title: t.title,
    status: t.status,
    dueDate: t.dueAt ? toLocalIsoDate(t.dueAt, timezone) : null,
    estimatedMinutes: t.estimatedMinutes,
  }));
  const openTaskIds = new Set<string>(openTasks.map((t) => t.id));

  const { value, warnings } = await generateValidated({
    userId,
    feature: "goal_replan",
    name: "replan",
    description: "New due dates for the open tasks of a goal that is behind schedule.",
    system: REPLAN_SYSTEM(ctx.locale),
    prompt:
      `Today is ${today}. Goal deadline: ${deadline}. Missed scheduled blocks: ${missedBlocks}.\n` +
      `${userData("goal", { title: goal.title, successCriteria: goal.successCriteria, blockers: goal.blockers })}\n` +
      `${userData("open_tasks", taskView)}\n${userData("reason", reason ?? "")}`,
    schema: replanSchema,
    context: { today, deadline, tasks: taskView },
    check: (replan) => validateReplan(replan, { today, deadline, openTaskIds }),
  });

  const draft = await prisma.aiDraft.create({
    data: {
      userId,
      kind: "replan",
      goalId,
      input: { reason: reason ?? null, missedBlocks, workspaceId, timezone, today } as Prisma.InputJsonValue,
      plan: value as Prisma.InputJsonValue,
      warnings,
    },
  });
  await recordAudit({ userId, action: "ai.draft_created", entity: "AiDraft", entityId: draft.id });
  return draft;
}

export async function listDrafts(
  userId: string,
  query: { status?: "draft" | "applied" | "rejected" | undefined; page: number; pageSize: number },
) {
  const where: Prisma.AiDraftWhereInput = { userId, ...(query.status ? { status: query.status } : {}) };
  const [items, total] = await prisma.$transaction([
    prisma.aiDraft.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.aiDraft.count({ where }),
  ]);
  return { items, meta: pageMeta(total, query) };
}

export async function getDraft(userId: string, id: string) {
  const draft = await prisma.aiDraft.findFirst({ where: { id, userId } });
  if (!draft) throw AppError.notFound("Draft");
  return draft;
}

/** The user edits the proposed plan; it is validated again exactly like model output. */
export async function updateDraftPlan(userId: string, id: string, rawPlan: unknown, now = new Date()) {
  const draft = await getDraft(userId, id);
  if (draft.status !== "draft") throw AppError.conflict("Only unapplied drafts can be edited", "DRAFT_CLOSED");

  const ctx = await userContext(userId, now);
  let plan: GoalPlan | Replan;
  let warnings: string[];

  if (draft.kind === "goal_plan") {
    const parsed = goalPlanSchema.safeParse(rawPlan);
    if (!parsed.success) throw invalidPlan(parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`));
    const input = draft.input as { weeklyHours?: number; timezone?: string };
    const timezone = input.timezone ?? ctx.timezone;
    const today = toLocalIsoDate(now, timezone);
    const weeklyCapacityMinutes = input.weeklyHours
      ? Math.round(input.weeklyHours * 60)
      : ctx.weeklyAvailabilityMinutes;
    const check = validateGoalPlan(parsed.data, { today, weeklyCapacityMinutes });
    if (parsed.data.deadline <= today) check.errors.unshift("The goal deadline must be in the future.");
    if (check.errors.length > 0) throw invalidPlan(check.errors);
    plan = parsed.data;
    warnings = check.warnings;
  } else {
    const parsed = replanSchema.safeParse(rawPlan);
    if (!parsed.success) throw invalidPlan(parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`));
    const draftInput = draft.input as { workspaceId?: string; timezone?: string };
    const workspaceId = draftInput.workspaceId ?? await getPersonalWorkspaceId(userId);
    const access = await getWorkspaceAccess(userId, workspaceId);
    const timezone = draftInput.timezone ?? access.timezone;
    const today = toLocalIsoDate(now, timezone);
    const goal = await prisma.goal.findFirst({ where: { id: draft.goalId ?? "", workspaceId } });
    if (!goal) throw AppError.notFound("Goal");
    if (goal.ownerId !== userId && !canManageWorkspace(access.role)) throw new AppError("Only the goal owner or a workspace admin can re-plan this goal", 403);
    if (!goal.deadline) throw AppError.unprocessable("The goal no longer has a deadline.");
    const openTasks = await prisma.task.findMany({
      where: { workspaceId, goalId: goal.id, status: { in: ["todo", "in_progress"] } },
      select: { id: true, userId: true, assigneeId: true },
    });
    if (access.type === "team" && !canManageWorkspace(access.role) && openTasks.some((task) => (task.assigneeId ?? task.userId) !== userId)) {
      throw new AppError("A team member can only re-plan tasks they own; ask a workspace admin to re-plan the shared goal", 403);
    }
    const check = validateReplan(parsed.data, {
      today,
      deadline: toLocalIsoDate(goal.deadline, timezone),
      openTaskIds: new Set<string>(openTasks.map((t) => t.id)),
    });
    if (check.errors.length > 0) throw invalidPlan(check.errors);
    plan = parsed.data;
    warnings = check.warnings;
  }

  const updated = await prisma.aiDraft.updateMany({
    where: { id, userId, status: "draft", plan: { equals: draft.plan as Prisma.InputJsonValue } },
    data: { plan: plan as Prisma.InputJsonValue, warnings: warnings as Prisma.InputJsonValue },
  });
  if (updated.count !== 1) {
    throw AppError.conflict("This draft changed while you were editing it. Refresh before saving.", "DRAFT_CHANGED");
  }
  return getDraft(userId, id);
}

function invalidPlan(problems: string[]) {
  return AppError.unprocessable(
    "The plan is not valid",
    problems.slice(0, 10).map((message) => ({ field: "plan", message })),
  );
}

export async function rejectDraft(userId: string, id: string) {
  await getDraft(userId, id);
  const result = await prisma.aiDraft.updateMany({
    where: { id, userId, status: "draft" },
    data: { status: "rejected" },
  });
  if (result.count !== 1) throw AppError.conflict("Only unapplied drafts can be rejected", "DRAFT_CLOSED");
  await recordAudit({ userId, action: "ai.draft_rejected", entity: "AiDraft", entityId: id });
  return getDraft(userId, id);
}

/**
 * Applies an approved draft. This is the only place where model output turns
 * into real data, and it happens inside one transaction, after the user has
 * explicitly asked for it.
 */
export async function applyDraft(userId: string, id: string, now = new Date()) {
  const userCtx = await userContext(userId, now);
  let timezone = userCtx.timezone;
  let today = userCtx.today;
  const weeklyAvailabilityMinutes = userCtx.weeklyAvailabilityMinutes;
  let workspaceId = await getPersonalWorkspaceId(userId);

  const result = await prisma.$transaction(async (tx) => {
    // Use the same user-level lock as normal Goal/Task creation so concurrent
    // API and AI mutations cannot race past plan limits.
    await lockUserMutation(tx, userId);

    // Read the latest draft inside the transaction. Never apply a stale copy
    // captured before another request edited or closed the draft.
    const draft = await tx.aiDraft.findFirst({ where: { id, userId } });
    if (!draft) throw AppError.notFound("Draft");
    if (draft.status !== "draft") {
      throw AppError.conflict("This draft was already applied or rejected", "DRAFT_CLOSED");
    }
    if (draft.kind === "goal_plan" || draft.kind === "replan") {
      const draftInput = draft.input as { workspaceId?: string; timezone?: string };
      workspaceId = draftInput.workspaceId ?? workspaceId;
      timezone = draftInput.timezone ?? timezone;
      today = toLocalIsoDate(now, timezone);
      const membership = await tx.workspaceMember.findFirst({ where: { userId, workspaceId }, select: { role: true, workspace: { select: { type: true } } } });
      if (!membership) throw AppError.notFound("Workspace");
      if (draft.kind === "replan") {
        const goal = await tx.goal.findFirst({ where: { id: draft.goalId ?? "", workspaceId }, select: { ownerId: true } });
        if (!goal) throw AppError.notFound("Goal");
        if (goal.ownerId !== userId && membership.role !== "owner" && membership.role !== "admin") {
          throw new AppError("Only the goal owner or a workspace admin can re-plan this goal", 403);
        }
      }
    }

    let plan: GoalPlan | null = null;
    let replan: Replan | null = null;
    let warnings: string[] = [];

    if (draft.kind === "goal_plan") {
      const parsed = goalPlanSchema.safeParse(draft.plan);
      if (!parsed.success) {
        throw invalidPlan(parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`));
      }
      plan = parsed.data;
      const input = draft.input as { weeklyHours?: number; period?: "weekly" | "monthly" | "quarterly" | "yearly" | "custom" };
      const weeklyCapacityMinutes = input.weeklyHours
        ? Math.round(input.weeklyHours * 60)
        : weeklyAvailabilityMinutes;
      const check = validateGoalPlan(plan, { today, weeklyCapacityMinutes });
      if (plan.deadline <= today) check.errors.unshift("The goal deadline must still be in the future.");
      if (check.errors.length > 0) throw invalidPlan(check.errors);
      warnings = check.warnings;
    } else {
      const parsed = replanSchema.safeParse(draft.plan);
      if (!parsed.success) {
        throw invalidPlan(parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`));
      }
      replan = parsed.data;
      const goal = await tx.goal.findFirst({ where: { id: draft.goalId ?? "", workspaceId } });
      if (!goal?.deadline) throw AppError.unprocessable("The goal no longer has a deadline.");
      const deadline = toLocalIsoDate(goal.deadline, timezone);
      if (deadline <= today) throw invalidPlan(["The goal deadline has already passed."]);
      const openTasks = await tx.task.findMany({
        where: { workspaceId, goalId: goal.id, status: { in: ["todo", "in_progress"] } },
        select: { id: true, userId: true, assigneeId: true },
      });
      const accessRole = await tx.workspaceMember.findFirst({ where: { userId, workspaceId }, select: { role: true, workspace: { select: { type: true } } } });
      if (accessRole?.workspace.type === "team" && accessRole.role !== "owner" && accessRole.role !== "admin" && openTasks.some((task) => (task.assigneeId ?? task.userId) !== userId)) {
        throw new AppError("A team member can only re-plan tasks they own; ask a workspace admin to re-plan the shared goal", 403);
      }
      const check = validateReplan(replan, {
        today,
        deadline,
        openTaskIds: new Set<string>(openTasks.map((task) => task.id)),
      });
      if (check.errors.length > 0) throw invalidPlan(check.errors);
      if (replan.adjustments.length === 0) throw invalidPlan(["The re-plan has no task date adjustments."]);
    }

    // Claim only after validating the latest persisted plan. Any later error
    // rolls back this status transition together with all created/updated data.
    const claimed = await tx.aiDraft.updateMany({
      where: { id, userId, status: "draft", plan: { equals: draft.plan as Prisma.InputJsonValue } },
      data: { status: "applied", appliedAt: now, warnings: warnings as Prisma.InputJsonValue },
    });
    if (claimed.count !== 1) {
      throw AppError.conflict("This draft changed or was closed while being applied. Refresh and review it again.", "DRAFT_CLOSED");
    }

    if (draft.kind === "goal_plan" && plan) {
      const goalPlanInput = draft.input as { period?: "weekly" | "monthly" | "quarterly" | "yearly" | "custom" };
      const activeGoalCount = await tx.goal.count({ where: { userId, workspaceId, status: "active" } });
      await assertPlanCapacity(tx, userId, "activeGoals", activeGoalCount);

      const plannedTaskCount = plan.milestones.reduce((total, milestone) => total + milestone.tasks.length, 0);
      if (plannedTaskCount > 0) {
        const personalWorkspace = await tx.workspace.findUniqueOrThrow({
          where: { id: workspaceId },
          select: { ownerId: true },
        });
        const activeTaskCount = await tx.task.count({
          where: {
            workspace: { ownerId: personalWorkspace.ownerId },
            status: { in: ["todo", "in_progress"] },
          },
        });
        await assertPlanCapacity(tx, personalWorkspace.ownerId, "activeTasks", activeTaskCount, plannedTaskCount);
      }

      const selectedWorkspace = await tx.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { type: true } });
      const goal = await tx.goal.create({
        data: {
          userId,
          ownerId: userId,
          workspaceId,
          level: selectedWorkspace.type === "team" ? "team" : "personal",
          period: goalPlanInput.period ?? "custom",
          startDate: startOfLocalDay(today, timezone),
          title: plan.title,
          successCriteria: plan.successCriteria,
          deadline: endOfLocalDay(plan.deadline, timezone),
        },
      });

      for (const [index, keyResultPlan] of plan.keyResults.entries()) {
        const keyResult = await tx.keyResult.create({ data: {
          goalId: goal.id,
          title: keyResultPlan.title,
          ...(keyResultPlan.description ? { description: keyResultPlan.description } : {}),
          unit: keyResultPlan.unit,
          direction: keyResultPlan.direction,
          startValue: keyResultPlan.startValue,
          currentValue: keyResultPlan.currentValue,
          targetValue: keyResultPlan.targetValue,
          weight: keyResultPlan.weight,
          position: index,
        } });
        await tx.keyResultHistory.create({ data: {
          keyResultId: keyResult.id,
          value: keyResult.currentValue,
          progressPercent: calculateKeyResultProgress(keyResult),
          changedById: userId,
          note: "Initial AI plan baseline",
        } });
      }

      if (plan.keyResults.length > 0) {
        const weighted = await tx.keyResult.findMany({ where: { goalId: goal.id }, select: { startValue: true, currentValue: true, targetValue: true, direction: true, weight: true } });
        const totalWeight = weighted.reduce((sum, item) => sum + item.weight, 0);
        const progressPercent = totalWeight > 0 ? Math.round(weighted.reduce((sum, item) => sum + calculateKeyResultProgress(item) * item.weight, 0) / totalWeight) : 0;
        await tx.goalProgressHistory.create({ data: { goalId: goal.id, progressPercent, source: "ai_goal_plan", createdById: userId } });
      }

      let taskCount = 0;
      for (const [index, milestonePlan] of plan.milestones.entries()) {
        const milestone = await tx.milestone.create({
          data: {
            goalId: goal.id,
            title: milestonePlan.title,
            position: index,
            dueDate: endOfLocalDay(milestonePlan.dueDate, timezone),
            ...(milestonePlan.description ? { description: milestonePlan.description } : {}),
          },
        });

        for (const task of milestonePlan.tasks) {
          const dueAt = endOfLocalDay(task.dueDate ?? milestonePlan.dueDate, timezone);
          const createdTask = await tx.task.create({
            data: {
              userId,
              workspaceId,
              goalId: goal.id,
              milestoneId: milestone.id,
              title: task.title,
              priority: task.priority,
              estimatedMinutes: task.estimatedMinutes,
              dueAt,
              ...(task.description ? { description: task.description } : {}),
            },
          });
          if (selectedWorkspace.type === "personal") {
            await enqueueScheduleTrigger(tx, {
              userId,
              workspaceId,
              type: "task_created",
              scopeEnd: dueAt,
              payload: { taskId: createdTask.id, workspaceType: "personal", source: "ai_goal_plan" },
            });
          }
          taskCount++;
        }
      }

      await tx.aiDraft.update({ where: { id }, data: { goalId: goal.id } });
      return { kind: "goal_plan" as const, goalId: goal.id, keyResults: plan.keyResults.length, milestones: plan.milestones.length, tasks: taskCount };
    }

    if (!replan) throw new Error("Unexpected draft kind");
    const goal = await tx.goal.findFirst({ where: { id: draft.goalId ?? "", workspaceId } });
    if (!goal) throw AppError.unprocessable("The goal no longer exists.");

    let updated = 0;
    for (const adjustment of replan.adjustments) {
      const update = await tx.task.updateMany({
        where: {
          id: adjustment.taskId,
          workspaceId,
          goalId: goal.id,
          status: { in: ["todo", "in_progress"] },
        },
        data: { dueAt: endOfLocalDay(adjustment.newDueDate, timezone), version: { increment: 1 } },
      });
      updated += update.count;
    }
    if (updated !== replan.adjustments.length) {
      throw invalidPlan(["One or more tasks changed while applying this re-plan. Review it and try again."]);
    }
    return { kind: "replan" as const, goalId: goal.id, updatedTasks: updated };
  });

  await recordAudit({
    userId,
    action: "ai.draft_applied",
    entity: "AiDraft",
    entityId: id,
    metadata: result as Prisma.InputJsonValue,
  });
  return result;
}
