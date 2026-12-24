import request from "supertest";
import { describe, expect, it } from "vitest";
import { prisma } from "../../src/infrastructure/prisma.js";
import { applyScheduleChangeSetProposal, processScheduleReplanBatch, undoScheduleChangeSet } from "../../src/modules/schedule/schedule-replan.service.js";
import { API, app, bearer, signUp, useCleanDatabase } from "../helpers.js";

useCleanDatabase();

const fullAvailability = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: "00:00", end: "23:59" }));

describe("schedule replan trigger pipeline", () => {
  it("auto_schedule places a new personal task and persists an auditable, undoable changeset", async () => {
    const { user, token } = await signUp({ timezone: "UTC" });
    const workspace = await prisma.workspace.findFirstOrThrow({ where: { ownerId: user.id, type: "personal" } });
    await prisma.userPreference.update({
      where: { userId: user.id },
      data: { availability: fullAvailability, maxDailyWorkMinutes: 600, bufferMinutes: 5, automationLevel: "auto_schedule" },
    });
    const task = await prisma.task.create({
      data: { workspaceId: workspace.id, userId: user.id, title: "Prepare a short safe task", estimatedMinutes: 25, priority: "high", status: "todo" },
    });
    await prisma.scheduleTrigger.create({ data: { userId: user.id, workspaceId: workspace.id, type: "task_created", payload: { taskId: task.id } } });

    const batchTime = new Date(Date.now() + 60_000);
    const batch = await processScheduleReplanBatch(10, batchTime);
    expect(batch).toMatchObject({ users: 1, processed: 1, applied: 1, proposed: 0 });
    const change = await prisma.scheduleChangeSet.findFirstOrThrow({ where: { userId: user.id } });
    expect(change).toMatchObject({ status: "applied", automatic: true, actor: "ai_auto", movedBlockCount: 0 });
    expect(await prisma.scheduleBlock.count({ where: { userId: user.id, taskId: task.id, status: "planned", createdByAI: true } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { userId: user.id, actor: "ai_auto", action: "schedule.auto_applied", entityId: change.id } })).toBe(1);
    const notification = await prisma.workspaceNotification.findFirstOrThrow({ where: { recipientId: user.id, type: "schedule_replan" } });
    expect(notification.dedupeKey).toBe(`schedule-replan:${change.id}:applied`);
    expect(notification.data).toMatchObject({ scheduleChangeSetId: change.id, undoAvailable: true, action: { type: "undo_schedule_change", changeSetId: change.id } });
    const response = await request(app)
      .post(`${API}/schedule/changesets/${change.id}/revert`)
      .set(bearer(token))
      .set("x-workspace-id", workspace.id)
      .send({})
      .expect(200);
    expect(response.body.data).toMatchObject({ status: "undone", restoredBlocks: 0, removedBlocks: 1 });
    expect(await prisma.scheduleBlock.count({ where: { userId: user.id, taskId: task.id, status: "planned" } })).toBe(0);
    expect(await undoScheduleChangeSet(user.id, change.id, new Date(batchTime.getTime() + 2_000))).toMatchObject({ status: "undone", alreadyUndone: true });
  });

  it("manual mode consumes background triggers without planning or writing a proposal", async () => {
    const { user } = await signUp({ timezone: "UTC" });
    const workspace = await prisma.workspace.findFirstOrThrow({ where: { ownerId: user.id, type: "personal" } });
    await prisma.userPreference.update({ where: { userId: user.id }, data: { automationLevel: "manual" } });
    const task = await prisma.task.create({ data: { workspaceId: workspace.id, userId: user.id, title: "Manual-only task", estimatedMinutes: 30, status: "todo" } });
    await prisma.scheduleTrigger.create({ data: { userId: user.id, workspaceId: workspace.id, type: "task_created", payload: { taskId: task.id } } });

    const result = await processScheduleReplanBatch(10, new Date(Date.now() + 60_000));
    expect(result).toMatchObject({ processed: 1, applied: 0, proposed: 0 });
    expect(await prisma.scheduleChangeSet.count({ where: { userId: user.id } })).toBe(0);
    expect(await prisma.scheduleBlock.count({ where: { userId: user.id, taskId: task.id } })).toBe(0);
    expect(await prisma.scheduleTrigger.count({ where: { userId: user.id, processedAt: { not: null } } })).toBe(1);
  });

  it("debounces a task trigger into a durable proposal, applies it, and supports safe undo", async () => {
    const { user } = await signUp({ timezone: "UTC" });
    const workspace = await prisma.workspace.findFirstOrThrow({ where: { ownerId: user.id, type: "personal" } });
    await prisma.userPreference.update({
      where: { userId: user.id },
      data: { availability: fullAvailability, maxDailyWorkMinutes: 600, bufferMinutes: 5, automationLevel: "suggest" },
    });

    const task = await prisma.task.create({
      data: {
        workspaceId: workspace.id,
        userId: user.id,
        title: "Prepare a short planning note",
        estimatedMinutes: 45,
        priority: "high",
        status: "todo",
      },
    });
    await prisma.scheduleTrigger.create({
      data: { userId: user.id, workspaceId: workspace.id, type: "task_created", payload: { taskId: task.id } },
    });

    const batchTime = new Date(Date.now() + 60_000);
    const batch = await processScheduleReplanBatch(10, batchTime);
    expect(batch).toMatchObject({ users: 1, processed: 1, applied: 0, proposed: 1 });
    expect(await prisma.scheduleBlock.count({ where: { userId: user.id, taskId: task.id, status: "planned" } })).toBe(0);
    const proposal = await prisma.scheduleChangeSet.findFirstOrThrow({ where: { userId: user.id, status: "proposed" } });
    const proposedChanges = proposal.changeSet as { added?: Array<{ taskId: string }> };
    expect(proposedChanges.added?.length).toBeGreaterThan(0);
    expect(proposedChanges.added?.every((item) => item.taskId === task.id)).toBe(true);
    expect(await prisma.scheduleTrigger.count({ where: { userId: user.id, processedAt: { not: null } } })).toBe(1);
    expect(await prisma.workspaceNotification.count({ where: { recipientId: user.id, type: "schedule_replan" } })).toBe(1);

    const applied = await applyScheduleChangeSetProposal(user.id, proposal.id, batchTime);
    expect(applied.status).toBe("applied");
    expect(await prisma.scheduleBlock.count({ where: { userId: user.id, taskId: task.id, status: "planned" } })).toBe(proposedChanges.added?.length);

    const undone = await undoScheduleChangeSet(user.id, proposal.id, new Date(batchTime.getTime() + 1_000));
    expect(undone).toMatchObject({ status: "undone", restoredBlocks: 0, removedBlocks: proposedChanges.added?.length });
    expect(await prisma.scheduleBlock.count({ where: { userId: user.id, taskId: task.id } })).toBe(0);
    expect(await prisma.scheduleChangeSet.findUniqueOrThrow({ where: { id: proposal.id } })).toMatchObject({ status: "undone" });
    expect(await undoScheduleChangeSet(user.id, proposal.id, new Date(batchTime.getTime() + 2_000))).toMatchObject({ status: "undone", alreadyUndone: true });
  });

  it("refuses Undo after the applied block changes", async () => {
    const { user } = await signUp({ timezone: "UTC" });
    const workspace = await prisma.workspace.findFirstOrThrow({ where: { ownerId: user.id, type: "personal" } });
    await prisma.userPreference.update({
      where: { userId: user.id },
      data: { availability: fullAvailability, maxDailyWorkMinutes: 600, bufferMinutes: 5, automationLevel: "auto_schedule" },
    });
    const task = await prisma.task.create({
      data: { workspaceId: workspace.id, userId: user.id, title: "Create an undo conflict", estimatedMinutes: 25, priority: "high", status: "todo" },
    });
    await prisma.scheduleTrigger.create({ data: { userId: user.id, workspaceId: workspace.id, type: "task_created", payload: { taskId: task.id } } });
    const batchTime = new Date(Date.now() + 60_000);
    await processScheduleReplanBatch(10, batchTime);
    const change = await prisma.scheduleChangeSet.findFirstOrThrow({ where: { userId: user.id, automatic: true, status: "applied" } });
    const block = await prisma.scheduleBlock.findFirstOrThrow({ where: { userId: user.id, taskId: task.id, status: "planned" } });
    await prisma.scheduleBlock.update({ where: { id: block.id }, data: { title: "User edited this", lockedByUser: true, createdByAI: false, version: { increment: 1 } } });
    await expect(undoScheduleChangeSet(user.id, change.id, new Date(batchTime.getTime() + 1_000))).rejects.toMatchObject({ code: "SCHEDULE_CHANGE_UNDO_STALE" });
  });
});
