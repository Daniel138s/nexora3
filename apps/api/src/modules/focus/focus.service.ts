import { AppError } from "../../common/errors/app-error.js";
import { lockUserMutation } from "../../common/utils/lock-user.js";
import { enqueueScheduleTrigger } from "../schedule/schedule-trigger.service.js";
import { prisma } from "../../infrastructure/prisma.js";
import { getElapsedSeconds } from "./focus-time.js";
import { getWorkspaceAccess } from "../workspaces/workspace-access.js";
import type { CreateFocusSessionInput, ListFocusSessionsQuery, UpdateFocusSessionInput } from "./focus.schema.js";

async function getSession(userId: string, id: string, workspaceId: string) {
  const session = await prisma.focusSession.findFirst({
    where: { id, userId, workspaceId },
    include: { task: { select: { id: true, title: true, status: true } } },
  });
  if (!session) throw AppError.notFound("Focus session");
  return session;
}

export async function listFocusSessions(userId: string, query: ListFocusSessionsQuery, workspaceId: string) {
  return prisma.focusSession.findMany({
    where: { userId, workspaceId },
    include: { task: { select: { id: true, title: true, status: true } } },
    orderBy: { startedAt: "desc" },
    take: query.limit,
  });
}

export async function createFocusSession(userId: string, input: CreateFocusSessionInput, requestedWorkspaceId?: string) {
  const workspace = await getWorkspaceAccess(userId, requestedWorkspaceId);
  if (workspace.role === "guest") throw new AppError("Guests cannot create focus sessions in this workspace", 403, { code: "WORKSPACE_FORBIDDEN" });
  if (input.taskId) {
    const task = await prisma.task.findFirst({
      where: { id: input.taskId, workspaceId: workspace.id, ...(workspace.type === "team" ? { assigneeId: userId } : {}) },
      select: { id: true },
    });
    if (!task) throw AppError.badRequest("taskId must reference a task in the selected workspace assigned to you");
  }

  const now = new Date();
  return prisma.$transaction(async (tx) => {
    // Lock the user's row so simultaneous start/resume requests are serialized.
    await lockUserMutation(tx, userId);
    const active = await tx.focusSession.findFirst({ where: { userId, status: "running" }, select: { id: true } });
    if (active) throw AppError.conflict("A focus session is already running. Pause or finish it before starting another.");
    return tx.focusSession.create({
      data: {
        userId,
        workspaceId: workspace.id,
        title: input.title,
        mode: input.mode,
        plannedMinutes: input.plannedMinutes,
        startedAt: now,
        lastResumedAt: now,
        ...(input.taskId ? { taskId: input.taskId } : {}),
      },
      include: { task: { select: { id: true, title: true, status: true } } },
    });
  });
}

