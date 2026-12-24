import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "../../src/infrastructure/prisma.js";
import { processScheduleReplanBatch } from "../../src/modules/schedule/schedule-replan.service.js";
import { signUp, useCleanDatabase } from "../helpers.js";

useCleanDatabase();

/**
 * Regression for the pg@9 deprecation
 *   "Calling client.query() when the client is already executing a query"
 * raised by `PgTransaction.performIO` while the automatic replan pass ran two
 * Prisma queries in parallel on the same interactive-transaction client.
 *
 * Vitest isolates each test file in its own worker process, so a warning
 * captured here can only come from this file's code path.
 */
const captured: string[] = [];
const onWarning = (warning: Error) => captured.push(warning.message);

beforeAll(() => {
  process.on("warning", onWarning);
});

afterAll(() => {
  process.off("warning", onWarning);
});

const everyDay = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: "00:00", end: "23:59" }));

describe("one query at a time on an interactive transaction client", () => {
  it("runs the automatic replan pass without the pg concurrent-query deprecation", async () => {
    const { user } = await signUp({ timezone: "UTC" });
    const workspace = await prisma.workspace.findFirstOrThrow({ where: { ownerId: user.id, type: "personal" } });
    await prisma.userPreference.update({
      where: { userId: user.id },
      data: { availability: everyDay, maxDailyWorkMinutes: 600, bufferMinutes: 5, automationLevel: "auto_schedule" },
    });
    const task = await prisma.task.create({
      data: { workspaceId: workspace.id, userId: user.id, title: "Serialized replan task", estimatedMinutes: 25, priority: "high", status: "todo" },
    });
    await prisma.scheduleTrigger.create({
      data: { userId: user.id, workspaceId: workspace.id, type: "task_created", payload: { taskId: task.id } },
    });

    captured.length = 0;
    const batch = await processScheduleReplanBatch(10, new Date(Date.now() + 60_000));
    expect(batch).toMatchObject({ processed: 1, applied: 1 });
    // Give Node a macrotask to flush any async warning emission.
    await new Promise((resolve) => setTimeout(resolve, 250));

    expect(captured.filter((message) => /Calling client\.query\(\) when the client is already executing/u.test(message))).toEqual([]);
    expect(await prisma.scheduleBlock.count({ where: { userId: user.id, taskId: task.id, status: "planned" } })).toBe(1);
  });
});
