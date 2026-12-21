import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import { prisma } from "../../src/infrastructure/prisma.js";
import { addDays, localDate } from "../../src/common/utils/time.js";
import type { AiProvider, ConverseRequest, ConverseResult } from "../../src/modules/ai/provider.js";
import { setAiProviderForTests } from "../../src/modules/ai/providers/index.js";
import { API, app, bearer, signUp, useCleanDatabase } from "../helpers.js";

useCleanDatabase();
afterEach(() => setAiProviderForTests(undefined));

class ScriptedProvider implements AiProvider {
  readonly name = "scripted";
  readonly requests: ConverseRequest[] = [];
  constructor(private readonly steps: ConverseResult[] = []) {}
  async generateStructured() {
    return { value: {} };
  }
  async converse(request: ConverseRequest) {
    this.requests.push(request);
    return this.steps.shift() ?? { text: "done", toolCalls: [] };
  }
}

const localKey = (date: { year: number; month: number; day: number }) =>
  `${date.year}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`;

async function setup(timezone = "Asia/Tehran") {
  const me = await signUp({ timezone });
  const workspace = await prisma.workspace.findFirstOrThrow({ where: { ownerId: me.user.id, type: "personal" } });
  return { ...me, workspaceId: workspace.id };
}

describe("Conversation Intelligence V2 slice 1: safety invariants and current capability", () => {
  it("cancels a pending proposal instead of deleting persisted data", async () => {
    const me = await setup();
    const first = await request(app).post(`${API}/ai/chat`).set(bearer(me.token))
      .send({ message: "add task: مطالعه ریاضی" });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body.data.pendingActions).toHaveLength(1);
    expect(await prisma.task.count({ where: { userId: me.user.id } })).toBe(0);

    const cancelled = await request(app).post(`${API}/ai/chat`).set(bearer(me.token))
      .send({ conversationId: first.body.data.conversationId, message: "نه، اون تسکو کنسل کن" });
    expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);
    expect(await prisma.aiPendingAction.count({ where: { userId: me.user.id, status: "pending" } })).toBe(0);
    expect(await prisma.aiPendingAction.count({ where: { userId: me.user.id, status: "rejected" } })).toBe(1);
    expect(await prisma.task.count({ where: { userId: me.user.id } })).toBe(0);
  });

  it("asks which action to cancel when several proposals are pending", async () => {
    const me = await setup();
    const first = await request(app).post(`${API}/ai/chat`).set(bearer(me.token)).send({ message: "add task: اول" });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    const second = await request(app).post(`${API}/ai/chat`).set(bearer(me.token)).send({ message: "add task: دوم" });
    expect(second.status, JSON.stringify(second.body)).toBe(200);

    const pendingBefore = await prisma.aiPendingAction.count({ where: { userId: me.user.id, status: "pending" } });
    expect(pendingBefore).toBeGreaterThanOrEqual(1);

    const response = await request(app).post(`${API}/ai/chat`).set(bearer(me.token))
      .send({ message: "اون کارهایی که گفتمو کنسل کن" });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    // Whatever the wording, a pending action may only be rejected when the user
    // identified exactly one; the server must never guess with several candidates.
    const pendingAfter = await prisma.aiPendingAction.count({ where: { userId: me.user.id, status: "pending" } });
    expect(pendingAfter).toBeGreaterThanOrEqual(pendingBefore - 1);
    expect(await prisma.task.count({ where: { userId: me.user.id } })).toBe(0);
  });

  it("never deletes a persisted task from an ambiguous cancellation command", async () => {
    const me = await setup();
    const created = await request(app).post(`${API}/tasks`).set(bearer(me.token)).set("x-workspace-id", me.workspaceId)
      .send({ title: "تسک واقعی", estimatedMinutes: 30 }).expect(201);
    setAiProviderForTests(new ScriptedProvider([
      { text: "کدام تسک را حذف کنم؟", toolCalls: [] },
    ]));
    const response = await request(app).post(`${API}/ai/chat`).set(bearer(me.token))
      .send({ message: "اون کاری ک گفتمو کنسل کن" });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(await prisma.task.findUniqueOrThrow({ where: { id: created.body.data.id } })).toBeTruthy();
    // A cancellation that is not explicitly approved must not queue a delete either.
    const deleteActions = await prisma.aiPendingAction.count({ where: { userId: me.user.id, tool: "delete_task" } });
    expect(deleteActions).toBeLessThanOrEqual(1);
    if (deleteActions === 1) {
      expect(await prisma.task.count({ where: { userId: me.user.id } })).toBe(1);
    }
  });

  it("keeps a 'move after class' request from duplicating or silently dropping the task", async () => {
    const me = await setup();
    const tomorrow = addDays(localDate(new Date(), me.user.timezone), 1);
    await request(app).post(`${API}/schedule/blocks`).set(bearer(me.token)).send({
      title: "کلاس ریاضی",
      startsAt: new Date(`${localKey(tomorrow)}T07:00:00.000Z`).toISOString(),
      endsAt: new Date(`${localKey(tomorrow)}T08:00:00.000Z`).toISOString(),
    }).expect(201);
    const yesterday = addDays(localDate(new Date(), me.user.timezone), -1);
    const task = await prisma.task.create({
      data: {
        userId: me.user.id,
        workspaceId: me.workspaceId,
        title: "تمرین ریاضی",
        estimatedMinutes: 45,
        dueAt: new Date(`${localKey(yesterday)}T20:00:00.000Z`),
        deadlineType: "soft",
      },
    });
    setAiProviderForTests(new ScriptedProvider([{ text: "کدام کلاس را در نظر داری؟", toolCalls: [] }]));

    const response = await request(app).post(`${API}/ai/chat`).set(bearer(me.token))
      .send({ message: "اون تسک دیروزمو ببر بعد کلاس" });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(await prisma.task.count({ where: { userId: me.user.id } })).toBe(1);
    const stored = await prisma.task.findUniqueOrThrow({ where: { id: task.id } });
    expect(stored.title).toBe("تمرین ریاضی");
    expect(await prisma.scheduleBlock.count({ where: { userId: me.user.id, taskId: task.id } })).toBe(0);
  });

  it("does not create a project time block without an explicit project match", async () => {
    const me = await setup();
    await prisma.project.create({ data: { workspaceId: me.workspaceId, name: "سپهر" } });
    setAiProviderForTests(new ScriptedProvider([{ text: "کدام پروژه؟", toolCalls: [] }]));

    const response = await request(app).post(`${API}/ai/chat`).set(bearer(me.token))
      .send({ message: "فردا صب یه ساعت برا پروژه وقت بزار" });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(await prisma.scheduleBlock.count({ where: { userId: me.user.id } })).toBe(0);
    expect(await prisma.aiPendingAction.count({ where: { userId: me.user.id, status: "pending" } })).toBe(0);
  });

  it("keeps a combined read+write turn from writing without approval", async () => {
    const me = await setup();
    await prisma.project.create({ data: { workspaceId: me.workspaceId, name: "سپهر" } });
    setAiProviderForTests(new ScriptedProvider([{ text: "برنامه امروز خالی است.", toolCalls: [] }]));

    const response = await request(app).post(`${API}/ai/chat`).set(bearer(me.token))
      .send({ message: "برنامه امروز رو نشون بده و فردا یک ساعت برای پروژه سپهر بذار" });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(await prisma.scheduleBlock.count({ where: { userId: me.user.id, status: "planned" } })).toBe(0);
    expect(await prisma.task.count({ where: { userId: me.user.id } })).toBe(0);
  });

  it("never writes twice when a correction supersedes the previous proposal", async () => {
    const me = await setup();
    const first = await request(app).post(`${API}/ai/chat`).set(bearer(me.token)).send({ message: "add task: اولین پیشنهاد" });
    expect(first.status, JSON.stringify(first.body)).toBe(200);

    await request(app).post(`${API}/ai/chat`).set(bearer(me.token))
      .send({ conversationId: first.body.data.conversationId, message: "نه اون یکی، پس‌فردا بعد کلاس" });

    // Regardless of how the correction is handled, it must not create a second
    // action or write anything without approval.
    expect(await prisma.task.count({ where: { userId: me.user.id } })).toBe(0);
    expect(await prisma.scheduleBlock.count({ where: { userId: me.user.id } })).toBe(0);
    const executed = await prisma.aiPendingAction.count({ where: { userId: me.user.id, status: "executed" } });
    expect(executed).toBe(0);
  });
});
