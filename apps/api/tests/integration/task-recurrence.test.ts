import request from "supertest";
import { describe, expect, it } from "vitest";
import { prisma } from "../../src/infrastructure/prisma.js";
import { processDueTaskRecurrences } from "../../src/modules/recurrence/task-recurrence.worker.js";
import { API, app, bearer, signUp, useCleanDatabase } from "../helpers.js";

useCleanDatabase();

describe("recurring workspace tasks", () => {
  it("generates an independent task occurrence and advances the recurrence safely", async () => {
    const owner = await signUp();
    const workspace = await request(app).post(`${API}/workspaces`).set(bearer(owner.token)).send({ name: "Operations" });
    const workspaceId = workspace.body.data.id as string;
    const task = await request(app).post(`${API}/tasks`).set(bearer(owner.token)).set("x-workspace-id", workspaceId).send({
      title: "Review weekly metrics", priority: "medium", estimatedMinutes: 45,
    });
    expect(task.status).toBe(201);

    const today = new Date().toISOString().slice(0, 10);
    const recurrence = await request(app).post(`${API}/tasks/${task.body.data.id}/recurrence`).set(bearer(owner.token)).set("x-workspace-id", workspaceId).send({
      frequency: "daily", interval: 1, startDate: today, localTime: "09:00", timezone: "UTC", maxOccurrences: 2,
    });
    expect(recurrence.status).toBe(201);

    await prisma.taskRecurrence.update({ where: { id: recurrence.body.data.id }, data: { nextRunAt: new Date(Date.now() - 60_000) } });
    const result = await processDueTaskRecurrences(10);
    expect(result.generated).toBe(1);

    const generatedTasks = await prisma.task.findMany({ where: { workspaceId, id: { not: task.body.data.id } } });
    expect(generatedTasks).toHaveLength(1);
    expect(generatedTasks[0]?.title).toBe("Review weekly metrics");
    expect(generatedTasks[0]?.status).toBe("todo");

    const updatedRecurrence = await prisma.taskRecurrence.findUniqueOrThrow({ where: { id: recurrence.body.data.id } });
    expect(updatedRecurrence.generatedCount).toBe(1);
    expect(updatedRecurrence.isActive).toBe(true);
    expect(updatedRecurrence.nextRunAt.getTime()).toBeGreaterThan(Date.now());
  });
});
