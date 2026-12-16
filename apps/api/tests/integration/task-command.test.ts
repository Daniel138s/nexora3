import request from "supertest";
import { expect, it } from "vitest";
import { getTool } from "../../src/modules/ai/ai.tools.js";
import { API, app, bearer, prisma, signUp, useCleanDatabase } from "../helpers.js";

useCleanDatabase();
it("serializes duplicate creates, rejects key reuse, and replays edits and deletes", async () => {
  const { token } = await signUp();
  const headers = bearer(token);
  const create = (title: string) => request(app).post(`${API}/tasks`).set(headers).set("Idempotency-Key", "create-1").send({ title });
  const [a, b] = await Promise.all([create("A"), create("A")]);
  expect([a.status, b.status], JSON.stringify(a.body)).toEqual([201, 201]);
  expect(a.body.data.id).toBe(b.body.data.id);
  expect((await create("B")).status).toBe(409);
  const url = `${API}/tasks/${a.body.data.id}`;
  const edit = () => request(app).patch(url).set(headers).set("Idempotency-Key", "edit-1").send({ title: "B", version: 1 });
  expect((await edit()).body.data.version).toBe(2);
  expect((await edit()).body.data.version).toBe(2);
  const remove = (version: number) => request(app).delete(url).query({ version }).set(headers).set("Idempotency-Key", "delete-1");
  expect((await remove(1)).status).toBe(409);
  expect((await remove(2)).status).toBe(204);
  expect((await remove(2)).status).toBe(204);
});

it("allows only one writer at the same version", async () => {
  const { token } = await signUp();
  const created = await request(app).post(`${API}/tasks`).set(bearer(token)).send({ title: "initial" });
  const results = await Promise.all(["one", "two"].map(title => request(app).patch(`${API}/tasks/${created.body.data.id}`).set(bearer(token)).send({ title, version: 1 })));
  expect(results.map(r => r.status).sort()).toEqual([200, 409]);
});


it("replays an AI task-plus-calendar command without duplicating either record", async () => {
  const { user } = await signUp();
  const workspace = await prisma.workspace.findFirstOrThrow({
    where: { ownerId: user.id, type: "personal" },
    select: { id: true },
  });
  const createTool = getTool("create_task");
  expect(createTool).toBeDefined();

  const startsAt = new Date(Date.now() + 5 * 86_400_000);
  startsAt.setUTCHours(10, 0, 0, 0);
  const endsAt = new Date(startsAt.getTime() + 60 * 60_000);
  const parsed = createTool!.schema.parse({
    title: "Idempotent scheduled AI task",
    startAt: startsAt.toISOString(),
    dueAt: endsAt.toISOString(),
    calendarBlock: { startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() },
  });
  const executionContext = { idempotencyKey: "ai-action:scheduled-replay-test" };

  type ScheduledTaskResult = {
    task: { id: string };
    calendarBlock: { id: string; taskId: string };
  };
  const results = await Promise.all([
    createTool!.execute(user.id, parsed, workspace.id, executionContext),
    createTool!.execute(user.id, parsed, workspace.id, executionContext),
  ]);
  const first = results[0] as ScheduledTaskResult | undefined;
  const second = results[1] as ScheduledTaskResult | undefined;
  if (!first || !second) throw new Error("Both concurrent scheduled-task executions must return a result.");

  expect(first.task.id).toBe(second.task.id);
  expect(first.calendarBlock.id).toBe(second.calendarBlock.id);
  expect(first.calendarBlock.taskId).toBe(first.task.id);
  expect(await prisma.task.count({ where: { workspaceId: workspace.id, title: "Idempotent scheduled AI task" } })).toBe(1);
  expect(await prisma.scheduleBlock.count({ where: { workspaceId: workspace.id, taskId: first.task.id } })).toBe(1);
});
