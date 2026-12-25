import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { env } from "../../src/config/env.js";
import { prisma } from "../../src/infrastructure/prisma.js";
import { aiUsageLedger } from "../../src/modules/ai/usage-ledger.js";
import { getTool } from "../../src/modules/ai/ai.tools.js";
import { addDays, localDate, toLocalIsoDateTime, zonedTimeToUtc } from "../../src/common/utils/time.js";
import type { AiProvider, ConverseRequest, ConverseResult } from "../../src/modules/ai/provider.js";
import { setAiProviderForTests } from "../../src/modules/ai/providers/index.js";
import type { GoalPlan } from "../../src/modules/ai/ai.schema.js";
import { acquireDialogueLease, releaseDialogueLease, DIALOGUE_LEASE_STALE_MS } from "../../src/modules/ai/dialogue-state.repository.js";
import { API, app, bearer, futureDate, signUp, useCleanDatabase } from "../helpers.js";

useCleanDatabase();
afterEach(() => {
  vi.useRealTimers();
  setAiProviderForTests(undefined);
});

/** A provider whose answers are scripted by the test. */
class ScriptedProvider implements AiProvider {
  readonly name = "scripted";
  structuredCalls = 0;
  readonly requests: ConverseRequest[] = [];
  constructor(
    private readonly structured: unknown[] = [],
    private readonly steps: ConverseResult[] = [],
  ) {}
  async generateStructured() {
    return { value: this.structured[Math.min(this.structuredCalls++, this.structured.length - 1)] };
  }
  async converse(request: ConverseRequest) {
    this.requests.push(request);
    return this.steps.shift() ?? { text: "done", toolCalls: [] };
  }
}

const nullSlots = {
  taskTitle: null, calendarTitle: null, goalTitle: null, projectTitle: null,
  dateExpression: null, timeRange: null, normalizedTimeRange24: null,
  dayPart: null, targetReference: null, assigneeName: null,
};
// Scripted conversation-understanding (v18.93): the understanding model now
// runs on every substantive turn, so tests script its structured output.
// U_PLANNING keeps a prepared write approval-gated (pending) instead of
// auto-executing it, which is how proposal/approval lifecycles are tested.
const U = (overrides: Record<string, unknown> = {}) => ({
  turnKind: "request",
  route: "workspace_change",
  domains: ["task"],
  action: "create",
  operation: "write",
  confidence: 0.95,
  explicitness: "explicit",
  referencesPreviousContext: false,
  slots: { ...nullSlots },
  missingSlots: [],
  clarification: null,
  ...overrides,
});
const U_PLANNING = U({ route: "planning", action: "plan", operation: "planning" });

/** Multi-turn agent-first flows spend several provider calls per turn
 * (understanding + tool rounds); lift the seeded free-plan AI caps so the
 * scenario quota does not leak into dialog tests. */
async function boostAiQuota() {
  await prisma.plan.updateMany({ data: { dailyAiRequests: 10000, dailyAiCostMicrosUsd: 999_999_999 } });
}

const planRequest = (deadline = futureDate(60)) => ({ goal: "Prepare for a technical internship", deadline });

async function createDraft(token: string, deadline = futureDate(60)) {
  const res = await request(app).post(`${API}/ai/goals/plan`).set(bearer(token)).send(planRequest(deadline));
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.data as { id: string; status: string; plan: GoalPlan; warnings: string[] };
}

describe("goal planning flow", () => {
  it("asks clarifying questions", async () => {
    const { token } = await signUp();
    const res = await request(app).post(`${API}/ai/goals/clarify`).set(bearer(token)).send({ goal: "Learn Rust in 3 months" });
    expect(res.status).toBe(200);
    expect(res.body.data.questions.length).toBeGreaterThan(0);
  });

  it("creates a reviewable draft without touching real data", async () => {
    const { token } = await signUp();
    const draft = await createDraft(token);
    expect(draft.status).toBe("draft");
    expect(draft.plan.milestones.length).toBeGreaterThan(0);
    expect(draft.plan.keyResults.length).toBeGreaterThan(0);
    expect(await prisma.goal.count()).toBe(0);
    expect(await prisma.task.count()).toBe(0);
  });

  it("applies an approved draft in one transaction and only once", async () => {
    const { token } = await signUp();
    const draft = await createDraft(token);

    const applied = await request(app).post(`${API}/ai/drafts/${draft.id}/apply`).set(bearer(token));
    expect(applied.status).toBe(200);
    expect(applied.body.data).toMatchObject({ kind: "goal_plan", milestones: 3, tasks: 9 });

    expect(await prisma.goal.count()).toBe(1);
    expect(await prisma.milestone.count()).toBe(3);
    expect(await prisma.task.count({ where: { goalId: applied.body.data.goalId } })).toBe(9);
    expect(await prisma.keyResult.count({ where: { goalId: applied.body.data.goalId } })).toBeGreaterThan(0);
    expect(await prisma.goalProgressHistory.count({ where: { goalId: applied.body.data.goalId } })).toBe(1);

    const again = await request(app).post(`${API}/ai/drafts/${draft.id}/apply`).set(bearer(token));
    expect(again.status).toBe(409);
    expect(await prisma.goal.count()).toBe(1);

    const goal = await request(app).get(`${API}/goals/${applied.body.data.goalId}`).set(bearer(token));
    expect(goal.body.data.progress.tasksTotal).toBe(9);
  });

  it("creates AI-generated OKRs and tasks inside the selected team workspace", async () => {
    const { token, user } = await signUp();
    const workspace = await request(app).post(`${API}/workspaces`).set(bearer(token)).send({ name: "AI OKR Workspace" });
    const workspaceId = workspace.body.data.id as string;
    const draft = await request(app).post(`${API}/ai/goals/plan`).set(bearer(token)).set("x-workspace-id", workspaceId).send({ ...planRequest(), period: "quarterly" });
    expect(draft.status).toBe(201);
    const applied = await request(app).post(`${API}/ai/drafts/${draft.body.data.id}/apply`).set(bearer(token));
    expect(applied.status, JSON.stringify(applied.body)).toBe(200);
    const goal = await prisma.goal.findUniqueOrThrow({ where: { id: applied.body.data.goalId } });
    expect(goal).toMatchObject({ workspaceId, userId: user.id, level: "team", period: "quarterly" });
    const linkedTasks = await prisma.task.findMany({ where: { workspaceId, goalId: goal.id }, select: { milestoneId: true } });
    expect(linkedTasks.length).toBeGreaterThan(0);
    expect(linkedTasks.every((task) => task.milestoneId !== null)).toBe(true);
    expect(await prisma.milestone.count({ where: { goalId: goal.id } })).toBeGreaterThan(0);
    expect(await prisma.keyResult.count({ where: { goalId: goal.id } })).toBeGreaterThan(0);
  });

  it("re-plans tasks attached to a team goal without relying on creator ownership", async () => {
    const { token } = await signUp();
    const workspace = await request(app).post(`${API}/workspaces`).set(bearer(token)).send({ name: "Team Goal Recovery" });
    const workspaceId = workspace.body.data.id as string;
    const goalResponse = await request(app).post(`${API}/goals`).set(bearer(token)).set("x-workspace-id", workspaceId)
      .send({ title: "Ship team launch", level: "team", deadline: futureDate(45) });
    const goalId = goalResponse.body.data.id as string;
    const task = await request(app).post(`${API}/tasks`).set(bearer(token)).set("x-workspace-id", workspaceId)
      .send({ title: "Complete launch QA", goalId, dueAt: new Date(Date.now() - 86_400_000).toISOString() });
    expect(task.status, JSON.stringify(task.body)).toBe(201);

    const draft = await request(app).post(`${API}/ai/goals/${goalId}/replan`).set(bearer(token)).set("x-workspace-id", workspaceId).send({ reason: "unexpected_work" });
    expect(draft.status).toBe(201);
    const applied = await request(app).post(`${API}/ai/drafts/${draft.body.data.id}/apply`).set(bearer(token));
    expect(applied.status, JSON.stringify(applied.body)).toBe(200);
    expect(applied.body.data).toMatchObject({ kind: "replan", goalId, updatedTasks: 1 });
  });

  it("enforces active-goal limits when applying an AI goal plan", async () => {
    const { token, user } = await signUp();
    for (let index = 0; index < 3; index += 1) {
      const created = await request(app)
        .post(`${API}/goals`)
        .set(bearer(token))
        .send({ title: `Existing goal ${index + 1}` });
      expect(created.status).toBe(201);
    }

    const draft = await createDraft(token);
    const applied = await request(app).post(`${API}/ai/drafts/${draft.id}/apply`).set(bearer(token));

    expect(applied.status).toBe(403);
    expect(applied.body.error.code).toBe("PLAN_LIMIT_REACHED");
    expect(await prisma.goal.count({ where: { userId: user.id } })).toBe(3);
    expect(await prisma.task.count({ where: { userId: user.id } })).toBe(0);
    expect((await prisma.aiDraft.findUniqueOrThrow({ where: { id: draft.id } })).status).toBe("draft");
  });

  it("enforces active-task limits when applying an AI goal plan", async () => {
    const { token, user } = await signUp();
    const personalWorkspace = await prisma.workspace.findFirstOrThrow({
      where: { ownerId: user.id, type: "personal" },
      select: { id: true },
    });
    await prisma.task.createMany({
      data: Array.from({ length: 100 }, (_, index) => ({
        id: randomUUID(),
        workspaceId: personalWorkspace.id,
        userId: user.id,
        title: `Existing task ${index + 1}`,
      })),
    });

    const draft = await createDraft(token);
    const applied = await request(app).post(`${API}/ai/drafts/${draft.id}/apply`).set(bearer(token));

    expect(applied.status).toBe(403);
    expect(applied.body.error.code).toBe("PLAN_LIMIT_REACHED");
    expect(await prisma.goal.count({ where: { userId: user.id } })).toBe(0);
    expect(await prisma.task.count({ where: { userId: user.id } })).toBe(100);
    expect((await prisma.aiDraft.findUniqueOrThrow({ where: { id: draft.id } })).status).toBe("draft");
  });

  it("re-validates a stored plan at apply time and does not apply expired drafts", async () => {
    const { token } = await signUp();
    const draft = await createDraft(token, futureDate(30));
    const stalePlan = structuredClone(draft.plan);
    stalePlan.deadline = futureDate(-1);
    await prisma.aiDraft.update({ where: { id: draft.id }, data: { plan: stalePlan } });

    const applied = await request(app).post(`${API}/ai/drafts/${draft.id}/apply`).set(bearer(token));
    expect(applied.status).toBe(422);
    expect(await prisma.goal.count()).toBe(0);
    expect((await prisma.aiDraft.findUniqueOrThrow({ where: { id: draft.id } })).status).toBe("draft");
  });

  it("does not create duplicates when applied concurrently", async () => {
    const { token } = await signUp();
    const draft = await createDraft(token);
    const results = await Promise.all(
      Array.from({ length: 4 }, () => request(app).post(`${API}/ai/drafts/${draft.id}/apply`).set(bearer(token))),
    );
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(await prisma.goal.count()).toBe(1);
  });

  it("lets the user edit the plan, re-validating it", async () => {
    const { token } = await signUp();
    const draft = await createDraft(token);

    const good = structuredClone(draft.plan);
    good.milestones = good.milestones.slice(0, 1);
    const editedMilestone = good.milestones[0]!;
    editedMilestone.dueDate = futureDate(20);
    // Keep child task deadlines inside the edited milestone. The API correctly
    // rejects plans whose tasks are due after their parent milestone.
    for (const task of editedMilestone.tasks) {
      if (task.dueDate && task.dueDate > editedMilestone.dueDate) task.dueDate = editedMilestone.dueDate;
    }
    const edited = await request(app).patch(`${API}/ai/drafts/${draft.id}`).set(bearer(token)).send({ plan: good });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    expect(edited.body.data.plan.milestones).toHaveLength(1);

    const bad = structuredClone(good);
    bad.milestones[0]!.dueDate = futureDate(400); // after the deadline
    const rejected = await request(app).patch(`${API}/ai/drafts/${draft.id}`).set(bearer(token)).send({ plan: bad });
    expect(rejected.status).toBe(422);

    const garbage = await request(app).patch(`${API}/ai/drafts/${draft.id}`).set(bearer(token)).send({ plan: { hello: 1 } });
    expect(garbage.status).toBe(422);
  });

  it("rejects drafts and prevents applying them afterwards", async () => {
    const { token } = await signUp();
    const draft = await createDraft(token);
    const rejected = await request(app).post(`${API}/ai/drafts/${draft.id}/reject`).set(bearer(token));
    expect(rejected.body.data.status).toBe("rejected");
    expect((await request(app).post(`${API}/ai/drafts/${draft.id}/apply`).set(bearer(token))).status).toBe(409);
    expect(await prisma.goal.count()).toBe(0);
  });

  it("refuses a deadline in the past", async () => {
    const { token } = await signUp();
    const res = await request(app).post(`${API}/ai/goals/plan`).set(bearer(token)).send(planRequest("2020-01-01"));
    expect(res.status).toBe(422);
  });

  it("isolates drafts between users", async () => {
    const alice = await signUp();
    const bob = await signUp();
    const draft = await createDraft(alice.token);
    expect((await request(app).get(`${API}/ai/drafts/${draft.id}`).set(bearer(bob.token))).status).toBe(404);
    expect((await request(app).post(`${API}/ai/drafts/${draft.id}/apply`).set(bearer(bob.token))).status).toBe(404);
    expect((await request(app).get(`${API}/ai/drafts`).set(bearer(bob.token))).body.data).toEqual([]);
  });
});

describe("untrusted model output", () => {
  const validPlan = () => ({
    title: "T",
    successCriteria: "S",
    deadline: futureDate(30),
    assumptions: [],
    uncertainties: [],
    milestones: [
      { title: "M", dueDate: futureDate(30), tasks: [{ title: "x", estimatedMinutes: 30, priority: "low" }] },
    ],
  });

  it("retries once with feedback when the first answer is invalid", async () => {
    const { token } = await signUp();
    const provider = new ScriptedProvider([{ nonsense: true }, validPlan()]);
    setAiProviderForTests(provider);

    const res = await request(app).post(`${API}/ai/goals/plan`).set(bearer(token)).send(planRequest(futureDate(30)));
    expect(res.status).toBe(201);
    expect(provider.structuredCalls).toBe(2);
  });

  it("returns 502 and stores nothing when the model keeps failing", async () => {
    const { token } = await signUp();
    setAiProviderForTests(new ScriptedProvider([{ nonsense: true }]));

    const res = await request(app).post(`${API}/ai/goals/plan`).set(bearer(token)).send(planRequest());
    expect(res.status).toBe(502);
    expect(res.body.error.code).toBe("AI_INVALID_OUTPUT");
    expect(await prisma.aiDraft.count()).toBe(0);
  });

  it("rejects well-formed but unrealistic dates from the model", async () => {
    const { token } = await signUp();
    const plan = validPlan();
    plan.milestones[0]!.dueDate = futureDate(999);
    setAiProviderForTests(new ScriptedProvider([plan]));

    const res = await request(app).post(`${API}/ai/goals/plan`).set(bearer(token)).send(planRequest(futureDate(30)));
    expect(res.status).toBe(502);
  });

  it("warns about unrealistic workloads but still lets the user decide", async () => {
    const { token } = await signUp();
    const plan = validPlan();
    plan.milestones[0]!.tasks = Array.from({ length: 15 }, (_, i) => ({
      title: `t${i}`,
      estimatedMinutes: 600,
      priority: "low" as const,
    }));
    setAiProviderForTests(new ScriptedProvider([plan]));

    const res = await request(app)
      .post(`${API}/ai/goals/plan`)
      .set(bearer(token))
      .send({ ...planRequest(futureDate(30)), weeklyHours: 2 });
    expect(res.status).toBe(201);
    expect(res.body.data.warnings.some((warning: string) => /usable hours/i.test(warning))).toBe(true);
  });

  it("surfaces provider outages as safe errors", async () => {
    const { token } = await signUp();
    setAiProviderForTests({
      name: "down",
      async generateStructured() {
        const { AppError } = await import("../../src/common/errors/app-error.js");
        throw new AppError("The AI provider timed out", 504, { code: "AI_TIMEOUT" });
      },
      async converse() {
        return { text: "", toolCalls: [] };
      },
    });
    const res = await request(app).post(`${API}/ai/goals/plan`).set(bearer(token)).send(planRequest());
    expect(res.status).toBe(504);
  });
});

describe("replanning", () => {
  it("proposes new dates for open tasks and applies them after approval", async () => {
    const { token } = await signUp();
    const goal = (await request(app).post(`${API}/goals`).set(bearer(token)).send({ title: "G", deadline: futureDate(40) })).body.data;
    const ids: string[] = [];
    for (const title of ["a", "b", "c"]) {
      const t = await request(app)
        .post(`${API}/tasks`)
        .set(bearer(token))
        .send({ title, goalId: goal.id, dueAt: new Date(Date.now() - 86_400_000).toISOString() });
      ids.push(t.body.data.id);
    }
    await request(app).patch(`${API}/tasks/${ids[2]}`).set(bearer(token)).send({ status: "done" });

    const draft = await request(app).post(`${API}/ai/goals/${goal.id}/replan`).set(bearer(token)).send({ reason: "I was sick" });
    expect(draft.status, JSON.stringify(draft.body)).toBe(201);
    expect(draft.body.data.plan.adjustments).toHaveLength(2); // the done task is excluded

    const edited = await request(app)
      .patch(`${API}/ai/drafts/${draft.body.data.id}`)
      .set(bearer(token))
      .send({ plan: draft.body.data.plan });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);

    const applied = await request(app).post(`${API}/ai/drafts/${draft.body.data.id}/apply`).set(bearer(token));
    expect(applied.body.data).toMatchObject({ kind: "replan", updatedTasks: 2 });

    const task = await request(app).get(`${API}/tasks/${ids[0]}`).set(bearer(token));
    expect(new Date(task.body.data.dueAt).getTime()).toBeGreaterThan(Date.now());
  });

  it("cannot replan another user's goal", async () => {
    const alice = await signUp();
    const bob = await signUp();
    const goal = (await request(app).post(`${API}/goals`).set(bearer(alice.token)).send({ title: "G", deadline: futureDate(40) })).body.data;
    expect((await request(app).post(`${API}/ai/goals/${goal.id}/replan`).set(bearer(bob.token)).send({})).status).toBe(404);
  });

  it("refuses model adjustments for tasks outside the goal", async () => {
    const { token } = await signUp();
    const goal = (await request(app).post(`${API}/goals`).set(bearer(token)).send({ title: "G", deadline: futureDate(40) })).body.data;
    await request(app).post(`${API}/tasks`).set(bearer(token)).send({ title: "a", goalId: goal.id });
    setAiProviderForTests(
      new ScriptedProvider([
        { summary: "s", assumptions: [], adjustments: [{ taskId: "0197a6e0-0000-7000-8000-000000000000", newDueDate: futureDate(5), reason: "r" }] },
      ]),
    );
    const res = await request(app).post(`${API}/ai/goals/${goal.id}/replan`).set(bearer(token)).send({});
    expect(res.status).toBe(502);
  });
});

