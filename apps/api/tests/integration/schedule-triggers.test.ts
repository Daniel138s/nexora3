import request from "supertest";
import { describe, expect, it } from "vitest";
import { prisma } from "../../src/infrastructure/prisma.js";
import { API, app, bearer, signUp, useCleanDatabase } from "../helpers.js";

useCleanDatabase();

describe("schedule trigger registration (PR1)", () => {
  it("writes a task-created trigger in the task transaction without scheduling blocks", async () => {
    const { user, token } = await signUp();
    const workspace = await prisma.workspace.findFirstOrThrow({ where: { ownerId: user.id, type: "personal" } });

    const response = await request(app)
      .post(`${API}/tasks`)
      .set(bearer(token))
      .set("x-workspace-id", workspace.id)
      .send({ title: "Task trigger transaction test", estimatedMinutes: 30 });

    expect(response.status).toBe(201);
    const taskId = response.body.data.id as string;
    const task = await prisma.task.findUniqueOrThrow({ where: { id: taskId } });
    expect(task.deadlineType).toBe("soft");
    expect(await prisma.scheduleTrigger.findMany({
      where: { userId: user.id, workspaceId: workspace.id, type: "task_created" },
    })).toMatchObject([{ payload: expect.objectContaining({ taskId }) }]);
    expect(await prisma.scheduleBlock.count({ where: { userId: user.id, taskId } })).toBe(0);
  });
});