export async function updateFocusSession(userId: string, id: string, input: UpdateFocusSessionInput, workspaceId: string) {
  const workspace = await getWorkspaceAccess(userId, workspaceId);
  if (workspace.role === "guest") throw new AppError("Guests cannot update focus sessions in this workspace", 403, { code: "WORKSPACE_FORBIDDEN" });
  const session = await getSession(userId, id, workspaceId);
  const now = new Date();

  if (input.action === "pause") {
    return prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "FocusSession"
        WHERE "id" = ${id}::uuid AND "userId" = ${userId}::uuid AND "workspaceId" = ${workspaceId}::uuid
        FOR UPDATE
      `;
      if (locked.length === 0) throw AppError.notFound("Focus session");
      const current = await tx.focusSession.findFirst({ where: { id, userId, workspaceId } });
      if (!current) throw AppError.notFound("Focus session");
      if (current.status !== "running") throw AppError.conflict("Only a running session can be paused");
      await tx.focusSession.update({
        where: { id },
        data: {
          status: "paused",
          elapsedSeconds: getElapsedSeconds(current, now),
          lastResumedAt: null,
        },
      });
      return tx.focusSession.findFirstOrThrow({
        where: { id, userId, workspaceId },
        include: { task: { select: { id: true, title: true, status: true } } },
      });
    });
  }

  if (input.action === "resume") {
    return prisma.$transaction(async (tx) => {
      await lockUserMutation(tx, userId);
      const current = await tx.focusSession.findFirst({ where: { id, userId, workspaceId }, select: { status: true } });
      if (!current) throw AppError.notFound("Focus session");
      if (current.status !== "paused") throw AppError.conflict("Only a paused session can be resumed");
      const anotherRunning = await tx.focusSession.findFirst({
        where: { userId, status: "running", id: { not: id } },
        select: { id: true },
      });
      if (anotherRunning) throw AppError.conflict("Finish or pause the current running session before resuming this one.");
      return tx.focusSession.update({
        where: { id },
        data: { status: "running", lastResumedAt: now },
        include: { task: { select: { id: true, title: true, status: true } } },
      });
    });
  }

  if (input.action === "rate") {
    if (session.mode !== "focus" || session.status !== "completed") {
      throw AppError.conflict("Only completed focus sessions can be rated");
    }
    const changed = await prisma.focusSession.updateMany({
      where: { id, userId, workspaceId, mode: "focus", status: "completed" },
      data: {
        qualityRating: input.rating,
        ...(input.distractionCount !== undefined ? { distractionCount: input.distractionCount } : {}),
      },
    });
    if (changed.count !== 1) throw AppError.conflict("This focus session changed while it was being rated");
    return getSession(userId, id, workspaceId);
  }

  if (input.action === "timer_elapsed") {
    return prisma.$transaction(async (tx) => {
      await lockUserMutation(tx, userId);
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "FocusSession"
        WHERE "id" = ${id}::uuid AND "userId" = ${userId}::uuid AND "workspaceId" = ${workspaceId}::uuid
        FOR UPDATE
      `;
      if (locked.length === 0) throw AppError.notFound("Focus session");
      const current = await tx.focusSession.findFirst({ where: { id, userId, workspaceId } });
      if (!current) throw AppError.notFound("Focus session");
      if (current.status !== "running") throw AppError.conflict("Only a running session can finish from its timer");
      const elapsedSeconds = getElapsedSeconds(current, now);
      if (elapsedSeconds < current.plannedMinutes * 60) throw AppError.conflict("The planned focus duration has not elapsed yet");
      await tx.focusSession.update({
        where: { id },
        data: { status: "completed", elapsedSeconds, lastResumedAt: null, endedAt: now },
      });
      if (current.mode === "focus") {
        await enqueueScheduleTrigger(tx, {
          userId,
          workspaceId,
          type: "focus_session_completed",
          scopeStart: current.startedAt,
          scopeEnd: now,
          payload: { focusSessionId: current.id, taskId: current.taskId, elapsedSeconds },
        });
      }
      return tx.focusSession.findFirstOrThrow({
        where: { id, userId, workspaceId },
        include: { task: { select: { id: true, title: true, status: true } } },
      });
    });
  }

  if (session.status !== "running" && session.status !== "paused") {
    throw AppError.conflict("This focus session has already ended");
  }

  return prisma.$transaction(async (tx) => {
    await lockUserMutation(tx, userId);
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "FocusSession"
      WHERE "id" = ${id}::uuid AND "userId" = ${userId}::uuid
      FOR UPDATE
    `;
    if (locked.length === 0) throw AppError.notFound("Focus session");
    const current = await tx.focusSession.findFirst({ where: { id, userId, workspaceId } });
    if (!current) throw AppError.notFound("Focus session");
    if (current.status !== session.status
      || current.lastResumedAt?.getTime() !== session.lastResumedAt?.getTime()) {
      throw AppError.conflict("This focus session changed in another request. Refresh and try again.", "FOCUS_SESSION_CHANGED");
    }
    if (current.status !== "running" && current.status !== "paused") {
      throw AppError.conflict("This focus session has already ended");
    }
    const elapsedSeconds = getElapsedSeconds(current, now);
    await tx.focusSession.update({
      where: { id },
      data: {
        status: input.action === "complete" ? "completed" : "abandoned",
        elapsedSeconds,
        lastResumedAt: null,
        endedAt: now,
      },
    });
    if (input.action === "complete" && current.mode === "focus") {
      await enqueueScheduleTrigger(tx, {
        userId,
        workspaceId,
        type: "focus_session_completed",
        scopeStart: current.startedAt,
        scopeEnd: now,
        payload: { focusSessionId: current.id, taskId: current.taskId, elapsedSeconds },
      });
    }
    return tx.focusSession.findFirstOrThrow({
      where: { id, userId, workspaceId },
      include: { task: { select: { id: true, title: true, status: true } } },
    });
  });
}