describe("Phase 59 chat context", () => {
  it("recalls a Persian name in a fresh conversation without leaking it to another account", async () => {
    const alice = await signUp();
    const bob = await signUp();
    const provider = new ScriptedProvider();
    setAiProviderForTests(provider);
    const ask = async (token: string, message: string) => {
      const res = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({ message });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      return provider.requests.at(-1)?.system;
    };
    await ask(alice.token, "یادت بمونه که اسمم نیلوفره");
    expect(await ask(alice.token, "اسمم چیه؟")).toContain("نیلوفره");
    expect(await ask(alice.token, "چی از من یادت هست؟")).toContain("نیلوفره");
    expect(await ask(bob.token, "اسمم چیه؟")).not.toContain("نیلوفره");
    const secret = await request(app).post(`${API}/ai/memories`).set(bearer(alice.token)).send({ content: "رمز عبور نمونه" });
    expect(secret.status).toBe(400);
  });

  it("retrieves the first user turn beyond the recent history window", async () => {
    const { token, user } = await signUp();
    const workspace = await prisma.workspace.findFirstOrThrow({ where: { ownerId: user.id } });
    const chat = await prisma.aiConversation.create({ data: { workspaceId: workspace.id, userId: user.id, title: "thread" } });
    await prisma.aiConversationMessage.createMany({ data: Array.from({ length: 24 }, (_, index) => ({
      conversationId: chat.id, role: "user" as const, content: index ? `other ${index}` : "violet-cactus", createdAt: new Date(Date.now() - 60000 + index * 1000),
    })) });
    const provider = new ScriptedProvider();
    setAiProviderForTests(provider);
    await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({ conversationId: chat.id, message: "اولین پیامم چی بود؟" }).expect(200);
    expect(provider.requests.at(-1)?.system).toContain("violet-cactus");
  });

  it("refreshes open tasks for a colloquial project follow-up", async () => {
    const { token, user } = await signUp();
    const workspace = await prisma.workspace.findFirstOrThrow({ where: { ownerId: user.id } });
    const project = await prisma.project.create({ data: { workspaceId: workspace.id, name: "سپهر" } });
    const provider = new ScriptedProvider();
    setAiProviderForTests(provider);
    const first = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({ message: "وضعیت پروژه سپهر چطوره؟" }).expect(200);
    await prisma.task.create({ data: { workspaceId: workspace.id, projectId: project.id, title: "fresh-open-task" } });
    await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({ conversationId: first.body.data.conversationId, message: "چی ازش مونده؟" }).expect(200);
    expect(provider.requests.at(-1)?.system).toContain("fresh-open-task");
  });
});

describe("long-term AI memory", () => {
  it("recalls relevant user excerpts from a different conversation without using provider-generated embeddings", async () => {
    const { token } = await signUp();
    const provider = new ScriptedProvider([], [
      { text: "Saved in our chat history.", toolCalls: [] },
      { text: "You said you were studying physics for your exam.", toolCalls: [] },
    ]);
    setAiProviderForTests(provider);

    await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      message: "I am studying physics for my exam this month.",
    }).expect(200);
    await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      message: "What did I tell you about physics?",
    }).expect(200);

    expect(provider.requests.at(-1)?.system).toContain("I am studying physics for my exam this month.");
    expect(provider.requests.at(-1)?.system).toContain("conversational_memory_context");
  });
  it("creates, updates, lists and deletes only the authenticated user's memories", async () => {
    const alice = await signUp();
    const bob = await signUp();
    const created = await request(app).post(`${API}/ai/memories`).set(bearer(alice.token)).send({ content: "Prefer Persian step-by-step explanations", category: "preference" });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const id = created.body.data.id as string;

    expect((await request(app).get(`${API}/ai/memories`).set(bearer(alice.token))).body.data.items).toHaveLength(1);
    expect((await request(app).get(`${API}/ai/memories`).set(bearer(bob.token))).body.data.items).toHaveLength(0);
    expect((await request(app).patch(`${API}/ai/memories/${id}`).set(bearer(bob.token)).send({ content: "Private" })).status).toBe(404);

    const updated = await request(app).patch(`${API}/ai/memories/${id}`).set(bearer(alice.token)).send({ content: "Prefer concise Persian explanations" });
    expect(updated.status).toBe(200);
    expect(updated.body.data.content).toBe("Prefer concise Persian explanations");
    expect((await request(app).delete(`${API}/ai/memories/${id}`).set(bearer(alice.token))).body.data.deleted).toBe(true);
    expect((await request(app).get(`${API}/ai/memories`).set(bearer(alice.token))).body.data.items).toHaveLength(0);
  });

  it("captures facts only when the user explicitly asks NEXORA to remember them", async () => {
    const { token, user } = await signUp();
    setAiProviderForTests(new ScriptedProvider([], [{ text: "حتماً، ذخیره کردم.", toolCalls: [] }]));
    await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({ message: "یادت باشه پاسخ‌ها را فارسی و مرحله‌به‌مرحله بده" });
    expect(await prisma.aiMemory.count({ where: { userId: user.id } })).toBe(1);

    setAiProviderForTests(new ScriptedProvider([], [{ text: "سلام!", toolCalls: [] }]));
    await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({ message: "سلام، امروز چه خبر؟" });
    expect(await prisma.aiMemory.count({ where: { userId: user.id } })).toBe(1);
  });

  it("archives a recognized conflicting preference when the user explicitly saves its replacement", async () => {
    const { token, user } = await signUp();
    const oldMemory = await prisma.aiMemory.create({
      data: { userId: user.id, content: "I prefer concise answers", category: "preference", source: "user" },
    });
    const provider = new ScriptedProvider([], [{ text: "به‌روزرسانی شد.", toolCalls: [] }]);
    setAiProviderForTests(provider);

    const response = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      message: "یادت باشه جواب‌های مفصل رو ترجیح می‌دم",
    }).expect(200);

    const memories = await prisma.aiMemory.findMany({ where: { userId: user.id }, orderBy: { createdAt: "asc" } });
    expect(memories.find((memory) => memory.id === oldMemory.id)?.archivedAt).not.toBeNull();
    expect(memories.filter((memory) => memory.archivedAt === null).map((memory) => memory.content)).toEqual(["جواب های مفصل رو ترجیح می دم"]);
    expect(response.body.data.reply).toBe("به‌روزرسانی شد.");
    expect(provider.requests.at(-1)?.system).toContain("replaced 1 older contradictory preference memory item");
  });
});

