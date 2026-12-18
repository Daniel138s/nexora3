import { describe, expect, it } from "vitest";
import { prisma } from "../../src/infrastructure/prisma.js";
import { applyScheduleChangeSetProposal, processScheduleReplanBatch, undoScheduleChangeSet } from "../../src/modules/schedule/schedule-replan.service.js";
import { signUp, useCleanDatabase } from "../helpers.js";

useCleanDatabase();

const fullAvailability = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: "00:00", end: "23:59" }));

describe("schedule replan trigger pipeline", () => {
  it("auto-applies a bounded safe change only at the explicit auto_reschedule level", async () => {
    const { user } = await signUp({ timezone: "UTC" });
    const workspace = await prisma.workspace.findFirstOrThrow({ where: { ownerId: user.id, type: "personal" } });
    await prisma.userPreference.update({
      where: { userId: user.id },
      data: { availability: fullAvailability, maxDailyWorkMinutes: 600, bufferMinutes: 5, automationLevel: "auto_reschedule" },
    });
    const task = await prisma.task.create({
      data: { workspaceId: workspace.id, userId: user.id, title: "Prepare a short safe task", estimatedMinutes: 25, priority: "high", status: "todo" },
    });
    await prisma.scheduleTrigger.create({ data: { userId: user.id, workspaceId: workspace.id, type: "task_created", payload: { taskId: task.id } } });

    const batchTime = new Date(Date.now() + 60_000);
    const batch = await processScheduleReplanBatch(10, batchTime);
    expect(batch).toMatchObject({ users: 1, processed: 1, applied: 1, proposed: 0 });
    const change = await prisma.scheduleChangeSet.findFirstOrThrow({ where: { userId: user.id } });
    expect(change).toMatchObject({ status: "applied", automatic: true, movedBlockCount: 0 });
    expect(await prisma.scheduleBlock.count({ where: { userId: user.id, taskId: task.id, status: "planned", createdByAI: true } })).toBe(1);
    expect(await prisma.workspaceNotification.count({ where: { recipientId: user.id, type: "schedule_replan" } })).toBe(1);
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
  });
});
