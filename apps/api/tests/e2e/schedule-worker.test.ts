import request from "supertest";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { prisma } from "../../src/infrastructure/prisma.js";
import { processWorkspaceEventBatch } from "../../src/modules/workflows/workflow.worker.js";
import { startScheduleReplanWorker } from "../../src/modules/schedule/schedule-replan.worker.js";
import { processScheduleReplanBatch } from "../../src/modules/schedule/schedule-replan.service.js";
import { API, app, bearer, signUp, useCleanDatabase } from "../helpers.js";

useCleanDatabase();

const everyDay = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: "00:00", end: "23:59" }));
const wait = (milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

async function waitForProcessedTrigger(triggerId: string, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const trigger = await prisma.scheduleTrigger.findUnique({ where: { id: triggerId }, select: { processedAt: true } });
    if (trigger?.processedAt) return true;
    await wait(20);
  }
  return false;
}

describe("schedule trigger worker E2E", () => {
  it("consumes a real task-created event through trigger creation, worker processing and persisted replan", async () => {
    const { user, token } = await signUp({ timezone: "UTC" });
    const workspace = await prisma.workspace.findFirstOrThrow({ where: { ownerId: user.id, type: "personal" } });
    await prisma.userPreference.update({
      where: { userId: user.id },
      data: { availability: everyDay, maxDailyWorkMinutes: 600, bufferMinutes: 0, automationLevel: "auto_schedule" },
    });

    const created = await request(app)
      .post(`${API}/tasks`)
      .set(bearer(token))
      .set("x-workspace-id", workspace.id)
      .send({ title: "Worker E2E task", estimatedMinutes: 30, priority: "high" })
      .expect(201);
    const taskId = z.string().uuid().parse(created.body.data.id);
    const event = await prisma.workspaceEvent.findFirstOrThrow({ where: { eventType: "task.created", entityId: taskId }, select: { id: true } });
    await prisma.workspaceEvent.updateMany({ where: { id: { not: event.id } }, data: { status: "processed", processedAt: new Date(), lockedAt: null } });
    await processWorkspaceEventBatch();

    const trigger = await prisma.scheduleTrigger.findFirstOrThrow({
      where: { userId: user.id, workspaceId: workspace.id, type: "task_created", processedAt: null },
      orderBy: { createdAt: "desc" },
    });
    // Expire only the test fixture debounce window so the actual periodic worker can consume it promptly.
    await prisma.scheduleTrigger.update({ where: { id: trigger.id }, data: { createdAt: new Date(Date.now() - 60_000) } });

    const stopWorker = startScheduleReplanWorker(20, 60_000);
    let consumed = false;
    try {
      consumed = await waitForProcessedTrigger(trigger.id, 5_000);
    } finally {
      await stopWorker();
    }

    expect(consumed).toBe(true);
    const persisted = await prisma.scheduleBlock.findMany({ where: { userId: user.id, taskId, status: "planned" } });
    expect(persisted).toHaveLength(1);
    expect(persisted[0]).toMatchObject({ createdByAI: true, lockedByUser: false, workspaceId: workspace.id });
    const changeSet = await prisma.scheduleChangeSet.findFirstOrThrow({ where: { userId: user.id, automatic: true, actor: "ai_auto", status: "applied" } });
    expect(await prisma.auditLog.count({ where: { userId: user.id, action: "schedule.auto_applied", entityId: changeSet.id } })).toBe(1);

    const duplicate = await prisma.scheduleTrigger.create({
      data: { userId: user.id, workspaceId: workspace.id, type: "task_created", createdAt: new Date(Date.now() - 60_000), payload: { taskId } },
    });
    const duplicateDelivery = await processScheduleReplanBatch(10, new Date());
    expect(duplicateDelivery.processed).toBeGreaterThanOrEqual(1);
    expect(await prisma.scheduleTrigger.findUniqueOrThrow({ where: { id: duplicate.id } })).toMatchObject({ processedAt: expect.any(Date) });
    expect(await prisma.scheduleBlock.count({ where: { userId: user.id, taskId, status: "planned" } })).toBe(1);
  }, 10_000);
});