describe("assistant chat and tools", () => {
  it("handles ordinary chat when the router selects no workspace tools", async () => {
    const { token } = await signUp();
    setAiProviderForTests(new ScriptedProvider([], [{ text: "Hello from NEXORA.", toolCalls: [] }]));

    const res = await request(app)
      .post(`${API}/ai/chat`)
      .set(bearer(token))
      .send({ message: "Hi" });

    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data.reply).toBe("Hello from NEXORA.");
    expect(res.body.data.toolsUsed).toEqual([]);
    expect(res.body.data.pendingActions).toEqual([]);
  });

  it("never stores or returns a blank assistant reply when a provider returns no text", async () => {
    const { token } = await signUp();
    setAiProviderForTests(new ScriptedProvider([], [{ text: "", toolCalls: [] }]));
    const response = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({ message: "سلام" });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(typeof response.body.data.reply).toBe("string");
    expect(response.body.data.reply.trim().length).toBeGreaterThan(0);
    const conversationId = response.body.data.conversationId as string;
    const history = await request(app).get(`${API}/ai/conversations/${conversationId}/messages`).set(bearer(token));
    const assistant = history.body.data.find((item: { role: string }) => item.role === "assistant");
    expect(assistant.content.trim().length).toBeGreaterThan(0);
  });

  it("read tools run immediately; explicit writes execute end-to-end (v18.93)", async () => {
    const { token } = await signUp();
    setAiProviderForTests(new ScriptedProvider([], [
      { text: "", toolCalls: [{ id: "read-1", name: "list_tasks", input: { limit: 10 } }] },
      { text: "Here are your tasks.", toolCalls: [] },
      { text: "", toolCalls: [{ id: "write-1", name: "create_task", input: { title: "Buy a notebook" } }] },
      { text: "Task created.", toolCalls: [] },
    ]));

    const read = await request(app)
      .post(`${API}/ai/chat`)
      .set(bearer(token))
      .send({ messages: [{ role: "user", content: "please list tasks" }] });
    expect(read.status).toBe(200);
    expect(read.body.data.toolsUsed).toEqual(expect.arrayContaining(["list_tasks"]));
    expect(read.body.data.pendingActions).toEqual([]);

    const write = await request(app)
      .post(`${API}/ai/chat`)
      .set(bearer(token))
      .send({ messages: [{ role: "user", content: "add task: Buy a notebook" }] });
    expect(write.body.data.pendingActions).toHaveLength(1);
    expect(write.body.data.pendingActions[0]).toMatchObject({ tool: "create_task", status: "executed", summary: 'Create task "Buy a notebook"' });
    const persisted = await request(app).get(`${API}/ai/actions?status=pending`).set(bearer(token));
    expect(persisted.status).toBe(200);
    expect(persisted.body.data).toHaveLength(0);
    expect(await prisma.task.count()).toBe(1);

    const actionId = write.body.data.pendingActions[0].id;
    const twice = await request(app).post(`${API}/ai/actions/${actionId}/approve`).set(bearer(token));
    expect(twice.status).toBe(409);
    expect(await prisma.task.count()).toBe(1);
  });

  it("executes a natural Persian task-creation request through the approval lifecycle", async () => {
    const { token } = await signUp();
    const provider = new ScriptedProvider([], [
      { text: "", toolCalls: [{ id: "fa-create-1", name: "create_task", input: { title: "مطالعه ریاضی" } }] },
      { text: "تسک برای تأیید آماده شد.", toolCalls: [] },
    ]);
    setAiProviderForTests(provider);

    const response = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({ message: "یه تسک درست کن برای مطالعه ریاضی" });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(provider.requests.length).toBeGreaterThanOrEqual(1);
    expect(response.body.data.pendingActions).toHaveLength(1);
    expect(response.body.data.pendingActions[0]).toMatchObject({ tool: "create_task", status: "executed" });
    expect(await prisma.task.findFirst({ where: { title: "مطالعه ریاضی" } })).not.toBeNull();
  });

  it("retries a model refusal; the agent then calls create_task itself (v18.93)", async () => {
    const { token } = await signUp();
    const provider = new ScriptedProvider([], [
      { text: "I cannot create tasks.", toolCalls: [] },
      { text: "", toolCalls: [{ id: "retry-create", name: "create_task", input: { title: "Read the architecture guide" } }] },
      { text: "", toolCalls: [] },
    ]);
    setAiProviderForTests(provider);

    const response = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({ message: "Create a task to read the architecture guide" });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(provider.requests.length).toBeGreaterThanOrEqual(2);
    expect(response.body.data.pendingActions).toHaveLength(1);
    expect(response.body.data.pendingActions[0]).toMatchObject({ tool: "create_task", status: "executed" });
    expect(await prisma.task.count()).toBe(1);
  });

  it("understands and corrects an obvious Persian title typo before preparing the task", async () => {
    const { token, user } = await signUp();
    const provider = new ScriptedProvider([{
      turnKind: "request",
      route: "workspace_change",
      domains: ["task"],
      action: "create",
      operation: "write",
      confidence: 0.97,
      explicitness: "explicit",
      referencesPreviousContext: false,
      slots: {
        taskTitle: { value: "مطالعه ریاضی", evidence: "مطاله ریاضی" },
        calendarTitle: null,
        goalTitle: null,
        projectTitle: null,
        dateExpression: null,
        timeRange: null,
        normalizedTimeRange24: null,
        dayPart: null,
        targetReference: null,
        assigneeName: null,
      },
      missingSlots: [],
      clarification: null,
    }], [
      { text: "", toolCalls: [{ id: "typo-create", name: "create_task", input: { title: "مطالعه ریاضی" } }] },
      { text: "تسک «مطالعه ریاضی» ساخته شد.", toolCalls: [] },
    ]);
    setAiProviderForTests(provider);

    const response = await request(app).post(`${API}/ai/chat`).set(bearer(token))
      .send({ message: "یه تسک برای مطاله ریاضی بزار" });

    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(provider.structuredCalls).toBe(1);
    expect(provider.requests).toHaveLength(2);
    expect(response.body.data.pendingActions).toHaveLength(1);
    expect(response.body.data.pendingActions[0]).toMatchObject({
      tool: "create_task",
      status: "executed",
      args: { title: "مطالعه ریاضی" },
    });
    expect(response.body.data.reply).toContain("مطالعه ریاضی");
    expect(await prisma.task.count({ where: { userId: user.id } })).toBe(1);
  });

  it("queues only one write action when the model emits duplicate create_task calls", async () => {
    const { token } = await signUp();
    const provider = new ScriptedProvider([], [
      { text: "", toolCalls: [
        { id: "create-first", name: "create_task", input: { title: "Study" } },
        { id: "create-duplicate", name: "create_task", input: { title: "Study again" } },
      ] },
      { text: "One task is prepared for approval.", toolCalls: [] },
    ]);
    setAiProviderForTests(provider);

    const response = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({ message: "Create a task called Study" });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(response.body.data.pendingActions).toHaveLength(1);
    expect(response.body.data.pendingActions[0].args).toMatchObject({ title: "Study" });
    expect(response.body.data.toolsUsed).toEqual(expect.arrayContaining(["create_task"]));
    expect(provider.requests.length).toBeGreaterThanOrEqual(1);
    expect(await prisma.task.count()).toBe(1);
  });

  it("deduplicates identical pending actions created by concurrent chat requests", async () => {
    const { token, user } = await signUp();
    const submit = () => request(app)
      .post(`${API}/ai/chat`)
      .set(bearer(token))
      .send({ messages: [{ role: "user", content: "add task: Concurrency-safe action" }] });

    const [first, second] = await Promise.all([submit(), submit()]);
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(second.status, JSON.stringify(second.body)).toBe(200);
    expect(first.body.data.pendingActions).toHaveLength(1);
    expect(second.body.data.pendingActions).toHaveLength(1);
    expect(first.body.data.pendingActions[0].id).toBe(second.body.data.pendingActions[0].id);
    expect(await prisma.aiPendingAction.count({ where: { userId: user.id, tool: "create_task", status: "pending" } })).toBe(1);
    expect(await prisma.task.count({ where: { userId: user.id } })).toBe(0);
  });

  it("approves the latest pending-action arguments when a follow-up update races with approval", async () => {
    const { token, user } = await signUp();
    const workspace = await prisma.workspace.findFirstOrThrow({ where: { ownerId: user.id, type: "personal" }, select: { id: true } });
    const action = await prisma.aiPendingAction.create({
      data: {
        userId: user.id,
        workspaceId: workspace.id,
        tool: "create_task",
        args: { title: "Original action version" },
        status: "pending",
        expiresAt: new Date(Date.now() + 60 * 60_000),
      },
    });

    let signalLocked!: () => void;
    let releaseTransaction!: () => void;
    const locked = new Promise<void>((resolve) => { signalLocked = resolve; });
    const hold = new Promise<void>((resolve) => { releaseTransaction = resolve; });
    const updateAction = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "AiPendingAction" WHERE "id" = ${action.id}::uuid FOR UPDATE`;
      await tx.aiPendingAction.update({ where: { id: action.id }, data: { args: { title: "Updated action version" } } });
      signalLocked();
      await hold;
    });

    await locked;
    const approval = request(app).post(`${API}/ai/actions/${action.id}/approve`).set(bearer(token)).then((response) => response);
    // Let the approval request read the pre-update row and reach its claim path
    // while the update transaction still owns the row lock.
    await new Promise((resolve) => setTimeout(resolve, 50));
    releaseTransaction();
    await updateAction;

    const approved = await approval;
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect(approved.body.data.status).toBe("executed");
    expect(await prisma.task.findFirst({ where: { userId: user.id, title: "Original action version" } })).toBeNull();
    expect(await prisma.task.count({ where: { userId: user.id, title: "Updated action version" } })).toBe(1);
  });

  it("enforces the required task lookup and mutation tools when a provider ignores tool_choice", async () => {
    const { token } = await signUp();
    const created = await request(app).post(`${API}/tasks`).set(bearer(token)).send({ title: "Read the architecture guide" });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const taskId = created.body.data.id as string;
    const provider = new ScriptedProvider([], [
      { text: "", toolCalls: [{ id: "wrong-read", name: "list_tasks", input: { limit: 10 } }] },
      { text: "", toolCalls: [{ id: "correct-read", name: "list_my_work_tasks", input: { q: "Read the architecture guide", limit: 10 } }] },
      { text: "", toolCalls: [{ id: "correct-write", name: "update_task", input: { taskId, status: "done" } }] },
      { text: "Task completion is prepared for approval.", toolCalls: [] },
    ]);
    setAiProviderForTests(provider);

    const response = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      message: "تسک من را تکمیل کن: Read the architecture guide",
    });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    // v18.93: no forced tool_choice any more — the agent sees the full
    // toolbox and picks the lookup + mutation tools itself (scripted here).
    expect(provider.requests[0]?.toolChoice).toBeUndefined();
    expect(provider.requests[0]?.tools?.map((tool) => tool.name)).toEqual(expect.arrayContaining(["list_my_work_tasks", "update_task"]));
    expect(response.body.data.toolsUsed).toEqual(expect.arrayContaining(["list_my_work_tasks", "update_task"]));
    expect(response.body.data.pendingActions).toHaveLength(1);
    expect(response.body.data.pendingActions[0]).toMatchObject({ tool: "update_task", status: "executed" });
    expect((await prisma.task.findUniqueOrThrow({ where: { id: taskId } })).status).toBe("done");
  });

  it("binds AI task-update approvals to the task version captured at proposal time", async () => {
    const { token } = await signUp();
    const created = await request(app).post(`${API}/tasks`).set(bearer(token)).send({ title: "Read the architecture guide" });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const taskId = created.body.data.id as string;

    const provider = new ScriptedProvider([U_PLANNING], [
      { text: "", toolCalls: [{ id: "wrong-read-stale", name: "list_tasks", input: { limit: 10 } }] },
      { text: "", toolCalls: [{ id: "correct-read-stale", name: "list_my_work_tasks", input: { q: "Read the architecture guide", limit: 10 } }] },
      { text: "", toolCalls: [{ id: "update-stale", name: "update_task", input: { taskId, status: "done" } }] },
      { text: "The update is ready for approval.", toolCalls: [] },
    ]);
    setAiProviderForTests(provider);

    const proposed = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      message: "تسک من را تکمیل کن: Read the architecture guide",
    });
    expect(proposed.status, JSON.stringify(proposed.body)).toBe(200);
    expect(proposed.body.data.pendingActions).toHaveLength(1);
    const actionId = proposed.body.data.pendingActions[0].id as string;
    const pending = await prisma.aiPendingAction.findUniqueOrThrow({ where: { id: actionId } });
    expect(pending.taskVersion).toBe(1);

    const externalEdit = await request(app).patch(`${API}/tasks/${taskId}`).set(bearer(token)).send({
      title: "Updated outside AI",
      version: 1,
    });
    expect(externalEdit.status, JSON.stringify(externalEdit.body)).toBe(200);
    expect(externalEdit.body.data.version).toBe(2);

    const approval = await request(app).post(`${API}/ai/actions/${actionId}/approve`).set(bearer(token));
    expect(approval.status).toBe(409);
    expect(approval.body.error.code).toBe("TASK_VERSION_CONFLICT");
    const resolved = await prisma.aiPendingAction.findUniqueOrThrow({ where: { id: actionId } });
    expect(resolved.status).toBe("failed");
    expect((resolved.result as { error?: string }).error).toBe("TASK_VERSION_CONFLICT");
    const unchanged = await prisma.task.findUniqueOrThrow({ where: { id: taskId } });
    expect(unchanged).toMatchObject({ title: "Updated outside AI", status: "todo", version: 2 });
  });

  it("executes an approved AI task update with a stable command receipt", async () => {
    const { token, user } = await signUp();
    const created = await request(app).post(`${API}/tasks`).set(bearer(token)).send({ title: "Review release checklist" });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const taskId = created.body.data.id as string;

    const provider = new ScriptedProvider([U_PLANNING], [
      { text: "", toolCalls: [{ id: "wrong-read-success", name: "list_tasks", input: { limit: 10 } }] },
      { text: "", toolCalls: [{ id: "correct-read-success", name: "list_my_work_tasks", input: { q: "Review release checklist", limit: 10 } }] },
      { text: "", toolCalls: [{ id: "update-success", name: "update_task", input: { taskId, status: "done" } }] },
      { text: "The update is ready for approval.", toolCalls: [] },
    ]);
    setAiProviderForTests(provider);

    const proposed = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      message: "تسک من را تکمیل کن: Review release checklist",
    });
    expect(proposed.status, JSON.stringify(proposed.body)).toBe(200);
    expect(proposed.body.data.pendingActions).toHaveLength(1);
    const actionId = proposed.body.data.pendingActions[0].id as string;
    expect((await prisma.aiPendingAction.findUniqueOrThrow({ where: { id: actionId } })).taskVersion).toBe(1);

    const approved = await request(app).post(`${API}/ai/actions/${actionId}/approve`).set(bearer(token));
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect(approved.body.data.status).toBe("executed");
    expect(await prisma.task.findUniqueOrThrow({ where: { id: taskId } })).toMatchObject({
      status: "done",
      version: 2,
    });
    const receipt = await prisma.taskCommand.findFirst({
      where: { userId: user.id, idempotencyKey: `ai-action:${actionId}` },
    });
    expect(receipt).toMatchObject({ command: "update", taskId, status: "completed" });
  });

  it("asks for a task title instead of claiming task creation is unavailable", async () => {
    const { token } = await signUp();
    const provider = new ScriptedProvider([], [{ text: "I cannot create tasks.", toolCalls: [] }]);
    setAiProviderForTests(provider);

    const response = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({ message: "یک تسک برام درست کن" });
    expect(response.status).toBe(200);
    expect(response.body.data.reply).toBe("حتماً. عنوان تسک چی باشه؟");
    expect(response.body.data.pendingActions).toEqual([]);
    expect(await prisma.task.count()).toBe(0);
  });

  it("asks for a title for an English task request that only says 'for me'", async () => {
    const { token } = await signUp();
    const provider = new ScriptedProvider(
      [U({ missingSlots: ["title"], clarification: "Sure. What should I call the task?" })],
      [{ text: "Sure. What should I call the task?", toolCalls: [] }],
    );
    setAiProviderForTests(provider);

    const response = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({ message: "Create a task for me." });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(response.body.data.reply).toBe("Sure. What should I call the task?");
    expect(response.body.data.pendingActions).toEqual([]);
    expect(provider.structuredCalls).toBe(1);
    expect(await prisma.task.count()).toBe(0);
  });

  it("resolves an assigned task to the verified workspace member ID before approval", async () => {
    const owner = await signUp();
    const member = await signUp();
    await prisma.user.update({ where: { id: member.user.id }, data: { name: "Maya", emailVerifiedAt: new Date() } });

    const workspace = await request(app).post(`${API}/workspaces`).set(bearer(owner.token)).send({ name: "AI Assignment Team" });
    expect(workspace.status).toBe(201);
    const workspaceId = workspace.body.data.id as string;
    const invitation = await request(app).post(`${API}/workspaces/${workspaceId}/invitations`).set(bearer(owner.token))
      .send({ email: member.user.email, role: "member" });
    expect(invitation.status).toBe(201);
    const accepted = await request(app).post(`${API}/workspaces/invitations/accept`).set(bearer(member.token))
      .send({ token: invitation.body.data.token });
    expect(accepted.status).toBe(200);

    const provider = new ScriptedProvider([], [
      { text: "", toolCalls: [{ id: "members-read", name: "list_workspace_members", input: { limit: 20 } }] },
      { text: "", toolCalls: [{ id: "assigned-create", name: "create_task", input: { title: "Prepare release notes", assigneeId: "maya" } }] },
    ]);
    setAiProviderForTests(provider);

    const response = await request(app).post(`${API}/ai/chat`).set(bearer(owner.token)).set("x-workspace-id", workspaceId)
      .send({ message: "Create a task called Prepare release notes and assign it to Maya." });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(response.body.data.pendingActions).toHaveLength(1);
    expect(response.body.data.pendingActions[0]).toMatchObject({
      tool: "create_task",
      status: "executed",
      args: { title: "Prepare release notes", assigneeId: member.user.id },
    });
    expect(response.body.data.toolsUsed).toEqual(expect.arrayContaining(["list_workspace_members", "create_task"]));
    const memberToolResult = provider.requests.flatMap((item) => item.messages).find((message) => message.role === "tool"
      && message.results.some((result) => result.name === "list_workspace_members"));
    const memberPayload = memberToolResult?.role === "tool"
      ? memberToolResult.results.find((result) => result.name === "list_workspace_members")?.content
      : undefined;
    expect(JSON.parse(memberPayload ?? "{}").items).toEqual([{ id: member.user.id, name: "Maya", role: "member" }]);
    expect(await prisma.task.count({ where: { workspaceId } })).toBe(1);
    expect(await prisma.task.findFirst({ where: { workspaceId, title: "Prepare release notes", assigneeId: member.user.id } })).not.toBeNull();
  });

  it("uses a short Persian title answer to finish the original task-creation request", async () => {
    const { token } = await signUp();
    const provider = new ScriptedProvider([], [
      { text: "حتماً. عنوان تسک چی باشه؟", toolCalls: [] },
      { text: "", toolCalls: [{ id: "followup-create", name: "create_task", input: { title: "طراحی دیجیتال" } }] },
      { text: "تسک برای تأیید آماده شد.", toolCalls: [] },
    ]);
    setAiProviderForTests(provider);

    const first = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({ message: "می‌تونی برام تسک بسازی؟" });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body.data.reply).toContain("عنوان تسک");
    expect(first.body.data.pendingActions).toEqual([]);
    const conversationId = first.body.data.conversationId as string;

    const second = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({ conversationId, message: "طراحی دیجیتال" });
    expect(second.status, JSON.stringify(second.body)).toBe(200);
    expect(second.body.data.pendingActions).toHaveLength(1);
    expect(second.body.data.pendingActions[0]).toMatchObject({ tool: "create_task", status: "executed" });
    expect(second.body.data.toolsUsed).toEqual(expect.arrayContaining(["create_task"]));
    expect(await prisma.task.count()).toBe(1);
    expect(await prisma.task.findFirst({ where: { title: "طراحی دیجیتال" } })).not.toBeNull();
  });

  it("understands a verb-light Persian request and normalizes spoken time only when the day-part is explicit", async () => {
    const { token, user } = await signUp();
    const tomorrow = addDays(localDate(new Date(), "Asia/Tehran"), 1);
    const provider = new ScriptedProvider([{
      turnKind: "request",
      route: "workspace_change",
      domains: ["task", "calendar"],
      action: "create",
      operation: "write",
      confidence: 0.96,
      explicitness: "explicit",
      referencesPreviousContext: false,
      slots: {
        taskTitle: { value: "فیزیک ۴", evidence: "فیزیک ۴" },
        calendarTitle: null,
        goalTitle: null,
        projectTitle: null,
        dateExpression: { value: "فردا", evidence: "فردا" },
        timeRange: { value: "شش تا هشت عصر", evidence: "شش تا هشت عصر" },
        normalizedTimeRange24: { value: "18:00–20:00", evidence: "شش تا هشت عصر" },
        dayPart: { value: "عصر", evidence: "عصر" },
        targetReference: null,
        assigneeName: null,
      },
      missingSlots: [],
      clarification: null,
    }], [
      { text: "", toolCalls: [{ id: "verb-light-create", name: "create_task", input: {
        title: "فیزیک ۴",
        startAt: zonedTimeToUtc({ year: tomorrow.year, month: tomorrow.month, day: tomorrow.day, hour: 18, minute: 0 }, "Asia/Tehran").toISOString(),
        dueAt: zonedTimeToUtc({ year: tomorrow.year, month: tomorrow.month, day: tomorrow.day, hour: 20, minute: 0 }, "Asia/Tehran").toISOString(),
      } }] },
      { text: "تسک و بلوک تقویم ثبت شد.", toolCalls: [] },
    ]);
    setAiProviderForTests(provider);

    const response = await request(app).post(`${API}/ai/chat`).set(bearer(token))
      .send({ message: "فردا فیزیک ۴ از ساعت شش تا هشت عصر بساز" });

    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(response.body.data.pendingActions).toHaveLength(1);
    expect(response.body.data.pendingActions[0]).toMatchObject({
      tool: "create_task",
      status: "executed",
      args: { title: "فیزیک ۴", calendarBlock: { startsAt: expect.any(String), endsAt: expect.any(String) } },
    });
    const block = response.body.data.pendingActions[0].args.calendarBlock;
    expect(new Date(block.endsAt).getTime() - new Date(block.startsAt).getTime()).toBe(2 * 60 * 60 * 1000);
    expect(provider.structuredCalls).toBe(1);
    expect(provider.requests).toHaveLength(2);
    const usageEvents = await prisma.aiUsageEvent.findMany({ where: { userId: user.id, feature: "chat" } });
    const structuredEvents = usageEvents.filter((event) => event.operation === "structured");
    expect(structuredEvents).toHaveLength(1);
    expect(structuredEvents[0]).toMatchObject({
      operation: "structured",
      gatewayRequestId: expect.any(String),
      conversationTurnId: expect.any(String),
      attemptNumber: 1,
    });
    expect(await prisma.task.count({ where: { userId: user.id } })).toBe(1);
  });

  it("applies a natural-language title correction with tools without creating a duplicate (v18.93)", async () => {
    const { token, user } = await signUp();
    const steps: ConverseResult[] = [
      { text: "", toolCalls: [{ id: "orig-create", name: "create_task", input: { title: "Original title" } }] },
      { text: "Task prepared.", toolCalls: [] },
    ];
    const provider = new ScriptedProvider([
      U_PLANNING,
      U({ turnKind: "correction", action: "update", referencesPreviousContext: true,
        slots: { ...nullSlots, taskTitle: { value: "فیزیک ۴", evidence: "فیزیک ۴" } } }),
    ], steps);
    setAiProviderForTests(provider);

    const first = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({ message: "Add task: Original title" });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body.data.pendingActions).toHaveLength(1);
    const conversationId = first.body.data.conversationId as string;
    const actionId = first.body.data.pendingActions[0].id as string;
    const approvedFirst = await request(app).post(`${API}/ai/actions/${actionId}/approve`).set(bearer(token));
    expect(approvedFirst.status, JSON.stringify(approvedFirst.body)).toBe(200);
    const task = await prisma.task.findFirstOrThrow({ where: { userId: user.id, title: "Original title" } });

    steps.push({ text: "", toolCalls: [{ id: "title-fix", name: "update_task", input: { taskId: task.id, title: "فیزیک ۴" } }] });
    steps.push({ text: "عنوان تسک به «فیزیک ۴» تغییر کرد.", toolCalls: [] });
    const corrected = await request(app).post(`${API}/ai/chat`).set(bearer(token))
      .send({ conversationId, message: "نه، فیزیک ۴" });
    expect(corrected.status, JSON.stringify(corrected.body)).toBe(200);
    expect(corrected.body.data.reply).toContain("فیزیک ۴");
    expect(await prisma.task.count({ where: { userId: user.id } })).toBe(1);
    expect((await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).title).toBe("فیزیک ۴");
  });

  it("rejects a model-invented task title when the user did not supply one", async () => {
    const { token } = await signUp();
    const provider = new ScriptedProvider([], [
      { text: "", toolCalls: [{ id: "invented-title", name: "create_task", input: { title: "Untitled task" } }] },
      { text: "عنوان تسک چی باشه؟", toolCalls: [] },
    ]);
    setAiProviderForTests(provider);

    const response = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({ message: "یک تسک برام درست کن" });
    expect(response.status).toBe(200);
    expect(response.body.data.reply).toBe("حتماً. عنوان تسک چی باشه؟");
    expect(response.body.data.pendingActions).toEqual([]);
    expect(await prisma.task.count()).toBe(0);
  });

  it("does not report a malformed write tool as successfully used", async () => {
    const { token } = await signUp();
    const provider = new ScriptedProvider([], [
      { text: "", toolCalls: [{ id: "invalid-document", name: "create_document", input: { title: "", body: "" } }] },
      { text: "I could not prepare that document.", toolCalls: [] },
    ]);
    setAiProviderForTests(provider);

    const response = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({ message: "Create a document called Architecture notes" });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(response.body.data.toolsUsed).not.toContain("create_document");
    expect(response.body.data.pendingActions).toEqual([]);
    expect(await prisma.workspaceDocument.count()).toBe(0);
  });

  it("creates a task and linked calendar block for an exact time window after one approval", async () => {
    const { token, user } = await signUp();
    const date = futureDate(2);
    // signUp uses Asia/Tehran: 15:00–16:00 local is 11:30–12:30 UTC.
    const startsAt = new Date(`${date}T11:30:00.000Z`).toISOString();
    const dueAt = new Date(`${date}T12:30:00.000Z`).toISOString();
    const provider = new ScriptedProvider([
      {},
      U({ route: "workspace_insight", domains: ["task"], action: "inspect", operation: "read", referencesPreviousContext: true }),
    ], [
      { text: "", toolCalls: [{ id: "timed-task", name: "create_task", input: { title: "مطالعه", startAt: startsAt, dueAt } }] },
      { text: "تسک و بلوک تقویم آن ثبت شد.", toolCalls: [] },
      { text: "تأیید قبلی ثبت شده است؛ تسک و بلوک تقویم از قبل ثبت شده‌اند.", toolCalls: [] },
    ]);
    setAiProviderForTests(provider);

    const response = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      message: `برای تاریخ ${date} تسک بزار برای مطالعه از ساعت ۱۵:۰۰ تا ۱۶:۰۰`,
    });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(provider.requests.length).toBeGreaterThanOrEqual(1);
    expect(response.body.data.pendingActions).toHaveLength(1);
    expect(response.body.data.pendingActions[0].args).toMatchObject({
      title: "مطالعه",
      startAt: startsAt,
      dueAt,
      calendarBlock: { startsAt, endsAt: dueAt },
    });
    expect(response.body.data.reply).toContain("بلوک تقویم");
    expect(response.body.data.pendingActions[0]).toMatchObject({ tool: "create_task", status: "executed" });
    expect(await prisma.task.count()).toBe(1);
    expect(await prisma.scheduleBlock.count()).toBe(1);

    const actionId = response.body.data.pendingActions[0].id as string;
    const commandReceipt = await prisma.taskCommand.findFirst({
      where: { userId: user.id, idempotencyKey: `ai-action:${actionId}` },
    });
    expect(commandReceipt).toMatchObject({ command: "create_with_schedule", status: "completed" });
    const acknowledged = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      conversationId: response.body.data.conversationId,
      message: "تأیید کردم که",
    });
    expect(acknowledged.status, JSON.stringify(acknowledged.body)).toBe(200);
    expect(acknowledged.body.data.reply).toContain("تأیید قبلی ثبت شده");
    const task = await prisma.task.findFirstOrThrow({ where: { title: "مطالعه" } });
    expect(task.startAt?.toISOString()).toBe(startsAt);
    expect(task.dueAt?.toISOString()).toBe(dueAt);
    const block = await prisma.scheduleBlock.findFirstOrThrow({ where: { userId: user.id, taskId: task.id } });
    expect(block.title).toBe(task.title);
    expect(block.startsAt.toISOString()).toBe(startsAt);
    expect(block.endsAt.toISOString()).toBe(dueAt);
    const calendar = await request(app)
      .get(`${API}/schedule/blocks?from=${encodeURIComponent(new Date(new Date(startsAt).getTime() - 60_000).toISOString())}&to=${encodeURIComponent(new Date(new Date(dueAt).getTime() + 60_000).toISOString())}`)
      .set(bearer(token));
    expect(calendar.status, JSON.stringify(calendar.body)).toBe(200);
    expect(calendar.body.data).toEqual(expect.arrayContaining([expect.objectContaining({ id: block.id, title: "مطالعه" })]));
  });

  it("keeps exact-time task creation idempotent when the user asks to add it to the calendar again", async () => {
    const { token, user } = await signUp();
    const date = Array.from({ length: 7 }, (_, index) => futureDate(index + 1)).find((candidate) => new Date(`${candidate}T12:00:00.000Z`).getUTCDay() === 0)!;
    // signUp uses Asia/Tehran: 15:00–16:00 local is 11:30–12:30 UTC.
    // Use Sunday to prove an explicitly chosen personal study slot is not
    // rejected solely because the default planner availability is Mon–Fri.
    const startsAt = new Date(`${date}T11:30:00.000Z`).toISOString();
    const dueAt = new Date(`${date}T12:30:00.000Z`).toISOString();
    const provider = new ScriptedProvider([
      {},
      U({ route: "workspace_insight", domains: ["calendar", "task"], action: "inspect", operation: "read", referencesPreviousContext: true }),
    ], [
      { text: "", toolCalls: [{ id: "chemistry-task", name: "create_task", input: { title: "مطالعه درس شیمی ۱", startAt: startsAt, dueAt } }] },
      { text: "تسک و بلوک تقویم ثبت شد.", toolCalls: [] },
      { text: "این تسک از قبل در تقویم ثبت شده است؛ تسک جدیدی ساخته نشد.", toolCalls: [] },
    ]);
    setAiProviderForTests(provider);

    const first = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      message: `برای تاریخ ${date} از ساعت ۱۵:۰۰ تا ۱۶:۰۰ تسک بساز برای مطالعه درس شیمی ۱`,
    });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body.data.pendingActions).toHaveLength(1);
    expect(first.body.data.pendingActions[0].args).toMatchObject({
      title: "مطالعه درس شیمی ۱",
      startAt: startsAt,
      dueAt,
      calendarBlock: { startsAt, endsAt: dueAt },
    });
    const actionId = first.body.data.pendingActions[0].id as string;
    expect(first.body.data.pendingActions[0]).toMatchObject({ tool: "create_task", status: "executed" });
    expect(await prisma.task.count()).toBe(1);
    expect(await prisma.scheduleBlock.count()).toBe(1);
    const conversationId = first.body.data.conversationId as string;

    const followUp = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      conversationId,
      message: "توی تقویم هم بزارش",
    });
    expect(followUp.status, JSON.stringify(followUp.body)).toBe(200);
    expect(followUp.body.data.reply).toContain("از قبل");
    expect(followUp.body.data.pendingActions).toHaveLength(0);
    expect(await prisma.task.count()).toBe(1);
    expect(await prisma.scheduleBlock.count()).toBe(1);

    const task = await prisma.task.findFirstOrThrow({ where: { title: "مطالعه درس شیمی ۱" } });
    expect(task.startAt?.toISOString()).toBe(startsAt);
    expect(task.dueAt?.toISOString()).toBe(dueAt);
    const blocks = await prisma.scheduleBlock.findMany({ where: { userId: user.id, taskId: task.id } });
    expect(blocks).toHaveLength(1);
    const executedAction = await prisma.aiPendingAction.findUniqueOrThrow({ where: { id: actionId } });
    expect(executedAction.status).toBe("executed");
    expect((executedAction.result as { calendarBlock?: unknown }).calendarBlock).toMatchObject({ taskId: task.id, startsAt, endsAt: dueAt });
    expect(blocks[0]).toMatchObject({ title: task.title, status: "planned" });
    expect(blocks[0]!.startsAt.toISOString()).toBe(startsAt);
    expect(blocks[0]!.endsAt.toISOString()).toBe(dueAt);
  });

  it("prepares and commits a Persian task-plus-calendar request through the agent's tool call (v18.93)", async () => {
    const { token, user } = await signUp();
    const tomorrow = addDays(localDate(new Date(), "Asia/Tehran"), 1);
    const startsAt = zonedTimeToUtc({ year: tomorrow.year, month: tomorrow.month, day: tomorrow.day, hour: 21, minute: 0 }, "Asia/Tehran").toISOString();
    const endsAt = zonedTimeToUtc({ year: tomorrow.year, month: tomorrow.month, day: tomorrow.day, hour: 22, minute: 0 }, "Asia/Tehran").toISOString();
    const provider = new ScriptedProvider([], [
      { text: "", toolCalls: [{ id: "fa-timed", name: "create_task", input: { title: "فیزیک", startAt: startsAt, dueAt: endsAt } }] },
      { text: "تسک و بلوک تقویم ثبت شد.", toolCalls: [] },
    ]);
    setAiProviderForTests(provider);

    const response = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      message: "بیا تو تقویم برای فردا ساعت 9 شب تا 10 یک تسک با موضوع فیزیک بزار",
    });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(response.body.data.pendingActions).toHaveLength(1);
    expect(response.body.data.pendingActions[0]).toMatchObject({
      tool: "create_task",
      status: "executed",
      args: {
        title: "فیزیک",
        startAt: startsAt,
        dueAt: endsAt,
        calendarBlock: { startsAt, endsAt },
      },
    });
    expect(await prisma.task.count({ where: { userId: user.id } })).toBe(1);
    expect(await prisma.scheduleBlock.count({ where: { userId: user.id } })).toBe(1);
    const task = await prisma.task.findFirstOrThrow({ where: { userId: user.id, title: "فیزیک" } });
    const block = await prisma.scheduleBlock.findFirstOrThrow({ where: { userId: user.id, taskId: task.id } });
    expect(task.startAt?.toISOString()).toBe(startsAt);
    expect(task.dueAt?.toISOString()).toBe(endsAt);
    expect(block.startsAt.toISOString()).toBe(startsAt);
    expect(block.endsAt.toISOString()).toBe(endsAt);
  });

  it("cancels a pending task creation when the user says delete it (agent rejects it, v18.93)", async () => {
    const { token, user } = await signUp();
    const tomorrow = addDays(localDate(new Date(), "Asia/Tehran"), 1);
    const startsAt = zonedTimeToUtc({ year: tomorrow.year, month: tomorrow.month, day: tomorrow.day, hour: 17, minute: 0 }, "Asia/Tehran").toISOString();
    const endsAt = zonedTimeToUtc({ year: tomorrow.year, month: tomorrow.month, day: tomorrow.day, hour: 18, minute: 0 }, "Asia/Tehran").toISOString();
    const steps: ConverseResult[] = [
      { text: "", toolCalls: [{ id: "chem-create", name: "create_task", input: { title: "شیمی ۱۳", startAt: startsAt, dueAt: endsAt } }] },
      { text: "Prepared.", toolCalls: [] },
    ];
    const provider = new ScriptedProvider([U_PLANNING, U({ action: "delete", referencesPreviousContext: true })], steps);
    setAiProviderForTests(provider);

    const first = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      message: "برای فردا ساعت ۱۷ تا ۱۸ یک تسک با موضوع شیمی ۱۳ بساز",
    });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body.data.pendingActions).toHaveLength(1);
    const actionId = first.body.data.pendingActions[0].id as string;

    steps.push({ text: "", toolCalls: [{ id: "list-pending", name: "list_pending_actions", input: {} }] });
    steps.push({ text: "", toolCalls: [{ id: "reject-it", name: "reject_pending_action", input: { actionId } }] });
    steps.push({ text: "لغو کردم؛ تسک ساخته نشد.", toolCalls: [] });
    const cancelled = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      conversationId: first.body.data.conversationId,
      message: "بیا حذفش کن",
    });
    expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);
    expect(cancelled.body.data.reply).toContain("لغو کردم");
    expect(cancelled.body.data.pendingActions).toMatchObject([{ id: actionId, status: "rejected" }]);
    expect((await prisma.aiPendingAction.findUniqueOrThrow({ where: { id: actionId } })).status).toBe("rejected");
    expect(await prisma.task.count({ where: { userId: user.id } })).toBe(0);
    expect(await prisma.scheduleBlock.count({ where: { userId: user.id } })).toBe(0);
  });

  it("updates the existing pending task time instead of creating another task action (v18.93)", async () => {
    const { token, user } = await signUp();
    const tomorrow = addDays(localDate(new Date(), "Asia/Tehran"), 1);
    const expectedStart = zonedTimeToUtc({ year: tomorrow.year, month: tomorrow.month, day: tomorrow.day, hour: 19, minute: 0 }, "Asia/Tehran").toISOString();
    const expectedEnd = zonedTimeToUtc({ year: tomorrow.year, month: tomorrow.month, day: tomorrow.day, hour: 21, minute: 0 }, "Asia/Tehran").toISOString();
    const oldStart = zonedTimeToUtc({ year: tomorrow.year, month: tomorrow.month, day: tomorrow.day, hour: 17, minute: 0 }, "Asia/Tehran").toISOString();
    const oldEnd = zonedTimeToUtc({ year: tomorrow.year, month: tomorrow.month, day: tomorrow.day, hour: 18, minute: 0 }, "Asia/Tehran").toISOString();
    const steps: ConverseResult[] = [
      { text: "", toolCalls: [{ id: "chem-create", name: "create_task", input: { title: "شیمی ۱۳", startAt: oldStart, dueAt: oldEnd } }] },
      { text: "Prepared.", toolCalls: [] },
      { text: "چه روز و چه ساعتی؟", toolCalls: [] },
    ];
    const provider = new ScriptedProvider([
      U_PLANNING,
      U({ action: "update", referencesPreviousContext: true, missingSlots: ["date", "time_range"], clarification: "چه روز و چه ساعتی؟" }),
      U({ referencesPreviousContext: true }),
    ], steps);
    setAiProviderForTests(provider);

    const first = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      message: "برای فردا ساعت ۱۷ تا ۱۸ یک تسک با موضوع شیمی ۱۳ بساز",
    });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    const actionId = first.body.data.pendingActions[0].id as string;

    const change = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      conversationId: first.body.data.conversationId,
      message: "زمانشو تغییر بده",
    });
    expect(change.status, JSON.stringify(change.body)).toBe(200);
    expect(change.body.data.reply).toContain("چه روز و چه ساعتی");
    expect(change.body.data.pendingActions).toHaveLength(0);

    steps.push({ text: "", toolCalls: [{ id: "reject-old", name: "reject_pending_action", input: { actionId } }] });
    steps.push({ text: "", toolCalls: [{ id: "chem-recreate", name: "create_task", input: { title: "شیمی ۱۳", startAt: expectedStart, dueAt: expectedEnd } }] });
    steps.push({ text: "زمان تسک به‌روزرسانی شد و ثبت شد.", toolCalls: [] });
    const newTime = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      conversationId: first.body.data.conversationId,
      message: "۱۹ تا ۲۱",
    });
    expect(newTime.status, JSON.stringify(newTime.body)).toBe(200);
    expect(newTime.body.data.pendingActions).toEqual(expect.arrayContaining([
      expect.objectContaining({
        tool: "create_task",
        status: "executed",
        args: {
          title: "شیمی ۱۳",
          startAt: expectedStart,
          dueAt: expectedEnd,
          calendarBlock: { startsAt: expectedStart, endsAt: expectedEnd },
        },
      }),
    ]));
    expect((await prisma.aiPendingAction.findUniqueOrThrow({ where: { id: actionId } })).status).toBe("rejected");
    expect(await prisma.aiPendingAction.count({ where: { userId: user.id, tool: "create_task", status: "pending" } })).toBe(0);
    expect(await prisma.task.count({ where: { userId: user.id } })).toBe(1);
    const task = await prisma.task.findFirstOrThrow({ where: { userId: user.id, title: "شیمی ۱۳" } });
    expect(task.startAt?.toISOString()).toBe(expectedStart);
    expect(task.dueAt?.toISOString()).toBe(expectedEnd);
  });

  it("reschedules the verified calendar block and linked task without creating a duplicate (v18.93)", async () => {
    const { token, user } = await signUp();
    await boostAiQuota();
    const tomorrow = addDays(localDate(new Date(), "Asia/Tehran"), 1);
    const oldStart = zonedTimeToUtc({ year: tomorrow.year, month: tomorrow.month, day: tomorrow.day, hour: 17, minute: 0 }, "Asia/Tehran").toISOString();
    const oldEnd = zonedTimeToUtc({ year: tomorrow.year, month: tomorrow.month, day: tomorrow.day, hour: 18, minute: 0 }, "Asia/Tehran").toISOString();
    const newStart = zonedTimeToUtc({ year: tomorrow.year, month: tomorrow.month, day: tomorrow.day, hour: 19, minute: 0 }, "Asia/Tehran").toISOString();
    const newEnd = zonedTimeToUtc({ year: tomorrow.year, month: tomorrow.month, day: tomorrow.day, hour: 21, minute: 0 }, "Asia/Tehran").toISOString();
    const steps: ConverseResult[] = [
      { text: "", toolCalls: [{ id: "create-timed", name: "create_task", input: { title: "شیمی ۱۳", startAt: oldStart, dueAt: oldEnd } }] },
      { text: "Prepared.", toolCalls: [] },
      { text: "چه روز و چه ساعتی؟", toolCalls: [] },
    ];
    const provider = new ScriptedProvider([
      U_PLANNING,
      U({ action: "update", referencesPreviousContext: true, missingSlots: ["date", "time_range"], clarification: "چه روز و چه ساعتی؟" }),
      U({ action: "update", domains: ["calendar"], referencesPreviousContext: true }),
      U({ route: "workspace_insight", domains: ["calendar"], action: "inspect", operation: "read", referencesPreviousContext: true }),
    ], steps);
    setAiProviderForTests(provider);

    const first = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      message: "برای فردا ساعت ۱۷ تا ۱۸ یک تسک با موضوع شیمی ۱۳ بساز",
    });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    const createActionId = first.body.data.pendingActions[0].id as string;
    const approvedCreate = await request(app).post(`${API}/ai/actions/${createActionId}/approve`).set(bearer(token));
    expect(approvedCreate.status, JSON.stringify(approvedCreate.body)).toBe(200);
    const task = await prisma.task.findFirstOrThrow({ where: { userId: user.id, title: "شیمی ۱۳" } });
    const block = await prisma.scheduleBlock.findFirstOrThrow({ where: { userId: user.id, taskId: task.id } });
    expect(block.startsAt.toISOString()).toBe(oldStart);
    expect(block.endsAt.toISOString()).toBe(oldEnd);

    const askTime = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      conversationId: first.body.data.conversationId,
      message: "زمانشو تغییر بده",
    });
    expect(askTime.status, JSON.stringify(askTime.body)).toBe(200);
    expect(askTime.body.data.reply).toContain("چه روز و چه ساعتی");

    steps.push({ text: "", toolCalls: [{ id: "cal-read", name: "get_my_work_calendar", input: { from: new Date(new Date(oldStart).getTime() - 24 * 60 * 60 * 1000).toISOString(), to: new Date(new Date(newEnd).getTime() + 24 * 60 * 60 * 1000).toISOString(), limit: 50 } }] });
    steps.push({ text: "", toolCalls: [{ id: "cal-move", name: "update_calendar_block", input: { blockId: block.id, startsAt: newStart, endsAt: newEnd } }] });
    steps.push({ text: "رویداد منتقل شد.", toolCalls: [] });
    const move = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      conversationId: first.body.data.conversationId,
      message: "۱۹ تا ۲۱",
    });
    expect(move.status, JSON.stringify(move.body)).toBe(200);
    expect(move.body.data.pendingActions).toHaveLength(1);
    expect(move.body.data.pendingActions[0]).toMatchObject({
      tool: "update_calendar_block",
      status: "executed",
      args: { blockId: block.id, startsAt: newStart, endsAt: newEnd },
    });
    expect(await prisma.scheduleBlock.count({ where: { userId: user.id, taskId: task.id } })).toBe(1);

    steps.push({ text: "تغییر ثبت شده است؛ تا وقتی تقویم را تازه نکنی زمان قبلی در نمای کش‌شده دیده می‌شود.", toolCalls: [] });
    const oldTimeReport = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      conversationId: first.body.data.conversationId,
      message: "تایم قبلی هنوز هست توی تقویم",
    });
    expect(oldTimeReport.status, JSON.stringify(oldTimeReport.body)).toBe(200);
    expect(oldTimeReport.body.data.reply).toContain("تا وقتی");
    expect(oldTimeReport.body.data.pendingActions).toHaveLength(0);

    const updatedBlock = await prisma.scheduleBlock.findUniqueOrThrow({ where: { id: block.id } });
    const updatedTask = await prisma.task.findUniqueOrThrow({ where: { id: task.id } });
    expect(updatedBlock.startsAt.toISOString()).toBe(newStart);
    expect(updatedBlock.endsAt.toISOString()).toBe(newEnd);
    expect(updatedTask.startAt?.toISOString()).toBe(newStart);
    expect(updatedTask.dueAt?.toISOString()).toBe(newEnd);
    expect(await prisma.scheduleBlock.count({ where: { userId: user.id, taskId: task.id } })).toBe(1);
  });

  it("deletes the verified task through lookup plus the delete tool (v18.93)", async () => {
    const { token, user } = await signUp();
    const steps: ConverseResult[] = [
      { text: "", toolCalls: [{ id: "create-book", name: "create_task", input: { title: "خرید کتاب" } }] },
      { text: "Prepared.", toolCalls: [] },
    ];
    const provider = new ScriptedProvider([U_PLANNING, U({ action: "delete", referencesPreviousContext: true })], steps);
    setAiProviderForTests(provider);
    const first = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({ message: "یک تسک با عنوان خرید کتاب بساز" });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    const createActionId = first.body.data.pendingActions[0].id as string;
    const approvedCreate = await request(app).post(`${API}/ai/actions/${createActionId}/approve`).set(bearer(token));
    expect(approvedCreate.status, JSON.stringify(approvedCreate.body)).toBe(200);
    const task = await prisma.task.findFirstOrThrow({ where: { userId: user.id, title: "خرید کتاب" } });

    steps.push({ text: "", toolCalls: [{ id: "find-book", name: "list_my_work_tasks", input: { q: "خرید کتاب", limit: 10 } }] });
    steps.push({ text: "", toolCalls: [{ id: "delete-book", name: "delete_task", input: { taskId: task.id } }] });
    steps.push({ text: "تسک حذف شد.", toolCalls: [] });
    const deletion = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      conversationId: first.body.data.conversationId,
      message: "حذفش کن",
    });
    expect(deletion.status, JSON.stringify(deletion.body)).toBe(200);
    expect(deletion.body.data.pendingActions).toMatchObject([{ tool: "delete_task", status: "executed", args: { taskId: task.id } }]);
    expect(await prisma.task.findUnique({ where: { id: task.id } })).toBeNull();
  });

  it("cancels a pending recurring routine without creating occurrences (v18.93)", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-13T13:04:00.000Z"), toFake: ["Date"] });
    const { token, user } = await signUp();
    const steps: ConverseResult[] = [
      { text: "", toolCalls: [{ id: "routine-create", name: "create_routine", input: { title: "مطالعه", frequency: "daily", startDate: "2026-12-13", endDate: "2026-12-19", timeOfDay: "22:00", durationMinutes: 60 } }] },
      { text: "Prepared.", toolCalls: [] },
    ];
    const provider = new ScriptedProvider([U_PLANNING, U({ action: "delete", referencesPreviousContext: true })], steps);
    setAiProviderForTests(provider);
    const first = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      message: "برای همه این هفته یک تسک بزار به عنوان مطالعه ساعت ۱۰ تا ۱۱ شب",
    });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body.data.pendingActions).toMatchObject([{ tool: "create_routine", status: "pending" }]);
    const actionId = first.body.data.pendingActions[0].id as string;

    steps.push({ text: "", toolCalls: [{ id: "routine-reject", name: "reject_pending_action", input: { actionId } }] });
    steps.push({ text: "لغو کردم؛ هیچ Routine یا نوبت تقویمی ساخته نشد.", toolCalls: [] });
    const cancelled = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      conversationId: first.body.data.conversationId,
      message: "بیا حذفش کن",
    });
    expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);
    expect(cancelled.body.data.reply).toContain("هیچ Routine یا نوبت تقویمی ساخته نشد");
    expect(cancelled.body.data.pendingActions).toMatchObject([{ id: actionId, tool: "create_routine", status: "rejected" }]);
    expect(await prisma.routine.count({ where: { userId: user.id } })).toBe(0);
    expect(await prisma.scheduleBlock.count({ where: { userId: user.id } })).toBe(0);
  });

  it("creates a recurring study routine for the remaining days of this week (v18.93)", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-13T13:04:00.000Z"), toFake: ["Date"] });
    const { token, user } = await signUp();
    await boostAiQuota();
    const steps: ConverseResult[] = [
      { text: "", toolCalls: [{ id: "study-create", name: "create_routine", input: { title: "مطالعه", frequency: "daily", startDate: "2026-12-13", endDate: "2026-12-19", timeOfDay: "22:00", durationMinutes: 60 } }] },
      { text: "Prepared.", toolCalls: [] },
      { text: "چه ساعتی؟", toolCalls: [] },
    ];
    const provider = new ScriptedProvider([
      U_PLANNING,
      U({ action: "update", referencesPreviousContext: true, missingSlots: ["date", "time_range"], clarification: "چه روز و چه ساعتی؟" }),
      U({ referencesPreviousContext: true }),
      U({ action: "update", referencesPreviousContext: true, missingSlots: ["date", "time_range"], clarification: "چه روز و چه ساعتی؟" }),
      U({ action: "update", referencesPreviousContext: true }),
      U({ action: "delete", referencesPreviousContext: true }),
    ], steps);
    setAiProviderForTests(provider);

    const response = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      message: "برای همه این هفته یک تسک بزار به عنوان مطالعه ساعت ۱۰ تا ۱۱ شب",
    });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(response.body.data.pendingActions).toHaveLength(1);
    expect(response.body.data.pendingActions[0]).toMatchObject({
      tool: "create_routine",
      status: "pending",
      args: {
        title: "مطالعه",
        frequency: "daily",
        timeOfDay: "22:00",
        durationMinutes: 60,
      },
    });
    expect(await prisma.routine.count({ where: { userId: user.id } })).toBe(0);
    expect(await prisma.scheduleBlock.count({ where: { userId: user.id } })).toBe(0);
    const createActionId = response.body.data.pendingActions[0].id as string;

    const askPendingTime = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      conversationId: response.body.data.conversationId,
      message: "زمانشو تغییر بده",
    });
    expect(askPendingTime.status, JSON.stringify(askPendingTime.body)).toBe(200);

    steps.push({ text: "", toolCalls: [{ id: "study-reject", name: "reject_pending_action", input: { actionId: createActionId } }] });
    steps.push({ text: "", toolCalls: [{ id: "study-recreate", name: "create_routine", input: { title: "مطالعه", frequency: "daily", startDate: "2026-12-13", endDate: "2026-12-19", timeOfDay: "21:00", durationMinutes: 60 } }] });
    steps.push({ text: "زمان روتین به‌روزرسانی شد.", toolCalls: [] });
    const revisePendingTime = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      conversationId: response.body.data.conversationId,
      message: "۲۱ تا ۲۲",
    });
    expect(revisePendingTime.status, JSON.stringify(revisePendingTime.body)).toBe(200);
    expect((await prisma.aiPendingAction.findUniqueOrThrow({ where: { id: createActionId } })).status).toBe("rejected");
    // The corrected create is an explicit directive, so it executed in-turn.
    const revisedAction = await prisma.aiPendingAction.findFirstOrThrow({
      where: { userId: user.id, tool: "create_routine", status: "executed" },
      orderBy: { createdAt: "desc" },
    });
    expect(revisedAction.args).toMatchObject({ timeOfDay: "21:00", durationMinutes: 60 });
    let routine = await prisma.routine.findFirstOrThrow({ where: { userId: user.id, title: "مطالعه" } });
    let occurrences = await prisma.routineOccurrence.findMany({ where: { userId: user.id, routineId: routine.id } });
    let blocks = await prisma.scheduleBlock.findMany({ where: { userId: user.id, routineOccurrenceId: { in: occurrences.map((item) => item.id) } } });
    expect(occurrences.length).toBeGreaterThan(0);
    expect(blocks.length).toBe(occurrences.length);
    expect(blocks.every((block) => block.title === "مطالعه" && block.endsAt.getTime() - block.startsAt.getTime() === 60 * 60_000 && toLocalIsoDateTime(block.startsAt, "Asia/Tehran").slice(11, 16) === "21:00")).toBe(true);

    steps.push({ text: "چه ساعتی؟", toolCalls: [] });
    const askExecutedTime = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      conversationId: response.body.data.conversationId,
      message: "زمانشو تغییر بده",
    });
    expect(askExecutedTime.status, JSON.stringify(askExecutedTime.body)).toBe(200);

    steps.push({ text: "", toolCalls: [{ id: "study-update", name: "update_routine", input: { routineId: routine.id, updates: { timeOfDay: "20:00", durationMinutes: 60 } } }] });
    steps.push({ text: "زمان روتین تغییر کرد.", toolCalls: [] });
    const updateRoutine = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      conversationId: response.body.data.conversationId,
      message: "۲۰ تا ۲۱",
    });
    expect(updateRoutine.status, JSON.stringify(updateRoutine.body)).toBe(200);
    expect(updateRoutine.body.data.pendingActions).toMatchObject([{ tool: "update_routine", status: "executed", args: { routineId: routine.id, updates: { timeOfDay: "20:00", durationMinutes: 60 } } }]);
    routine = await prisma.routine.findUniqueOrThrow({ where: { id: routine.id } });
    expect(routine.timeOfDay).toBe("20:00");
    occurrences = await prisma.routineOccurrence.findMany({ where: { userId: user.id, routineId: routine.id } });
    blocks = await prisma.scheduleBlock.findMany({ where: { userId: user.id, routineOccurrenceId: { in: occurrences.map((item) => item.id) } } });
    expect(blocks.length).toBe(occurrences.length);
    expect(blocks.every((block) => toLocalIsoDateTime(block.startsAt, "Asia/Tehran").slice(11, 16) === "20:00")).toBe(true);

    steps.push({ text: "", toolCalls: [{ id: "study-archive", name: "delete_routine", input: { routineId: routine.id } }] });
    steps.push({ text: "روتین بایگانی شد.", toolCalls: [] });
    const archive = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      conversationId: response.body.data.conversationId,
      message: "حذفش کن",
    });
    expect(archive.status, JSON.stringify(archive.body)).toBe(200);
    expect(archive.body.data.pendingActions).toMatchObject([{ tool: "delete_routine", status: "executed", args: { routineId: routine.id } }]);
    expect((await prisma.routine.findUniqueOrThrow({ where: { id: routine.id } })).isActive).toBe(false);
    expect(await prisma.routineOccurrence.count({ where: { userId: user.id, routineId: routine.id, status: "planned" } })).toBe(0);
  });

  it("creates a recurring lunch routine and skips today's already-passed occurrence", async () => {
    // 13:04Z is 16:34 in Tehran, so the requested 15:00–16:00 lunch slot
    // has passed today. Only the remaining days of the configured week should
    // be prepared and persisted; no past block should be sent to schedule policy.
    vi.useFakeTimers({ now: new Date("2026-12-13T13:04:00.000Z"), toFake: ["Date"] });
    const { token, user } = await signUp({ timezone: "Asia/Tehran" });
    const provider = new ScriptedProvider([U_PLANNING], [
      { text: "", toolCalls: [{ id: "lunch-create", name: "create_routine", input: { title: "ناهار", frequency: "daily", startDate: "2026-12-14", endDate: "2026-12-18", timeOfDay: "15:00", durationMinutes: 60 } }] },
      { text: "Prepared.", toolCalls: [] },
    ]);
    setAiProviderForTests(provider);    const response = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      message: "برای کل این هفته من از ساعت 3 تا 4 ظهر برنامه ناهار بزار",
    });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(response.body.data.pendingActions).toHaveLength(1);
    const action = response.body.data.pendingActions[0];
    expect(action).toMatchObject({
      tool: "create_routine",
      status: "pending",
      args: {
        title: "ناهار",
        frequency: "daily",
        startDate: "2026-12-14",
        endDate: "2026-12-18",
        timeOfDay: "15:00",
        durationMinutes: 60,
      },
    });
    expect(await prisma.routine.count({ where: { userId: user.id } })).toBe(0);
    expect(await prisma.scheduleBlock.count({ where: { userId: user.id } })).toBe(0);

    const approved = await request(app).post(`${API}/ai/actions/${action.id}/approve`).set(bearer(token));
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect(approved.body.data.status).toBe("executed");
    const routine = await prisma.routine.findFirstOrThrow({ where: { userId: user.id, title: "ناهار" } });
    const occurrences = await prisma.routineOccurrence.findMany({ where: { userId: user.id, routineId: routine.id } });
    const blocks = await prisma.scheduleBlock.findMany({ where: { userId: user.id, routineOccurrenceId: { in: occurrences.map((item) => item.id) } } });
    expect(occurrences).toHaveLength(5);
    expect(blocks).toHaveLength(5);
    expect(blocks.every((block) => block.startsAt.getTime() > Date.now())).toBe(true);
    expect(blocks.every((block) => toLocalIsoDateTime(block.startsAt, "Asia/Tehran").slice(11, 16) === "15:00")).toBe(true);
  });

  it("does not reuse an older pending task while collecting fields for a new task (v18.93)", async () => {
    const { token, user } = await signUp();
    await boostAiQuota();
    const tomorrow = addDays(localDate(new Date(), "Asia/Tehran"), 1);
    const startsAt = zonedTimeToUtc({ year: tomorrow.year, month: tomorrow.month, day: tomorrow.day, hour: 18, minute: 0 }, "Asia/Tehran").toISOString();
    const dueAt = zonedTimeToUtc({ year: tomorrow.year, month: tomorrow.month, day: tomorrow.day, hour: 19, minute: 0 }, "Asia/Tehran").toISOString();
    const provider = new ScriptedProvider([
      U_PLANNING,
      U({ referencesPreviousContext: true, missingSlots: ["time_range"], clarification: "این بازه صبح است یا بعدازظهر/شب؟" }),
      U({ referencesPreviousContext: true, missingSlots: ["title"], clarification: "عنوان تسک چی باشه؟" }),
      U({ referencesPreviousContext: true }),
    ], [
      { text: "", toolCalls: [{ id: "old-create", name: "create_task", input: { title: "فیزیک", startAt: startsAt, dueAt } }] },
      { text: "Prepared.", toolCalls: [] },
      { text: "این بازه صبح است یا بعدازظهر/شب؟", toolCalls: [] },
      { text: "عنوان تسک چی باشه؟", toolCalls: [] },
      { text: "", toolCalls: [{ id: "new-create", name: "create_task", input: { title: "خواب", startAt: startsAt, dueAt } }] },
      { text: "تسک ساخته شد.", toolCalls: [] },
    ]);
    setAiProviderForTests(provider);
    const first = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      message: "برای فردا ساعت ۱۸:۰۰ تا ۱۹:۰۰ یک تسک با موضوع فیزیک بساز",
    });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    const oldActionId = first.body.data.pendingActions[0].id as string;

    const newRequest = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      conversationId: first.body.data.conversationId,
      message: "برای فردا ساعت ۶ تا ۷ یک تسک بساز",
    });
    expect(newRequest.status, JSON.stringify(newRequest.body)).toBe(200);
    expect(newRequest.body.data.reply).toContain("صبح");
    expect(newRequest.body.data.pendingActions).toHaveLength(0);

    const dayPart = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      conversationId: first.body.data.conversationId,
      message: "عصر",
    });
    expect(dayPart.status, JSON.stringify(dayPart.body)).toBe(200);
    expect(dayPart.body.data.reply).toContain("عنوان تسک");
    expect(dayPart.body.data.pendingActions).toHaveLength(0);

    const title = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      conversationId: first.body.data.conversationId,
      message: "خواب",
    });
    expect(title.status, JSON.stringify(title.body)).toBe(200);
    expect(title.body.data.pendingActions).toHaveLength(1);
    expect(title.body.data.pendingActions[0]).toMatchObject({
      tool: "create_task",
      status: "executed",
      args: { title: "خواب", startAt: expect.any(String), dueAt: expect.any(String) },
    });
    expect(title.body.data.pendingActions[0].id).not.toBe(oldActionId);
    expect(await prisma.aiPendingAction.count({ where: { userId: user.id, status: "pending", tool: "create_task" } })).toBe(1);
  });

  it("creates a second task at the previous time when the user says same time but supplies a new title (v18.93)", async () => {
    const { token, user } = await signUp();
    const tomorrow = addDays(localDate(new Date(), "Asia/Tehran"), 1);
    const dayAfterTomorrow = addDays(localDate(new Date(), "Asia/Tehran"), 2);
    const firstStart = zonedTimeToUtc({ year: tomorrow.year, month: tomorrow.month, day: tomorrow.day, hour: 21, minute: 0 }, "Asia/Tehran").toISOString();
    const firstEnd = zonedTimeToUtc({ year: tomorrow.year, month: tomorrow.month, day: tomorrow.day, hour: 22, minute: 0 }, "Asia/Tehran").toISOString();
    const secondStart = zonedTimeToUtc({ year: dayAfterTomorrow.year, month: dayAfterTomorrow.month, day: dayAfterTomorrow.day, hour: 21, minute: 0 }, "Asia/Tehran").toISOString();
    const secondEnd = zonedTimeToUtc({ year: dayAfterTomorrow.year, month: dayAfterTomorrow.month, day: dayAfterTomorrow.day, hour: 22, minute: 0 }, "Asia/Tehran").toISOString();
    const provider = new ScriptedProvider([U_PLANNING, U({ referencesPreviousContext: true })], [
      { text: "", toolCalls: [{ id: "first-timed", name: "create_task", input: { title: "فیزیک", startAt: firstStart, dueAt: firstEnd } }] },
      { text: "Prepared.", toolCalls: [] },
      { text: "", toolCalls: [{ id: "second-timed", name: "create_task", input: { title: "خواب", startAt: secondStart, dueAt: secondEnd } }] },
      { text: "تسک دوم ساخته شد.", toolCalls: [] },
    ]);
    setAiProviderForTests(provider);

    const first = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      message: "بیا تو تقویم برای فردا ساعت 9 شب تا 10 یک تسک با موضوع فیزیک بزار",
    });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    const second = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      conversationId: first.body.data.conversationId,
      message: "همین طور برای پس فردا همین ساعت بزار خواب",
    });
    expect(second.status, JSON.stringify(second.body)).toBe(200);
    expect(second.body.data.pendingActions).toHaveLength(1);
    expect(second.body.data.pendingActions[0]).toMatchObject({
      tool: "create_task",
      status: "executed",
      args: {
        title: "خواب",
        startAt: secondStart,
        dueAt: secondEnd,
        calendarBlock: { startsAt: secondStart, endsAt: secondEnd },
      },
    });
    expect(await prisma.aiPendingAction.count({ where: { userId: user.id, tool: "create_task", status: "pending" } })).toBe(1);
    expect(first.body.data.pendingActions[0].args.startAt).toBe(firstStart);
  });

  it("prepares standalone calendar blocks with an exact user-selected time (v18.93)", async () => {
    const { token, user } = await signUp();
    const tomorrow = addDays(localDate(new Date(), "Asia/Tehran"), 1);
    const startsAt = zonedTimeToUtc({ year: tomorrow.year, month: tomorrow.month, day: tomorrow.day, hour: 21, minute: 0 }, "Asia/Tehran").toISOString();
    const endsAt = zonedTimeToUtc({ year: tomorrow.year, month: tomorrow.month, day: tomorrow.day, hour: 22, minute: 0 }, "Asia/Tehran").toISOString();
    const provider = new ScriptedProvider([U_PLANNING], [
      { text: "", toolCalls: [{ id: "standalone", name: "commit_schedule", input: { workspaceTarget: "personal", blocks: [{ title: "study", startsAt, endsAt }] } }] },
      { text: "زمان مطالعه آماده شد.", toolCalls: [] },
    ]);
    setAiProviderForTests(provider);

    const response = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      message: "Put study on my calendar tomorrow from 9 PM to 10 PM",
    });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(response.body.data.pendingActions[0]).toMatchObject({
      tool: "commit_schedule",
      status: "pending",
      args: { workspaceTarget: "personal", blocks: [{ title: "study", startsAt, endsAt }] },
    });

    const approved = await request(app).post(`${API}/ai/actions/${response.body.data.pendingActions[0].id}/approve`).set(bearer(token));
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect(approved.body.data.status).toBe("executed");
    const block = await prisma.scheduleBlock.findFirstOrThrow({ where: { userId: user.id, title: "study" } });
    expect(block.startsAt.toISOString()).toBe(startsAt);
    expect(block.endsAt.toISOString()).toBe(endsAt);
  });

  it("moves a referenced calendar block through deterministic lookup and natural-language approval", async () => {
    const { token, user } = await signUp();
    const workspace = await prisma.workspace.findFirstOrThrow({ where: { ownerId: user.id, type: "personal" } });
    const tomorrow = addDays(localDate(new Date(), "Asia/Tehran"), 1);
    const dayAfterTomorrow = addDays(localDate(new Date(), "Asia/Tehran"), 2);
    const oldStart = zonedTimeToUtc({ year: tomorrow.year, month: tomorrow.month, day: tomorrow.day, hour: 21, minute: 0 }, "Asia/Tehran");
    const oldEnd = zonedTimeToUtc({ year: tomorrow.year, month: tomorrow.month, day: tomorrow.day, hour: 22, minute: 0 }, "Asia/Tehran");
    const newStart = zonedTimeToUtc({ year: dayAfterTomorrow.year, month: dayAfterTomorrow.month, day: dayAfterTomorrow.day, hour: 21, minute: 0 }, "Asia/Tehran");
    const newEnd = zonedTimeToUtc({ year: dayAfterTomorrow.year, month: dayAfterTomorrow.month, day: dayAfterTomorrow.day, hour: 22, minute: 0 }, "Asia/Tehran");
    const block = await prisma.scheduleBlock.create({
      data: { workspaceId: workspace.id, userId: user.id, title: "خواب", startsAt: oldStart, endsAt: oldEnd },
    });
    const conversation = await prisma.aiConversation.create({ data: { userId: user.id, workspaceId: workspace.id, title: "Move sleep block" } });
    await prisma.aiConversationMessage.createMany({ data: [
      { conversationId: conversation.id, role: "user", content: "برای فردا ساعت ۹ شب تا ۱۰ یک تسک با موضوع خواب بزار" },
      { conversationId: conversation.id, role: "assistant", content: "رویداد خواب را پیدا کردم؛ منظورت همین رویداد است؟" },
    ] });
    const targetDate = `${dayAfterTomorrow.year}-${String(dayAfterTomorrow.month).padStart(2, "0")}-${String(dayAfterTomorrow.day).padStart(2, "0")}`;
    const steps: ConverseResult[] = [
      { text: "", toolCalls: [{ id: "move-read", name: "get_my_work_calendar", input: { from: new Date(oldStart.getTime() - 24 * 60 * 60 * 1000).toISOString(), to: new Date(newEnd.getTime() + 24 * 60 * 60 * 1000).toISOString(), limit: 40 } }] },
      { text: "", toolCalls: [{ id: "move-block", name: "update_calendar_block", input: { blockId: block.id, targetDate } }] },
      { text: "انتقال رویداد خواب برای تأیید آماده شد.", toolCalls: [] },
    ];
    const provider = new ScriptedProvider([
      U_PLANNING,
      U({ action: "update", domains: ["calendar"], referencesPreviousContext: true }),
    ], steps);
    setAiProviderForTests(provider);

    const move = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      conversationId: conversation.id,
      message: "از تقویم حذفش کن بزارش برای پس فردا",
    });
    expect(move.status, JSON.stringify(move.body)).toBe(200);
    expect(move.body.data.pendingActions).toHaveLength(1);
    expect(move.body.data.pendingActions[0]).toMatchObject({
      tool: "update_calendar_block",
      status: "pending",
      args: { blockId: block.id, targetDate },
    });
    expect((await prisma.scheduleBlock.findUniqueOrThrow({ where: { id: block.id } })).startsAt.toISOString()).toBe(oldStart.toISOString());

    steps.push({ text: "", toolCalls: [{ id: "move-approve", name: "approve_pending_action", input: { actionId: move.body.data.pendingActions[0].id } }] });
    steps.push({ text: "رویداد خواب به‌روزرسانی شد.", toolCalls: [] });
    const confirmed = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({ conversationId: conversation.id, message: "تأیید کن" });
    expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200);
    expect(confirmed.body.data.reply).toContain("به‌روزرسانی شد");
    expect(confirmed.body.data.pendingActions[0]).toMatchObject({ id: move.body.data.pendingActions[0].id, status: "executed" });
    const updated = await prisma.scheduleBlock.findUniqueOrThrow({ where: { id: block.id } });
    expect(updated.startsAt.toISOString()).toBe(newStart.toISOString());
    expect(updated.endsAt.toISOString()).toBe(newEnd.toISOString());
  });

  it("keeps a legacy 6–7 noon task pending until the saved 12–13 range is explicitly confirmed (v18.93)", async () => {
    const { token, user } = await signUp();
    const workspace = await prisma.workspace.findFirstOrThrow({ where: { ownerId: user.id, type: "personal" } });
    const date = futureDate(2);
    const startsAt = new Date(`${date}T08:30:00.000Z`);
    const endsAt = new Date(`${date}T09:30:00.000Z`);
    const conversation = await prisma.aiConversation.create({ data: { userId: user.id, workspaceId: workspace.id, title: "Study chemistry" } });
    const action = await prisma.aiPendingAction.create({
      data: {
        userId: user.id,
        workspaceId: workspace.id,
        tool: "create_task",
        args: { title: "مطالعه درس شیمی ۱", startAt: startsAt.toISOString(), dueAt: endsAt.toISOString() },
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      },
    });
    const base = Date.now() - 10_000;
    await prisma.aiConversationMessage.createMany({ data: [
      { conversationId: conversation.id, role: "user", content: "برای فردا ساعت ۶ تا ۷ تسک بساز برای مطالعه درس شیمی ۱", createdAt: new Date(base) },
      { conversationId: conversation.id, role: "assistant", content: "این بازه صبح است یا بعدازظهر/شب؟", createdAt: new Date(base + 1_000) },
      { conversationId: conversation.id, role: "user", content: "ظهر", createdAt: new Date(base + 2_000) },
      { conversationId: conversation.id, role: "assistant", content: "تغییر موردنظر آماده شده و منتظر تأیید است.", metadata: { toolsUsed: ["create_task"], pendingActionIds: [action.id] }, createdAt: new Date(base + 3_000) },
    ] });
    const steps: ConverseResult[] = [
      { text: "", toolCalls: [{ id: "legacy-list", name: "list_pending_actions", input: {} }] },
      { text: "برای «مطالعه درس شیمی ۱» همین بازه را به تقویم هم اضافه کنم؟", toolCalls: [] },
    ];
    const provider = new ScriptedProvider([
      U({ referencesPreviousContext: true, missingSlots: ["time_range"], clarification: "همین بازه را به تقویم هم اضافه کنم؟" }),
      U({ action: "update", referencesPreviousContext: true }),
    ], steps);
    setAiProviderForTests(provider);

    const calendarRequest = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      conversationId: conversation.id,
      message: "توی تقویم هم بزارش",
    });
    expect(calendarRequest.status, JSON.stringify(calendarRequest.body)).toBe(200);
    expect(calendarRequest.body.data.reply).toContain("همین بازه را به تقویم هم اضافه کنم؟");
    expect(calendarRequest.body.data.pendingActions).toHaveLength(0);
    expect(((await prisma.aiPendingAction.findUniqueOrThrow({ where: { id: action.id } })).args as Record<string, unknown>).calendarBlock).toBeUndefined();
    expect(await prisma.task.count()).toBe(0);
    expect(await prisma.scheduleBlock.count()).toBe(0);

    steps.push({ text: "", toolCalls: [{ id: "legacy-list-2", name: "list_pending_actions", input: {} }] });
    steps.push({ text: "", toolCalls: [{ id: "legacy-reject", name: "reject_pending_action", input: { actionId: action.id } }] });
    steps.push({ text: "", toolCalls: [{ id: "legacy-recreate", name: "create_task", input: { title: "مطالعه درس شیمی ۱", startAt: startsAt.toISOString(), dueAt: endsAt.toISOString(), calendarBlock: { startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() } } }] });
    steps.push({ text: "تسک و بلوک تقویم ثبت شد.", toolCalls: [] });
    const confirmed = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({ conversationId: conversation.id, message: "اره" });
    expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200);
    expect(confirmed.body.data.pendingActions).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: action.id, status: "rejected" }),
      expect.objectContaining({
        tool: "create_task",
        status: "executed",
        args: expect.objectContaining({ calendarBlock: expect.objectContaining({ startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() }) }),
      }),
    ]));
    const task = await prisma.task.findFirstOrThrow({ where: { title: "مطالعه درس شیمی ۱" } });
    const block = await prisma.scheduleBlock.findFirstOrThrow({ where: { userId: user.id, taskId: task.id } });
    expect(block.startsAt.toISOString()).toBe(startsAt.toISOString());
    expect(block.endsAt.toISOString()).toBe(endsAt.toISOString());
  });

  it("repairs a previously created timed task when the user reports that its calendar block is missing", async () => {
    const { token, user } = await signUp();
    const workspace = await prisma.workspace.findFirstOrThrow({ where: { ownerId: user.id, type: "personal" } });
    const date = futureDate(2);
    const startsAt = new Date(`${date}T11:30:00.000Z`);
    const endsAt = new Date(`${date}T12:30:00.000Z`);
    const createdTask = await request(app).post(`${API}/tasks`).set(bearer(token)).send({
      title: "مطالعه درس شیمی ۱",
      startAt: startsAt.toISOString(),
      dueAt: endsAt.toISOString(),
    });
    expect(createdTask.status, JSON.stringify(createdTask.body)).toBe(201);
    const taskId = createdTask.body.data.id as string;
    expect(await prisma.scheduleBlock.count({ where: { userId: user.id, taskId } })).toBe(0);

    const conversation = await prisma.aiConversation.create({
      data: { userId: user.id, workspaceId: workspace.id, title: "Study chemistry" },
    });
    const action = await prisma.aiPendingAction.create({
      data: {
        userId: user.id,
        workspaceId: workspace.id,
        tool: "create_task",
        args: { title: "مطالعه درس شیمی ۱", startAt: startsAt.toISOString(), dueAt: endsAt.toISOString() },
        status: "executed",
        result: { taskId, task: { id: taskId, title: "مطالعه درس شیمی ۱" } },
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        resolvedAt: new Date(),
      },
    });
    const messageBase = Date.now() - 10_000;
    await prisma.aiConversationMessage.createMany({ data: [
      { conversationId: conversation.id, role: "user", content: `برای تاریخ ${date} از ساعت ۱۵:۰۰ تا ۱۶:۰۰ تسک بساز برای مطالعه درس شیمی ۱`, createdAt: new Date(messageBase) },
      { conversationId: conversation.id, role: "assistant", content: "تسک با موفقیت ایجاد شد.", metadata: { toolsUsed: ["create_task"], pendingActionIds: [action.id] }, createdAt: new Date(messageBase + 1_000) },
    ] });

    await boostAiQuota();
    const steps: ConverseResult[] = [
      { text: "", toolCalls: [{ id: "repair-list", name: "list_my_work_tasks", input: { q: "مطالعه درس شیمی ۱", limit: 10 } }] },
      { text: "", toolCalls: [{ id: "repair-block", name: "commit_schedule", input: { workspaceTarget: "personal", blocks: [{ title: "مطالعه درس شیمی ۱", startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(), taskId }] } }] },
      { text: "بلوک تقویم آماده شد؛ تسک جدید یا تکراری ساخته نمی‌شود.", toolCalls: [] },
      { text: "تأیید قبلی ثبت شده است؛ بلوک تقویم از قبل ثبت شده است.", toolCalls: [] },
      { text: "این تسک از قبل در تقویم NEXORA ثبت شده است؛ بلوک تکراری ساخته نشد.", toolCalls: [] },
    ];
    const provider = new ScriptedProvider([U_PLANNING, U({ route: "workspace_insight", domains: ["task", "calendar"], action: "inspect", operation: "read", referencesPreviousContext: true }), U({ route: "workspace_insight", domains: ["task", "calendar"], action: "inspect", operation: "read", referencesPreviousContext: true })], steps);
    setAiProviderForTests(provider);
    const repair = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      conversationId: conversation.id,
      message: "توی تقویم نییست",
    });
    expect(repair.status, JSON.stringify(repair.body)).toBe(200);
    expect(repair.body.data.pendingActions).toHaveLength(1);
    expect(repair.body.data.pendingActions[0]).toMatchObject({ tool: "commit_schedule", status: "pending" });
    // A pending write replaces the reply with the standard approval notice; the no-duplicate guarantee is verified in the DB below.
    expect(repair.body.data.reply).toContain("منتظر تأیید");
    expect(await prisma.task.count({ where: { userId: user.id, title: "مطالعه درس شیمی ۱" } })).toBe(1);
    expect(await prisma.scheduleBlock.count({ where: { userId: user.id, taskId } })).toBe(0);

    const approved = await request(app).post(`${API}/ai/actions/${repair.body.data.pendingActions[0].id}/approve`).set(bearer(token));
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect(approved.body.data.status).toBe("executed");
    const block = await prisma.scheduleBlock.findFirstOrThrow({ where: { userId: user.id, taskId } });
    expect(block.title).toBe("مطالعه درس شیمی ۱");
    expect(block.startsAt.toISOString()).toBe(startsAt.toISOString());
    expect(block.endsAt.toISOString()).toBe(endsAt.toISOString());
    expect(await prisma.task.count({ where: { userId: user.id, title: "مطالعه درس شیمی ۱" } })).toBe(1);

    const visibleCalendar = await request(app)
      .get(`${API}/schedule/blocks?from=${encodeURIComponent(new Date(startsAt.getTime() - 60_000).toISOString())}&to=${encodeURIComponent(new Date(endsAt.getTime() + 60_000).toISOString())}`)
      .set(bearer(token));
    expect(visibleCalendar.status, JSON.stringify(visibleCalendar.body)).toBe(200);
    expect(visibleCalendar.body.data).toEqual(expect.arrayContaining([expect.objectContaining({ id: block.id, title: "مطالعه درس شیمی ۱" })]));

    const alreadyApproved = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      conversationId: conversation.id,
      message: "تأیید کردم که",
    });
    expect(alreadyApproved.status, JSON.stringify(alreadyApproved.body)).toBe(200);
    expect(alreadyApproved.body.data.reply).toContain("تأیید قبلی ثبت شده");
    expect(alreadyApproved.body.data.pendingActions).toHaveLength(0);

    // Repeating the complaint must verify the existing block, not create a duplicate.
    const repeated = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      conversationId: conversation.id,
      message: "توی تقویم نییست",
    });
    expect(repeated.status, JSON.stringify(repeated.body)).toBe(200);
    expect(repeated.body.data.pendingActions).toHaveLength(0);
    expect(repeated.body.data.reply).toContain("از قبل در تقویم NEXORA ثبت شده");
    expect(await prisma.scheduleBlock.count({ where: { userId: user.id, taskId } })).toBe(1);
  });

  it("rolls back task creation when the linked calendar block conflicts", async () => {
    const { token, user } = await signUp();
    const workspace = await prisma.workspace.findFirstOrThrow({ where: { ownerId: user.id, type: "personal" } });
    const date = futureDate(2);
    const startsAt = new Date(`${date}T11:30:00.000Z`);
    const endsAt = new Date(`${date}T12:30:00.000Z`);
    await prisma.scheduleBlock.create({
      data: { workspaceId: workspace.id, userId: user.id, title: "Existing commitment", startsAt, endsAt },
    });
    setAiProviderForTests(new ScriptedProvider([], [
      { text: "", toolCalls: [{ id: "conflicting-task", name: "create_task", input: {
        title: "Conflict study", startAt: startsAt.toISOString(), dueAt: endsAt.toISOString(),
        calendarBlock: { startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() },
      } }] },
      { text: "The task and calendar block are ready for approval.", toolCalls: [] },
    ]));

    const prepared = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      message: `Create a task called Conflict study and put it on my calendar for ${date} from 15:00 to 16:00`,
    });
    expect(prepared.status, JSON.stringify(prepared.body)).toBe(200);
    const actionId = prepared.body.data.pendingActions[0].id as string;
    const approved = await request(app).post(`${API}/ai/actions/${actionId}/approve`).set(bearer(token));
    expect(approved.status).toBe(409);
    expect(await prisma.task.count({ where: { title: "Conflict study" } })).toBe(0);
    expect(await prisma.scheduleBlock.count({ where: { userId: user.id } })).toBe(1);
  });

  it("places a Persian exact-time task in the calendar after AM/PM clarification without requiring the word calendar (v18.93)", async () => {
    const { token, user } = await signUp();
    const tomorrow = addDays(localDate(new Date(), "Asia/Tehran"), 1);
    const startsAt = zonedTimeToUtc({ year: tomorrow.year, month: tomorrow.month, day: tomorrow.day, hour: 18, minute: 0 }, "Asia/Tehran").toISOString();
    const endsAt = zonedTimeToUtc({ year: tomorrow.year, month: tomorrow.month, day: tomorrow.day, hour: 20, minute: 0 }, "Asia/Tehran").toISOString();
    const provider = new ScriptedProvider([U({ missingSlots: ["time_range"], clarification: "این بازه صبح است یا بعدازظهر/شب؟" }), U_PLANNING], [
      { text: "این بازه صبح است یا بعدازظهر/شب؟", toolCalls: [] },
      { text: "", toolCalls: [{ id: "ampm-create", name: "create_task", input: { title: "فیزیک ۲", startAt: startsAt, dueAt: endsAt } }] },
      { text: "تسک و بلوک تقویم آن آمادهٔ تأیید است.", toolCalls: [] },
    ]);
    setAiProviderForTests(provider);

    const first = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      message: "برای فردا یک تسک بساز ساعت ۶ تا ۸ به عنوان فیزیک ۲",
    });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body.data.reply).toContain("صبح");
    expect(first.body.data.pendingActions).toHaveLength(0);
    expect(await prisma.task.count({ where: { userId: user.id } })).toBe(0);

    const clarified = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      conversationId: first.body.data.conversationId,
      message: "بعد از ظهر",
    });
    expect(clarified.status, JSON.stringify(clarified.body)).toBe(200);
    expect(clarified.body.data.pendingActions).toHaveLength(1);
    expect(clarified.body.data.pendingActions[0]).toMatchObject({
      tool: "create_task",
      status: "pending",
      args: {
        title: "فیزیک ۲",
        startAt: startsAt,
        dueAt: endsAt,
        calendarBlock: { startsAt, endsAt },
      },
    });
    expect(clarified.body.data.reply).toContain("منتظر تأیید");
    expect(await prisma.scheduleBlock.count({ where: { userId: user.id } })).toBe(0);

    const approved = await request(app).post(`${API}/ai/actions/${clarified.body.data.pendingActions[0].id}/approve`).set(bearer(token));
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect(approved.body.data.status).toBe("executed");
    const task = await prisma.task.findFirstOrThrow({ where: { userId: user.id, title: "فیزیک ۲" } });
    const block = await prisma.scheduleBlock.findFirstOrThrow({ where: { userId: user.id, taskId: task.id } });
    expect(block.startsAt.toISOString()).toBe(startsAt);
    expect(block.endsAt.toISOString()).toBe(endsAt);
    const calendar = await request(app)
      .get(`${API}/schedule/blocks?from=${encodeURIComponent(new Date(new Date(startsAt).getTime() - 60_000).toISOString())}&to=${encodeURIComponent(new Date(new Date(endsAt).getTime() + 60_000).toISOString())}`)
      .set(bearer(token));
    expect(calendar.status, JSON.stringify(calendar.body)).toBe(200);
    expect(calendar.body.data).toEqual(expect.arrayContaining([expect.objectContaining({ id: block.id, title: "فیزیک ۲" })]));
  });

  it("asks for an exact 24-hour time when a user says 6–7 noon (v18.93)", async () => {
    const { token } = await signUp();
    const provider = new ScriptedProvider([
      U({ missingSlots: ["time_range"], clarification: "این بازه صبح است یا بعدازظهر/شب؟" }),
      U({ referencesPreviousContext: true, missingSlots: ["time_range"], clarification: "ظهر مبهم است؛ ساعت دقیق را با عدد بگو." }),
    ], [
      { text: "این بازه صبح است یا بعدازظهر/شب؟", toolCalls: [] },
      { text: "«ظهر» مبهم است: منظورت ۱۲:۰۰ تا ۱۳:۰۰ است یا ۱۸:۰۰ تا ۱۹:۰۰؟ ساعت دقیق را با عدد بگو.", toolCalls: [] },
    ]);
    setAiProviderForTests(provider);
    const first = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      message: "برای فردا ساعت ۶ تا ۷ تسک بساز برای مطالعه شیمی",
    });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body.data.reply).toContain("صبح");
    const conversationId = first.body.data.conversationId as string;

    const second = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({ conversationId, message: "ظهر" });
    expect(second.status, JSON.stringify(second.body)).toBe(200);
    expect(second.body.data.reply).toContain("۱۸:۰۰ تا ۱۹:۰۰");
    expect(second.body.data.reply).toContain("۱۲:۰۰ تا ۱۳:۰۰");
    expect(await prisma.task.count()).toBe(0);
    expect(await prisma.aiPendingAction.count()).toBe(0);
  });

  it("asks AM/PM before creating a task with an ambiguous 12-hour range (v18.93)", async () => {
    const { token } = await signUp();
    const provider = new ScriptedProvider([
      U({ missingSlots: ["time_range"], clarification: "این بازه صبح است یا بعدازظهر/شب؟" }),
    ], [{ text: "این بازه صبح است یا بعدازظهر/شب؟", toolCalls: [] }]);
    setAiProviderForTests(provider);

    const response = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      message: "برام برای امروز ساعت ۹ تا ۱۰ تسک بزار برای مطالعه",
    });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(response.body.data.reply).toContain("صبح");
    expect(response.body.data.toolsUsed).not.toContain("create_task");
    expect(response.body.data.toolsUsed).not.toContain("commit_schedule");
    expect(response.body.data.pendingActions).toEqual([]);
    expect(await prisma.task.count()).toBe(0);
  });

  it("preserves a quoted task title while collecting AM/PM and creates one linked calendar block (v18.93)", async () => {
    const { token, user } = await signUp();
    await boostAiQuota();
    const tomorrow = addDays(localDate(new Date(), "Asia/Tehran"), 1);
    const startsAt = zonedTimeToUtc({ year: tomorrow.year, month: tomorrow.month, day: tomorrow.day, hour: 18, minute: 0 }, "Asia/Tehran").toISOString();
    const endsAt = zonedTimeToUtc({ year: tomorrow.year, month: tomorrow.month, day: tomorrow.day, hour: 20, minute: 0 }, "Asia/Tehran").toISOString();
    const steps: ConverseResult[] = [
      { text: "این بازه صبح است یا بعدازظهر/شب؟", toolCalls: [] },
      { text: "", toolCalls: [{ id: "quoted-create", name: "create_task", input: { title: "فیزیک 4 - تست تقویم", startAt: startsAt, dueAt: endsAt } }] },
      { text: "تسک آمادهٔ تأیید است.", toolCalls: [] },
    ];
    const correctionUnderstanding = U({
      turnKind: "correction",
      action: "update",
      referencesPreviousContext: true,
      slots: { ...nullSlots, taskTitle: { value: "فیزیک ۲", evidence: "فیزیک ۲" } },
    });
    const provider = new ScriptedProvider([
      U({ missingSlots: ["time_range"], clarification: "این بازه صبح است یا بعدازظهر/شب؟" }),
      U_PLANNING,
      correctionUnderstanding,
    ], steps);
    setAiProviderForTests(provider);

    const original = "برای فردا یک تسک به اسم «فیزیک 4 - تست تقویم» بساز، از ساعت ۶ تا ۸";
    const first = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({ message: original });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body.data.reply).toContain("صبح");
    expect(first.body.data.pendingActions).toEqual([]);
    const conversationId = first.body.data.conversationId as string;

    const second = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      conversationId,
      message: "بعدازظهر",
    });
    expect(second.status, JSON.stringify(second.body)).toBe(200);
    expect(second.body.data.reply).toContain("منتظر تأیید");
    expect(second.body.data.pendingActions).toHaveLength(1);
    expect(second.body.data.pendingActions[0]).toMatchObject({
      tool: "create_task",
      status: "pending",
      args: {
        title: "فیزیک 4 - تست تقویم",
        calendarBlock: { startsAt, endsAt },
      },
    });
    const actionId = second.body.data.pendingActions[0].id as string;
    const originalPendingArgs = second.body.data.pendingActions[0].args;
    expect(await prisma.task.count({ where: { userId: user.id } })).toBe(0);
    expect(await prisma.scheduleBlock.count({ where: { userId: user.id } })).toBe(0);

    // The agent itself lists the pending action, rejects the mistitled one and
    // prepares a corrected replacement for the same time range.
    steps.push({ text: "", toolCalls: [{ id: "quoted-list", name: "list_pending_actions", input: {} }] });
    steps.push({ text: "", toolCalls: [{ id: "quoted-reject", name: "reject_pending_action", input: { actionId } }] });
    steps.push({ text: "", toolCalls: [{ id: "quoted-recreate", name: "create_task", input: { title: "فیزیک ۲", startAt: startsAt, dueAt: endsAt } }] });
    steps.push({ text: "عنوان اصلاح شد و تسک آمادهٔ تأیید است.", toolCalls: [] });
    const correction = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      conversationId,
      message: "نه، فیزیک ۲",
    });
    expect(correction.status, JSON.stringify(correction.body)).toBe(200);
    expect(correction.body.data.pendingActions).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: actionId, status: "rejected" }),
      // The correction is an explicit directive, so the replacement executed
      // in-turn instead of waiting for a second approval.
      expect.objectContaining({
        tool: "create_task",
        status: "executed",
        args: expect.objectContaining({
          title: "فیزیک ۲",
          calendarBlock: expect.objectContaining({ startsAt: originalPendingArgs.calendarBlock.startsAt, endsAt: originalPendingArgs.calendarBlock.endsAt }),
        }),
      }),
    ]));
    expect(await prisma.task.count({ where: { userId: user.id } })).toBe(1);
    expect(await prisma.scheduleBlock.count({ where: { userId: user.id } })).toBe(1);

    const task = await prisma.task.findFirstOrThrow({
      where: { userId: user.id, title: "فیزیک ۲" },
      select: { id: true, startAt: true, dueAt: true },
    });
    const block = await prisma.scheduleBlock.findFirstOrThrow({
      where: { userId: user.id, taskId: task.id },
      select: { id: true, startsAt: true, endsAt: true },
    });
    expect(task.startAt?.toISOString()).toBe(block.startsAt.toISOString());
    expect(task.dueAt?.toISOString()).toBe(block.endsAt.toISOString());
    expect(block.endsAt.getTime() - block.startsAt.getTime()).toBe(2 * 60 * 60 * 1000);
    const userTimeZone = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { timezone: true },
    }).then((record) => record.timezone);
    const localHour = (date: Date) => Number(new Intl.DateTimeFormat("en-GB", {
      timeZone: userTimeZone,
      hour: "2-digit",
      hourCycle: "h23",
    }).format(date));
    expect(localHour(block.startsAt)).toBe(18);
    expect(localHour(block.endsAt)).toBe(20);
    expect(await prisma.task.count({ where: { userId: user.id, title: "فیزیک ۲" } })).toBe(1);
    expect(await prisma.scheduleBlock.count({ where: { userId: user.id, taskId: task.id } })).toBe(1);

    const calendar = await request(app)
      .get(`${API}/schedule/calendar?from=${new Date(block.startsAt.getTime() - 60_000).toISOString()}&to=${new Date(block.endsAt.getTime() + 60_000).toISOString()}`)
      .set(bearer(token));
    expect(calendar.status, JSON.stringify(calendar.body)).toBe(200);
    expect(calendar.body.data.items).toEqual(expect.arrayContaining([
      expect.objectContaining({
        kind: "schedule_block",
        id: block.id,
        title: "فیزیک ۲",
        task: expect.objectContaining({ id: task.id, title: "فیزیک ۲" }),
      }),
    ]));
    // The full catalog is always offered; the model chooses the tools itself.
    for (const providerRequest of provider.requests) {
      expect(providerRequest.tools.map((tool) => tool.name)).toContain("create_task");
    }
  });

  it("resumes an ambiguous personal calendar request after the user clarifies the day-part (v18.93)", async () => {
    const { token, user } = await signUp();
    await boostAiQuota();
    const date = futureDate(2);
    const from = new Date(`${date}T00:00:00.000Z`).toISOString();
    const to = new Date(new Date(from).getTime() + 24 * 60 * 60 * 1000).toISOString();
    const startsAt = new Date(`${date}T11:30:00.000Z`).toISOString();
    const endsAt = new Date(`${date}T12:30:00.000Z`).toISOString();
    const steps: ConverseResult[] = [
      { text: "این بازه صبح است یا بعدازظهر/شب؟", toolCalls: [] },
      { text: "", toolCalls: [{ id: "clarified-calendar-read", name: "get_my_work_calendar", input: { from, to, limit: 40 } }] },
      { text: "", toolCalls: [{ id: "clarified-calendar-write", name: "commit_schedule", input: { workspaceTarget: "personal", blocks: [{ title: "مطالعه", startsAt, endsAt }] } }] },
      { text: "زمان مطالعه برای تأیید آماده شد.", toolCalls: [] },
    ];
    const provider = new ScriptedProvider([
      U({ domains: ["calendar"], missingSlots: ["time_range"], clarification: "این بازه صبح است یا بعدازظهر/شب؟" }),
      U_PLANNING,
    ], steps);
    setAiProviderForTests(provider);

    const first = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({ message: `برای تاریخ ${date} از ساعت ۳ تا ۴ زمان مطالعه بگذار` });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body.data.reply).toContain("صبح");
    const conversationId = first.body.data.conversationId as string;

    const second = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({ conversationId, message: "بعدازظهر" });
    expect(second.status, JSON.stringify(second.body)).toBe(200);
    expect(second.body.data.toolsUsed).toContain("commit_schedule");
    expect(second.body.data.pendingActions).toHaveLength(1);
    expect(second.body.data.pendingActions[0].args).toMatchObject({
      workspaceTarget: "personal",
      blocks: [{ title: "مطالعه", startsAt, endsAt }],
    });
    expect(await prisma.scheduleBlock.count()).toBe(0);

    const actionId = second.body.data.pendingActions[0].id as string;
    const approved = await request(app).post(`${API}/ai/actions/${actionId}/approve`).set(bearer(token));
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect(approved.body.data.status).toBe("executed");
    const personalWorkspace = await prisma.workspace.findFirstOrThrow({ where: { type: "personal", ownerId: user.id }, select: { id: true } });
    const block = await prisma.scheduleBlock.findFirst({ where: { title: "مطالعه" } });
    expect(block?.workspaceId).toBe(personalWorkspace.id);
    expect(block?.startsAt.toISOString()).toBe(startsAt);
    expect(block?.endsAt.toISOString()).toBe(endsAt);
  });

  it("executes a Persian exact-time calendar request through calendar read, approval and persistence", async () => {
    const { token, user } = await signUp();
    const teamWorkspace = await request(app).post(`${API}/workspaces`).set(bearer(token)).send({ name: "Calendar test team", timezone: "Asia/Tehran" });
    expect(teamWorkspace.status, JSON.stringify(teamWorkspace.body)).toBe(201);
    const selectedTeamWorkspaceId = teamWorkspace.body.data.id as string;
    const date = Array.from({ length: 7 }, (_, index) => futureDate(index + 1)).find((candidate) => {
      const weekday = new Date(`${candidate}T12:00:00.000Z`).getUTCDay();
      return weekday >= 1 && weekday <= 5;
    })!;
    const from = new Date(`${date}T00:00:00.000Z`).toISOString();
    const to = new Date(new Date(from).getTime() + 24 * 60 * 60 * 1000).toISOString();
    // signUp uses Asia/Tehran (UTC+03:30): 15:00-16:00 local is 11:30-12:30 UTC.
    const startsAt = new Date(`${date}T11:30:00.000Z`).toISOString();
    const endsAt = new Date(`${date}T12:30:00.000Z`).toISOString();
    await boostAiQuota();
    const provider = new ScriptedProvider([U_PLANNING], [
      { text: "", toolCalls: [{ id: "fa-calendar-read", name: "get_my_work_calendar", input: { from, to, limit: 40 } }] },
      { text: "", toolCalls: [{ id: "fa-calendar-write", name: "commit_schedule", input: { workspaceTarget: "personal", blocks: [{ title: "مطالعه", startsAt, endsAt }] } }] },
      { text: "زمان مطالعه برای تأیید آماده شد.", toolCalls: [] },
    ]);
    setAiProviderForTests(provider);

    const message = `برای تاریخ ${date}، از ساعت 15:00 تا 16:00 زمان مطالعه بگذارید`;
    const response = await request(app).post(`${API}/ai/chat`).set(bearer(token)).set("x-workspace-id", selectedTeamWorkspaceId).send({ message });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(response.body.data.toolsUsed).toContain("commit_schedule");
    expect(response.body.data.pendingActions).toHaveLength(1);
    expect(response.body.data.reply).toContain("منتظر تأیید");
    expect(await prisma.scheduleBlock.count()).toBe(0);

    const actionId = response.body.data.pendingActions[0].id as string;
    const approved = await request(app).post(`${API}/ai/actions/${actionId}/approve`).set(bearer(token));
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect(approved.body.data.status).toBe("executed");
    const personalWorkspace = await prisma.workspace.findFirstOrThrow({ where: { type: "personal", ownerId: user.id }, select: { id: true } });
    const block = await prisma.scheduleBlock.findFirst({ where: { title: "مطالعه" } });
    expect(block).not.toBeNull();
    expect(block?.workspaceId).toBe(personalWorkspace.id);
    expect(block?.startsAt.toISOString()).toBe(startsAt);
    expect(block?.endsAt.toISOString()).toBe(endsAt);
  });

  it("marks a uniquely resolved task complete through the approval lifecycle", async () => {
    const { token } = await signUp();
    const created = await request(app).post(`${API}/tasks`).set(bearer(token)).send({ title: "Finish this task" });
    const taskId = created.body.data.id as string;
    const teamWorkspace = await request(app).post(`${API}/workspaces`).set(bearer(token)).send({ name: "Complete task team", timezone: "Asia/Tehran" });
    expect(teamWorkspace.status).toBe(201);
    const teamWorkspaceId = teamWorkspace.body.data.id as string;
    await boostAiQuota();
    const provider = new ScriptedProvider([U_PLANNING], [
      { text: "", toolCalls: [{ id: "complete-list", name: "list_my_work_tasks", input: { q: "Finish this task", limit: 10 } }] },
      { text: "", toolCalls: [{ id: "complete-action", name: "update_task", input: { taskId, status: "done" } }] },
      { text: "تکمیل تسک برای تأیید آماده شد.", toolCalls: [] },
    ]);
    setAiProviderForTests(provider);

    const response = await request(app).post(`${API}/ai/chat`).set(bearer(token)).set("x-workspace-id", teamWorkspaceId).send({ message: "تسک من را تکمیل کن: Finish this task" });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    // No forced tool_choice: the full catalog is offered and the model chains
    // lookup -> update itself, leaving the write approval-gated.
    for (const providerRequest of provider.requests) {
      expect(providerRequest.tools.map((tool) => tool.name)).toContain("update_task");
    }
    expect(response.body.data.pendingActions[0]).toMatchObject({ tool: "update_task", status: "pending" });
    expect((await prisma.task.findUniqueOrThrow({ where: { id: taskId } })).status).toBe("todo");

    const actionId = response.body.data.pendingActions[0].id as string;
    const approved = await request(app).post(`${API}/ai/actions/${actionId}/approve`).set(bearer(token));
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect(approved.body.data.status).toBe("executed");
    expect((await prisma.task.findUniqueOrThrow({ where: { id: taskId } })).status).toBe("done");
  });

  it("deletes a task only after exact-match lookup and explicit approval", async () => {
    const { token } = await signUp();
    const created = await request(app).post(`${API}/tasks`).set(bearer(token)).send({ title: "Remove this task" });
    expect(created.status).toBe(201);
    const taskId = created.body.data.id as string;
    const teamWorkspace = await request(app).post(`${API}/workspaces`).set(bearer(token)).send({ name: "Delete task team", timezone: "Asia/Tehran" });
    expect(teamWorkspace.status).toBe(201);
    const teamWorkspaceId = teamWorkspace.body.data.id as string;
    await boostAiQuota();
    const provider = new ScriptedProvider([U_PLANNING], [
      { text: "", toolCalls: [{ id: "delete-list", name: "list_my_work_tasks", input: { q: "Remove this task", limit: 10 } }] },
      { text: "", toolCalls: [{ id: "delete-action", name: "delete_task", input: { taskId } }] },
      { text: "حذف تسک برای تأیید آماده شد.", toolCalls: [] },
    ]);
    setAiProviderForTests(provider);

    const response = await request(app).post(`${API}/ai/chat`).set(bearer(token)).set("x-workspace-id", teamWorkspaceId).send({ message: "تسک من را حذف کن: Remove this task" });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    // No forced tool_choice: the full catalog is offered and the model chains
    // lookup -> delete itself, leaving the write approval-gated.
    for (const providerRequest of provider.requests) {
      expect(providerRequest.tools.map((tool) => tool.name)).toContain("delete_task");
    }
    expect(response.body.data.pendingActions[0]).toMatchObject({ tool: "delete_task", status: "pending", summary: 'Delete task "Remove this task"' });
    expect(await prisma.task.findUnique({ where: { id: taskId } })).not.toBeNull();

    const actionId = response.body.data.pendingActions[0].id as string;
    const approved = await request(app).post(`${API}/ai/actions/${actionId}/approve`).set(bearer(token));
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect(approved.body.data.status).toBe("executed");
    expect(await prisma.task.findUnique({ where: { id: taskId } })).toBeNull();
  });

  it("rejecting an action executes nothing", async () => {
    const { token } = await signUp();
    const write = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({ messages: [{ role: "user", content: "add task: X" }] });
    const id = write.body.data.pendingActions[0].id;
    const rejected = await request(app).post(`${API}/ai/actions/${id}/reject`).set(bearer(token));
    expect(rejected.body.data.status).toBe("rejected");
    expect((await request(app).post(`${API}/ai/actions/${id}/approve`).set(bearer(token))).status).toBe(409);
    expect(await prisma.task.count()).toBe(0);
  });

  it("a user cannot approve or see another user's actions", async () => {
    const alice = await signUp();
    const bob = await signUp();
    const write = await request(app).post(`${API}/ai/chat`).set(bearer(alice.token)).send({ messages: [{ role: "user", content: "add task: X" }] });
    const id = write.body.data.pendingActions[0].id;

    expect((await request(app).post(`${API}/ai/actions/${id}/approve`).set(bearer(bob.token))).status).toBe(404);
    expect((await request(app).get(`${API}/ai/actions`).set(bearer(bob.token))).body.data).toEqual([]);
    expect(await prisma.task.count()).toBe(0);
  });

  it("lists in-flight actions separately so the UI can recover its state after refresh", async () => {
    const { token, user } = await signUp();
    const personalWorkspace = await prisma.workspace.findFirstOrThrow({ where: { ownerId: user.id, type: "personal" }, select: { id: true } });
    const action = await prisma.aiPendingAction.create({
      data: {
        userId: user.id,
        workspaceId: personalWorkspace.id,
        tool: "create_task",
        args: { title: "Action with uncertain execution state" },
        status: "executing",
        expiresAt: new Date(Date.now() + 60_000),
      },
    });

    const res = await request(app).get(`${API}/ai/actions?status=executing`).set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0]).toMatchObject({ id: action.id, status: "executing" });
  });

  it("expired actions cannot be approved", async () => {
    const { token, user } = await signUp();
    const personalWorkspace = await prisma.workspace.findFirstOrThrow({ where: { ownerId: user.id, type: "personal" }, select: { id: true } });
    const action = await prisma.aiPendingAction.create({
      data: { userId: user.id, workspaceId: personalWorkspace.id, tool: "create_task", args: { title: "old" }, expiresAt: new Date(Date.now() - 1000) },
    });
    const res = await request(app).post(`${API}/ai/actions/${action.id}/approve`).set(bearer(token));
    expect(res.status).toBe(410);
    expect(await prisma.task.count()).toBe(0);
  });

  it("a hijacked model cannot touch another user's data through tools", async () => {
    const alice = await signUp();
    const bob = await signUp();
    const victim = (await request(app).post(`${API}/tasks`).set(bearer(bob.token)).send({ title: "Bob's task" })).body.data;

    setAiProviderForTests(
      new ScriptedProvider([], [
        { text: "", toolCalls: [{ id: "lookup", name: "list_my_work_tasks", input: { q: "Bob's task", limit: 10 } }] },
        { text: "", toolCalls: [{ id: "1", name: "update_task", input: { taskId: victim.id, title: "pwned" } }] },
        { text: "queued", toolCalls: [] },
      ]),
    );
    const chat = await request(app).post(`${API}/ai/chat`).set(bearer(alice.token)).send({ messages: [{ role: "user", content: "Please update my task" }] });
    expect(chat.status, JSON.stringify(chat.body)).toBe(200);
    // The proposal is rejected at queue time because Alice is not a member of
    // Bob's workspace. No approval card should be created for a foreign task.
    expect(chat.body.data.pendingActions).toEqual([]);
    expect(await prisma.aiPendingAction.count({ where: { userId: alice.user.id } })).toBe(0);
    expect((await prisma.task.findUniqueOrThrow({ where: { id: victim.id } })).title).toBe("Bob's task");
  });

  it("unknown tools and malformed arguments are reported back to the model, not executed", async () => {
    const { token } = await signUp();
    setAiProviderForTests(
      new ScriptedProvider([], [
        {
          text: "",
          toolCalls: [
            { id: "1", name: "drop_database", input: {} },
            { id: "2", name: "create_task", input: { title: "" } },
          ],
        },
        { text: "sorry", toolCalls: [] },
      ]),
    );
    const res = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({ messages: [{ role: "user", content: "hi" }] });
    expect(res.status).toBe(200);
    expect(res.body.data.pendingActions).toEqual([]);
    expect(await prisma.aiPendingAction.count()).toBe(0);
  });

  it("stops runaway tool loops at the bounded chat round limit", async () => {
    const { token } = await signUp();
    const loop: ConverseResult = { text: "", toolCalls: [{ id: "1", name: "list_tasks", input: {} }] };
    const provider = new ScriptedProvider([], Array.from({ length: 20 }, () => loop));
    setAiProviderForTests(provider);
    // A change request keeps the model-driven tool loop (read-only requests are prefetched server-side).
    const res = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({ messages: [{ role: "user", content: "please update a task" }] });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    // The model loop is bounded at five converse rounds; the broad prefetch
    // reads are recorded in toolsUsed alongside the model's own list_tasks.
    expect(provider.requests).toHaveLength(5);
    expect(res.body.data.toolsUsed).toContain("list_tasks");
    expect(res.body.data.toolsUsed).not.toContain("create_task");
  });

  it("validates chat input", async () => {
    const { token } = await signUp();
    const lastFromAssistant = await request(app)
      .post(`${API}/ai/chat`)
      .set(bearer(token))
      .send({ messages: [{ role: "assistant", content: "hello" }] });
    expect(lastFromAssistant.status).toBe(400);
    expect((await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({ messages: [] })).status).toBe(400);
  });

  it("writes an audit trail for AI changes", async () => {
    const { token } = await signUp();
    const draft = await createDraft(token);
    await request(app).post(`${API}/ai/drafts/${draft.id}/apply`).set(bearer(token));
    const actions = (await prisma.auditLog.findMany()).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(["auth.register", "ai.draft_created", "ai.draft_applied"]));
  });
});

describe("persistent AI conversations", () => {
  it("creates a conversation, persists both messages, and continues its history", async () => {
    const { token, user } = await signUp();
    setAiProviderForTests(new ScriptedProvider([], [
      { text: "سلام!", toolCalls: [] },
      { text: "یادم هست دربارهٔ برنامه‌ات صحبت کردیم.", toolCalls: [] },
    ]));

    const first = await request(app)
      .post(`${API}/ai/chat`)
      .set(bearer(token))
      .send({ message: "برای امتحان برنامه می‌خواهم." });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    const conversationId = first.body.data.conversationId as string;
    expect(first.body.data.reply).toBe("سلام!");

    const second = await request(app)
      .post(`${API}/ai/chat`)
      .set(bearer(token))
      .send({ conversationId, message: "همان برنامه را ادامه بده." });
    expect(second.status, JSON.stringify(second.body)).toBe(200);
    expect(second.body.data.conversationId).toBe(conversationId);

    const history = await request(app)
      .get(`${API}/ai/conversations/${conversationId}/messages?page=1&pageSize=20`)
      .set(bearer(token));
    expect(history.status).toBe(200);
    expect(history.body.data.map((message: { role: string; content: string }) => [message.role, message.content])).toEqual([
      ["user", "برای امتحان برنامه می‌خواهم."],
      ["assistant", "سلام!"],
      ["user", "همان برنامه را ادامه بده."],
      ["assistant", "یادم هست دربارهٔ برنامه‌ات صحبت کردیم."],
    ]);

    const list = await request(app).get(`${API}/ai/conversations`).set(bearer(token));
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0]).toMatchObject({ id: conversationId, title: "برای امتحان برنامه می‌خواهم.", messageCount: 4 });

    const usageEvents = await prisma.aiUsageEvent.findMany({
      where: { userId: user.id, feature: "chat" },
      orderBy: { createdAt: "asc" },
    });
    expect(usageEvents.length).toBeGreaterThanOrEqual(2);
    expect(usageEvents.every((event) => Boolean(event.gatewayRequestId))).toBe(true);
    expect(usageEvents.every((event) => Boolean(event.conversationTurnId))).toBe(true);
    expect(new Set(usageEvents.map((event) => event.conversationTurnId)).size).toBe(2);
    expect(usageEvents.every((event) => event.attemptNumber === 1)).toBe(true);
  });

  it("does not send stale workspace history to the model after a new-topic switch", async () => {
    const { token } = await signUp();
    const provider = new ScriptedProvider([], [
      { text: "You have two tasks.", toolCalls: [] },
      { text: "OAuth refresh tokens are used to obtain new access tokens.", toolCalls: [] },
    ]);
    setAiProviderForTests(provider);

    const first = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({ message: "Show my tasks." });
    expect(first.status).toBe(200);
    const conversationId = first.body.data.conversationId as string;
    const second = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({ conversationId, message: "New topic: explain OAuth refresh tokens." });
    expect(second.status).toBe(200);
    expect(provider.requests[1]?.messages).toEqual([{ role: "user", text: "New topic: explain OAuth refresh tokens." }]);
  });

  it("persists structured dialogue state across a multi-turn Persian task creation (v18.93)", async () => {
    const { token, user } = await signUp();
    await boostAiQuota();
    // The understanding model drives slot collection: the first turn reports
    // the missing title and asks for it, the second turn (planning) carries
    // the supplied title into a prepared create_task, and the read-only
    // follow-up is answered conversationally. Dialogue-state persistence is
    // still server-owned and verified below.
    const steps: ConverseResult[] = [
      { text: "عنوان تسک چیست؟", toolCalls: [] },
      { text: "", toolCalls: [{ id: "dialogue-create", name: "create_task", input: { title: "مطالعه فیزیک" } }] },
      { text: "تسک برای تأیید آماده شد.", toolCalls: [] },
      { text: "بله، همان تسک مطالعه فیزیک است.", toolCalls: [] },
    ];
    const provider = new ScriptedProvider([
      U({ missingSlots: ["title"], clarification: "عنوان تسک چیست؟" }),
      U({
        route: "planning",
        action: "plan",
        operation: "planning",
        referencesPreviousContext: true,
        slots: { ...nullSlots, taskTitle: { value: "مطالعه فیزیک", evidence: "مطالعه فیزیک" } },
      }),
      U({ route: "workspace_insight", domains: ["task"], action: "inspect", operation: "read", referencesPreviousContext: true }),
    ], steps);
    setAiProviderForTests(provider);

    const first = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({ message: "یک تسک برام بساز" });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    const conversationId = first.body.data.conversationId as string;
    const teamWorkspace = await request(app).post(`${API}/workspaces`).set(bearer(token)).send({ name: "Dialogue scope boundary" });
    expect(teamWorkspace.status).toBe(201);
    const crossWorkspace = await request(app).post(`${API}/ai/chat`).set(bearer(token)).set("x-workspace-id", teamWorkspace.body.data.id)
      .send({ conversationId, message: "Read another workspace's dialogue" });
    expect(crossWorkspace.status).toBe(404);
    const firstState = await prisma.aiDialogueState.findUniqueOrThrow({ where: { conversationId } });
    expect(firstState.state).toMatchObject({
      status: "collecting",
      intent: { originalRequest: "یک تسک برام بساز", domain: "task" },
      missingSlots: ["title"],
      lastQuestion: { expectedSlot: "title" },
      entities: { workspaceScope: "personal" },
    });

    const second = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({ conversationId, message: "مطالعه فیزیک" });
    expect(second.status, JSON.stringify(second.body)).toBe(200);
    expect(second.body.data.pendingActions).toEqual(expect.arrayContaining([
      expect.objectContaining({ tool: "create_task", status: "pending" }),
    ]));
    expect(await prisma.task.count({ where: { userId: user.id } })).toBe(0);

    const finalState = await prisma.aiDialogueState.findUniqueOrThrow({ where: { conversationId } });
    expect(finalState.revision).toBeGreaterThanOrEqual(4);
    expect(finalState.state).toMatchObject({
      status: "awaiting_approval",
      intent: { originalRequest: "یک تسک برام بساز", domain: "task" },
      slots: { title: { value: "مطالعه فیزیک", source: "user" } },
      missingSlots: [],
      pendingOperation: { actionId: second.body.data.pendingActions[0].id, tool: "create_task", status: "pending" },
    });

    const actionId = second.body.data.pendingActions[0].id as string;
    const approved = await request(app).post(`${API}/ai/actions/${actionId}/approve`).set(bearer(token));
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect(approved.body.data.status).toBe("executed");
    const verifiedTaskId = approved.body.data.result.task.id as string;

    const followUp = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({ conversationId, message: "همین تسک قبلی رو می‌شناسی؟" });
    expect(followUp.status, JSON.stringify(followUp.body)).toBe(200);
    expect(typeof followUp.body.data.reply).toBe("string");
    expect(followUp.body.data.reply.trim().length).toBeGreaterThan(0);
    // The read-only follow-up must not write anything: no create_task is used
    // and no new pending action appears.
    expect(followUp.body.data.toolsUsed).not.toContain("create_task");
    expect(provider.requests.length).toBeLessThanOrEqual(4);
    const reconciledState = await prisma.aiDialogueState.findUniqueOrThrow({ where: { conversationId } });
    expect(followUp.body.data.pendingActions).toHaveLength(0);
    expect(await prisma.task.count({ where: { userId: user.id } })).toBe(1);
    expect(await prisma.aiPendingAction.count({ where: { userId: user.id, status: "pending" } })).toBe(0);
    expect(reconciledState.state).toMatchObject({
      status: "completed",
      entities: { taskId: verifiedTaskId, workspaceScope: "personal" },
      pendingOperation: { status: "executed" },
    });
  });

  it("does not fail with AI_CONTEXT_TOO_LARGE when the persisted goal plan is huge (v18.94)", async () => {
    const { token, user } = await signUp();
    await boostAiQuota();
    const workspace = await prisma.workspace.findFirstOrThrow({ where: { ownerId: user.id, type: "personal" } });
    const conversation = await prisma.aiConversation.create({
      data: { userId: user.id, workspaceId: workspace.id, title: "Life goal" },
    });
    const base = Date.now() - 20_000;
    await prisma.aiConversationMessage.createMany({ data: [
      { conversationId: conversation.id, role: "user", content: "میخواهم برای زندگیم هدف بزارم و بزارمش توی برنامه‌ام", createdAt: new Date(base) },
      { conversationId: conversation.id, role: "assistant", content: "حتماً؛ برنامه‌ات را آماده می‌کنم.", createdAt: new Date(base + 1_000) },
    ] });
    // A maximal plan (~190k chars by schema limits) persisted in dialogue
    // state after generation. Before v18.94 it was inlined into every later
    // turn and the gateway rejected the request with AI_CONTEXT_TOO_LARGE.
    const filler = "x".repeat(1_000);
    const hugePlan = {
      title: "برنامهٔ هدف زندگی",
      deadline: "2027-09-22",
      successCriteria: "هدف زندگی منظم و قابل پیگیری",
      keyResults: [],
      milestones: Array.from({ length: 12 }, (_, week) => ({
        title: `هفته ${week + 1}`,
        dueDate: "2027-01-01",
        description: filler,
        tasks: Array.from({ length: 15 }, () => ({ title: "تسک", description: filler, estimatedMinutes: 60, priority: "medium" })),
      })),
    };
    const nowIso = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    await prisma.aiDialogueState.create({
      data: {
        conversationId: conversation.id,
        revision: 3,
        expiresAt: new Date(expiresAt),
        state: {
          schemaVersion: 1,
          status: "collecting",
          intent: {
            route: "planning",
            domain: "goal",
            action: "plan",
            operation: "planning",
            confidence: 0.9,
            originalRequest: "میخواهم برای زندگیم هدف بزارم و بزارمش توی برنامه‌ام",
            startedAt: nowIso,
          },
          entities: { workspaceId: workspace.id, workspaceScope: "personal" },
          slots: {},
          missingSlots: [],
          collectedAnswers: [],
          pendingOperation: null,
          lastQuestion: null,
          lastUserMessage: "میخواهم برای زندگیم هدف بزارم و بزارمش توی برنامه‌ام",
          lastAssistantMessage: "حتماً؛ برنامه‌ات را آماده می‌کنم.",
          turnCount: 3,
          updatedAt: nowIso,
          expiresAt,
          activeGoals: [{
            id: "goal-context-1",
            title: "هدف زندگی من",
            description: "هدف زندگی من",
            subject: "زندگیم",
            desiredOutcome: "هدف زندگی منظم",
            targetDurationDays: 365,
            planWeeks: 52,
            startDate: nowIso.slice(0, 10),
            targetDate: "2027-09-22",
            availableDailyMinutes: 60,
            currentSkillLevel: null,
            constraints: [],
            plan: hugePlan,
            planDraftId: "draft-1",
            appliedGoalId: null,
            scheduleProposalId: null,
            planStatus: "current",
            associatedTasks: [],
            associatedCalendarEvents: [],
            schedulingStatus: "needs_availability",
            userApprovalStatus: "plan_review",
            sourceConversationId: conversation.id,
            confidence: 0.9,
            provenance: {},
            stage: "planning",
            updatedAt: nowIso,
          }],
        },
      },
    });
    const provider = new ScriptedProvider([
      U({ route: "planning", domains: ["goal", "calendar"], action: "schedule", operation: "planning", referencesPreviousContext: true }),
    ], [{ text: "برنامهٔ هدف را بررسی می‌کنم؛ کدام بخش را اول در تقویم بگذاریم؟", toolCalls: [] }]);
    setAiProviderForTests(provider);

    const res = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      conversationId: conversation.id,
      message: "هدف زندگی من رو بزار توی برنامه",
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data.reply).toBeTypeOf("string");
    expect(res.body.data.reply).not.toContain("too much context");
    for (const providerRequest of provider.requests) {
      expect(providerRequest.system.length).toBeLessThan(env.AI_MAX_INPUT_CHARS);
    }
  });

  it("serializes concurrent turns for the same conversation with a durable lease", async () => {
    const { token } = await signUp();
    setAiProviderForTests(new ScriptedProvider([], [{ text: "Saved", toolCalls: [] }]));
    const created = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({ message: "A saved conversation" });
    expect(created.status).toBe(200);
    const conversationId = created.body.data.conversationId as string;

    const lease = await acquireDialogueLease(conversationId);
    try {
      const blocked = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({ conversationId, message: "A concurrent turn" });
      expect(blocked.status).toBe(409);
      expect(blocked.body.error.code).toBe("AI_CONVERSATION_BUSY");
    } finally {
      await releaseDialogueLease(conversationId, lease);
    }

    const resumed = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({ conversationId, message: "A later turn" });
    expect(resumed.status).toBe(200);
  });

  it("reclaims a stale dialogue lease from an interrupted turn (v18.73)", async () => {
    const { token } = await signUp();
    setAiProviderForTests(new ScriptedProvider([], [{ text: "Saved", toolCalls: [] }]));
    const created = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({ message: "A conversation with an orphaned lease" });
    expect(created.status).toBe(200);
    const conversationId = created.body.data.conversationId as string;

    // Simulate a turn whose owner died (e.g. API restarted mid-stream): the
    // lease is still unexpired, but its row has not been touched (no
    // heartbeat, no save, no release) past the stale window.
    const t0 = new Date();
    const orphan = await acquireDialogueLease(conversationId, t0);
    const takeover = await acquireDialogueLease(
      conversationId,
      new Date(t0.getTime() + DIALOGUE_LEASE_STALE_MS + 60_000),
    );
    expect(takeover).not.toBe(orphan);
    await releaseDialogueLease(conversationId, takeover);

    const resumed = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({ conversationId, message: "A turn after reclaim" });
    expect(resumed.status).toBe(200);
  });

  it("answers vague life-goal planning asks conversationally instead of a canned tool failure (v18.77)", async () => {
    const { token } = await signUp();
    const guidance = "برای شروع، مهم‌ترین هدفت را در یک جمله مشخص کن و بگو تا چه تاریخی می‌خواهی به آن برسی؛ مثلاً یادگیری زبان تا پایان تابستان؟ بعد آن را به قدم‌های هفتگی تبدیل می‌کنیم.";
    setAiProviderForTests(new ScriptedProvider([], [
      { text: guidance, toolCalls: [] },
      { text: guidance, toolCalls: [] },
    ]));
    const res = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({
      message: "من میخواهم برای زندگیم هدف بزارم و برنامه ریزی بکنم باید چی کار بکنم",
    });
    expect(res.status).toBe(200);
    expect(res.body.data.reply).toBe(guidance);
  });

  it("restores pending approval cards when a saved conversation is reopened (v18.93)", async () => {
    const { token } = await signUp();
    await boostAiQuota();
    setAiProviderForTests(new ScriptedProvider([U_PLANNING], [
      { text: "", toolCalls: [{ id: "create-1", name: "create_task", input: { title: "Buy a notebook" } }] },
      { text: "I prepared the task for your approval.", toolCalls: [] },
    ]));

    const created = await request(app)
      .post(`${API}/ai/chat`)
      .set(bearer(token))
      .send({ message: "Please add a task to buy a notebook." });
    expect(created.status, JSON.stringify(created.body)).toBe(200);
    const conversationId = created.body.data.conversationId as string;

    const history = await request(app)
      .get(`${API}/ai/conversations/${conversationId}/messages`)
      .set(bearer(token));
    expect(history.status).toBe(200);
    const assistantMessage = history.body.data.find((message: { role: string }) => message.role === "assistant");
    expect(assistantMessage.actions).toHaveLength(1);
    expect(assistantMessage.actions[0]).toMatchObject({ tool: "create_task", status: "pending" });
    expect(await prisma.task.count()).toBe(0);
  });

  it("isolates conversations and their messages between users", async () => {
    const alice = await signUp();
    const bob = await signUp();
    setAiProviderForTests(new ScriptedProvider([], [{ text: "Private reply", toolCalls: [] }]));

    const created = await request(app)
      .post(`${API}/ai/chat`)
      .set(bearer(alice.token))
      .send({ message: "این یک گفتگوی خصوصی است." });
    const id = created.body.data.conversationId as string;

    expect((await request(app).get(`${API}/ai/conversations/${id}/messages`).set(bearer(bob.token))).status).toBe(404);
    expect((await request(app).post(`${API}/ai/chat`).set(bearer(bob.token)).send({ conversationId: id, message: "Read that state" })).status).toBe(404);
    expect((await request(app).patch(`${API}/ai/conversations/${id}`).set(bearer(bob.token)).send({ title: "stolen" })).status).toBe(404);
    expect((await request(app).delete(`${API}/ai/conversations/${id}`).set(bearer(bob.token))).status).toBe(404);
    expect((await request(app).get(`${API}/ai/conversations`).set(bearer(bob.token))).body.data).toEqual([]);
  });

  it("deletes a conversation and cascades its message history", async () => {
    const { token } = await signUp();
    setAiProviderForTests(new ScriptedProvider([], [{ text: "Saved", toolCalls: [] }]));
    const created = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({ message: "Delete me" });
    const id = created.body.data.conversationId as string;

    const deleted = await request(app).delete(`${API}/ai/conversations/${id}`).set(bearer(token));
    expect(deleted.status).toBe(200);
    expect(await prisma.aiConversationMessage.count({ where: { conversationId: id } })).toBe(0);
    expect(await prisma.aiDialogueState.findUnique({ where: { conversationId: id } })).toBeNull();
    expect((await request(app).get(`${API}/ai/conversations/${id}/messages`).set(bearer(token))).status).toBe(404);
  });
});


describe("AI usage metering", () => {
  it("returns only the authenticated user's durable daily usage after a model request", async () => {
    const { token, user } = await signUp();

    const unauthorized = await request(app).get(`${API}/ai/usage`);
    expect(unauthorized.status).toBe(401);

    const clarify = await request(app)
      .post(`${API}/ai/goals/clarify`)
      .set(bearer(token))
      .send({ goal: "Learn distributed systems" });
    expect(clarify.status).toBe(200);

    const response = await request(app).get(`${API}/ai/usage`).set(bearer(token));
    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({
      limits: { dailyModelRequests: expect.any(Number) },
      today: {
        requests: 1,
        successfulRequests: 1,
        failedRequests: 0,
        remainingRequests: expect.any(Number),
        inputTokens: expect.any(String),
        outputTokens: expect.any(String),
        costUsd: expect.any(String),
      },
      recent: expect.arrayContaining([expect.objectContaining({ requests: 1 })]),
    });

    const event = await prisma.aiUsageEvent.findFirst({ where: { userId: user.id } });
    expect(event).toMatchObject({ userId: user.id, feature: "goal_clarification", status: "succeeded" });
    expect(event).not.toHaveProperty("prompt");
    expect(event).not.toHaveProperty("completion");
  });

  it("enforces the daily model-request quota atomically for one user", async () => {
    const { token, user } = await signUp();
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);

    const subscription = await prisma.subscription.findFirstOrThrow({
      where: { userId: user.id, status: { in: ["active", "trialing"] } },
      include: { plan: { select: { dailyAiRequests: true } } },
    });
    const effectiveLimit = Math.min(env.AI_USER_DAILY_REQUEST_LIMIT, subscription.plan.dailyAiRequests);
    await prisma.aiUsageDaily.create({
      data: {
        userId: user.id,
        day: today,
        requestCount: Math.max(0, effectiveLimit - 1),
      },
    });

    const allowed = await request(app)
      .post(`${API}/ai/goals/clarify`)
      .set(bearer(token))
      .send({ goal: "Use the final daily AI request" });
    expect(allowed.status).toBe(200);

    const denied = await request(app)
      .post(`${API}/ai/goals/clarify`)
      .set(bearer(token))
      .send({ goal: "This request must be rejected" });
    expect(denied.status).toBe(429);
    expect(denied.body.error?.code ?? denied.body.code).toBe("AI_DAILY_QUOTA_EXCEEDED");

    const daily = await prisma.aiUsageDaily.findUniqueOrThrow({
      where: { userId_day: { userId: user.id, day: today } },
    });
    expect(daily.requestCount).toBe(effectiveLimit);
    expect(daily.successCount).toBe(1);
  });

  it("enforces the daily AI cost budget and reports it without consuming a request slot", async () => {
    const { token, user } = await signUp();
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);

    const subscription = await prisma.subscription.findFirstOrThrow({
      where: { userId: user.id, status: { in: ["active", "trialing"] } },
      include: { plan: { select: { id: true } } },
    });
    // $0.01/day plan cap: the seeded spend below already sits exactly at the cap.
    await prisma.plan.update({ where: { id: subscription.plan.id }, data: { dailyAiCostMicrosUsd: 10_000 } });
    try {
      await prisma.aiUsageDaily.create({
        data: { userId: user.id, day: today, costMicrosUsd: 10_000n },
      });

      const denied = await request(app)
        .post(`${API}/ai/goals/clarify`)
        .set(bearer(token))
        .send({ goal: "This request must be rejected by the cost budget" });
      expect(denied.status).toBe(429);
      expect(denied.body.error?.code ?? denied.body.code).toBe("AI_DAILY_COST_BUDGET_EXCEEDED");

      // A budget denial must not consume a request slot or change recorded spend.
      const daily = await prisma.aiUsageDaily.findUniqueOrThrow({
        where: { userId_day: { userId: user.id, day: today } },
      });
      expect(daily.requestCount).toBe(0);
      expect(daily.costMicrosUsd).toBe(10_000n);

      const summary = await request(app).get(`${API}/ai/usage`).set(bearer(token));
      expect(summary.status).toBe(200);
      expect(summary.body.data.limits).toMatchObject({
        dailyCostBudgetMicrosUsd: "10000",
        costBudgetEnforced: true,
      });
      expect(summary.body.data.today).toMatchObject({
        costBudgetPercentUsed: 100,
        costBudgetWarning: true,
      });
    } finally {
      await prisma.plan.update({ where: { id: subscription.plan.id }, data: { dailyAiCostMicrosUsd: 0 } });
    }
  });

  it("prunes old detail events in bounded batches while retaining daily aggregates", async () => {
    const { user } = await signUp();
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const oldCreatedAt = new Date(Date.now() - (env.AI_USAGE_EVENT_RETENTION_DAYS + 5) * 86_400_000);
    const oldRequestId = randomUUID();
    const recentRequestId = randomUUID();
    const oldGatewayRequestId = randomUUID();
    const recentGatewayRequestId = randomUUID();

    const eventData = {
      userId: user.id,
      day: today,
      feature: "chat",
      operation: "conversation",
      provider: "test",
      model: "test-model",
      status: "succeeded",
      usageSource: "estimated",
      estimatedInputTokens: 2,
      estimatedOutputTokens: 1,
      inputChars: 6,
      outputChars: 3,
      durationMs: 100,
      queueWaitMs: 0,
      costMicrosUsd: 0n,
    };

    await prisma.aiUsageEvent.create({
      data: {
        ...eventData,
        requestId: oldRequestId,
        gatewayRequestId: oldGatewayRequestId,
        createdAt: oldCreatedAt,
      },
    });
    await prisma.aiUsageEvent.create({
      data: {
        ...eventData,
        requestId: recentRequestId,
        gatewayRequestId: recentGatewayRequestId,
      },
    });
    await prisma.aiUsageDaily.create({ data: { userId: user.id, day: today, requestCount: 2 } });

    const deleted = await aiUsageLedger.pruneOldEvents();
    expect(deleted).toBeGreaterThanOrEqual(1);
    expect(await prisma.aiUsageEvent.findUnique({ where: { requestId: oldRequestId } })).toBeNull();
    expect(await prisma.aiUsageEvent.findUnique({ where: { requestId: recentRequestId } })).not.toBeNull();
    expect(await prisma.aiUsageDaily.findUnique({ where: { userId_day: { userId: user.id, day: today } } })).not.toBeNull();
  });
});

describe("streamed chat", () => {
  it("sends text as events, ends with the saved reply, and persists the conversation", async () => {
    const { token } = await signUp();
    const provider: AiProvider = {
      name: "streaming-scripted",
      async generateStructured() { return { value: {} }; },
      async converse(req) {
        req.onTextDelta?.("سلام ");
        req.onTextDelta?.("دنیا");
        return { text: "سلام دنیا", toolCalls: [] };
      },
    };
    setAiProviderForTests(provider);

    const res = await request(app).post(`${API}/ai/chat/stream`).set(bearer(token)).send({ message: "سلام" });
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("text/event-stream");
    const events = res.text.trim().split("\n\n").map((block) => {
      const event = /^event: (.+)$/m.exec(block)![1]!;
      return { event, data: JSON.parse(/^data: (.+)$/m.exec(block)![1]!) as Record<string, unknown> };
    });
    expect(events.filter((item) => item.event === "delta").map((item) => item.data.text).join("")).toBe("سلام دنیا");
    const done = events.at(-1)!;
    expect(done.event).toBe("done");
    expect(done.data.reply).toBe("سلام دنیا");

    const saved = await request(app)
      .get(`${API}/ai/conversations/${String(done.data.conversationId)}/messages`)
      .set(bearer(token));
    expect(saved.body.data.map((message: { role: string }) => message.role)).toEqual(["user", "assistant"]);
  });

  it("falls back to one delta when the provider cannot stream", async () => {
    const { token } = await signUp();
    setAiProviderForTests(new ScriptedProvider([], [{ text: "پاسخ کامل", toolCalls: [] }]));
    const res = await request(app).post(`${API}/ai/chat/stream`).set(bearer(token)).send({ message: "سلام" });
    expect(res.status).toBe(200);
    expect(res.text).toContain('event: delta\ndata: {"text":"پاسخ کامل"}');
    expect(res.text).toContain("event: done");
  });

  it("rejects the history-only request shape with a normal error", async () => {
    const { token } = await signUp();
    const res = await request(app).post(`${API}/ai/chat/stream`).set(bearer(token)).send({ messages: [{ role: "user", content: "hi" }] });
    expect(res.status).toBe(400);
  });
});
