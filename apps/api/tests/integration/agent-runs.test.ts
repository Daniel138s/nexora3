import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { prisma } from "../../src/infrastructure/prisma.js";
import type { AiProvider, ConverseRequest, ConverseResult } from "../../src/modules/ai/provider.js";
import { setAiProviderForTests } from "../../src/modules/ai/providers/index.js";
import { API, app, bearer, signUp, useCleanDatabase } from "../helpers.js";
import { expirePendingActions, recoverStaleExecutingActions } from "../../src/modules/ai/agent-run.service.js";
import { startAgentWorker } from "../../src/modules/ai/agent-worker.js";

useCleanDatabase();
let stopWorker: (() => Promise<void>) | undefined;
function startWorkerForRunTests() {
  stopWorker ??= startAgentWorker();
}
afterEach(async () => {
  await stopWorker?.();
  stopWorker = undefined;
  setAiProviderForTests(undefined);
  vi.useRealTimers();
});

class ScriptedAgentProvider implements AiProvider {
  readonly name = "scripted-agent-test";
  readonly requests: ConverseRequest[] = [];
  constructor(private readonly responses: ConverseResult[]) {}
  async generateStructured() { return { value: {} }; }
  async converse(request: ConverseRequest) {
    this.requests.push(request);
    return this.responses.shift() ?? { text: "Mission complete.", toolCalls: [] };
  }
}

async function waitForStatus(token: string, id: string, statuses: string[]) {
  for (let attempt = 0; attempt < 240; attempt++) {
    const response = await request(app).get(`${API}/ai/runs/${id}`).set(bearer(token));
    if (response.status === 200 && statuses.includes(response.body.data.status)) return response.body.data;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`Agent run ${id} did not reach ${statuses.join(" or ")} in time`);
}

describe("Agent Center runs", () => {
  it("prepares recurring lunch deterministically and skips today's passed slot", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-13T13:04:00.000Z"), toFake: ["Date"] });
    startWorkerForRunTests();
    const { token, user } = await signUp({ timezone: "Asia/Tehran" });
    const provider = new ScriptedAgentProvider([{ text: "The recurring lunch routine was created after approval.", toolCalls: [] }]);
    setAiProviderForTests(provider);

    const created = await request(app)
      .post(`${API}/ai/runs`)
      .set(bearer(token))
      .send({ objective: "برای کل این هفته من از ساعت 3 تا 4 ظهر برنامه ناهار بزار" });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const waiting = await waitForStatus(token, created.body.data.id, ["waiting_approval"]);
    expect(provider.requests).toHaveLength(0);
    expect(waiting.actions).toHaveLength(1);
    expect(waiting.actions[0]).toMatchObject({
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

    const approval = await request(app).post(`${API}/ai/actions/${waiting.actions[0].id}/approve`).set(bearer(token));
    expect(approval.status, JSON.stringify(approval.body)).toBe(200);
    expect(approval.body.data.status).toBe("executed");
    const completed = await waitForStatus(token, created.body.data.id, ["completed"]);
    expect(completed.actions[0].status).toBe("executed");
    const routine = await prisma.routine.findFirstOrThrow({ where: { userId: user.id, title: "ناهار" } });
    const occurrences = await prisma.routineOccurrence.findMany({ where: { userId: user.id, routineId: routine.id } });
    const blocks = await prisma.scheduleBlock.findMany({ where: { userId: user.id, routineOccurrenceId: { in: occurrences.map((item) => item.id) } } });
    expect(occurrences).toHaveLength(5);
    expect(blocks).toHaveLength(5);
    expect(blocks.every((block) => block.startsAt.getTime() > Date.now())).toBe(true);
    expect(blocks.every((block) => block.endsAt.getTime() - block.startsAt.getTime() === 60 * 60_000)).toBe(true);
    expect(provider.requests).toHaveLength(1);
  });

  it("persists a mission and its tool/result timeline", async () => {
    startWorkerForRunTests();
    const { token } = await signUp();
    setAiProviderForTests(new ScriptedAgentProvider([
      { text: "", toolCalls: [{ id: "read-tasks-1", name: "list_tasks", input: { limit: 5 } }] },
      { text: "I reviewed the current workload. There are no urgent tasks yet.", toolCalls: [] },
    ]));

    const created = await request(app).post(`${API}/ai/runs`).set(bearer(token)).send({ objective: "Review my current workload and recommend next steps" });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body.data.objective).toContain("Review my current workload");

    const finished = await waitForStatus(token, created.body.data.id, ["completed"]);
    expect(finished.summary).toContain("reviewed the current workload");
    expect(finished.steps.some((step: { kind: string; title: string }) => step.kind === "tool" && step.title === "List tasks")).toBe(true);
    expect(finished.steps.some((step: { kind: string }) => step.kind === "result")).toBe(true);
    const usageEvents = await prisma.aiUsageEvent.findMany({
      where: { agentRunId: created.body.data.id },
      orderBy: { createdAt: "asc" },
    });
    expect(usageEvents).toHaveLength(2);
    expect(usageEvents.every((event) => event.feature === "agent")).toBe(true);
    expect(usageEvents.every((event) => event.agentRunId === created.body.data.id)).toBe(true);
  });

  it("pauses write tools for approval and resumes after the action resolves", async () => {
    startWorkerForRunTests();
    const { token } = await signUp();
    setAiProviderForTests(new ScriptedAgentProvider([
      { text: "", toolCalls: [{ id: "create-task-call", name: "create_task", input: { title: "Review internship portfolio", priority: "high" } }] },
      { text: "", toolCalls: [{ id: "verify-task-after-approval", name: "list_tasks", input: { q: "Review internship portfolio", limit: 5 } }] },
      { text: "The task was created and verified after your approval.", toolCalls: [] },
    ]));

    const created = await request(app).post(`${API}/ai/runs`).set(bearer(token)).send({ objective: "Create a task to review my internship portfolio" });
    expect(created.status).toBe(201);
    const waiting = await waitForStatus(token, created.body.data.id, ["waiting_approval"]);
    expect(await prisma.task.count()).toBe(0);
    expect(waiting.actions).toHaveLength(1);
    expect(waiting.actions[0].status).toBe("pending");
    expect(waiting.steps.some((step: { kind: string }) => step.kind === "approval")).toBe(true);

    const approval = await request(app).post(`${API}/ai/actions/${waiting.actions[0].id}/approve`).set(bearer(token));
    expect(approval.status, JSON.stringify(approval.body)).toBe(200);
    expect(approval.body.data.status).toBe("executed");
    expect(await prisma.task.count()).toBe(1);

    const finished = await waitForStatus(token, created.body.data.id, ["completed"]);
    expect(finished.summary).toContain("created and verified");
    expect(finished.actions[0].status).toBe("executed");
    expect(finished.steps.some((step: { kind: string; title: string }) => step.kind === "tool" && step.title === "List tasks")).toBe(true);
  });


  it("persists a validated execution plan in the mission timeline", async () => {
    startWorkerForRunTests();
    const { token } = await signUp();
    const provider = new ScriptedAgentProvider([
      {
        text: "",
        toolCalls: [{
          id: "prepare-plan-1",
          name: "prepare_agent_plan",
          input: {
            summary: "Inspect the current workload, prepare a realistic plan and verify the resulting schedule.",
            steps: [
              { id: "inspect", title: "Inspect current tasks", kind: "inspect", dependsOn: [] },
              { id: "plan", title: "Build a realistic schedule", kind: "plan", dependsOn: ["inspect"] },
              { id: "verify", title: "Verify the proposed schedule", kind: "verify", dependsOn: ["plan"] },
            ],
          },
        }],
      },
      { text: "I prepared the execution plan. No workspace changes have been made yet.", toolCalls: [] },
    ]);
    setAiProviderForTests(provider);

    const created = await request(app).post(`${API}/ai/runs`).set(bearer(token)).send({ objective: "Prepare a multi-step plan for my upcoming week" });
    expect(created.status).toBe(201);
    const finished = await waitForStatus(token, created.body.data.id, ["completed"]);
    const planStep = finished.steps.find((step: { kind: string }) => step.kind === "plan");
    expect(planStep?.payload).toMatchObject({
      summary: "Inspect the current workload, prepare a realistic plan and verify the resulting schedule.",
      steps: [{ id: "inspect" }, { id: "plan", dependsOn: ["inspect"] }, { id: "verify", dependsOn: ["plan"] }],
    });
    expect(provider.requests[0]?.tools.map((tool) => tool.name)).toContain("prepare_agent_plan");
  });

  it("pauses for a clarification and resumes the same mission with the user's answer", async () => {
    startWorkerForRunTests();
    const { token } = await signUp();
    const provider = new ScriptedAgentProvider([
      { text: "", toolCalls: [
        { id: "ask-project-1", name: "request_user_input", input: { question: "Which project should this task belong to?", why: "I found more than one possible project." } },
        { id: "must-wait-for-answer", name: "create_task", input: { title: "Must not be queued before clarification" } },
      ] },
      { text: "", toolCalls: [{ id: "create-after-answer", name: "create_task", input: { title: "Prepare project launch checklist", priority: "high" } }] },
      { text: "The task was created after your clarification and approval.", toolCalls: [] },
    ]);
    setAiProviderForTests(provider);

    const created = await request(app).post(`${API}/ai/runs`).set(bearer(token)).send({ objective: "Create a launch checklist task in the right project" });
    expect(created.status).toBe(201);
    const waiting = await waitForStatus(token, created.body.data.id, ["waiting_input"]);
    expect(provider.requests[0]?.tools.map((tool) => tool.name)).toContain("request_user_input");
    expect(waiting.steps.some((step: { kind: string; detail: string }) => step.kind === "input" && step.detail === "Which project should this task belong to?")).toBe(true);
    expect(waiting.actions).toHaveLength(0);
    expect(await prisma.task.count()).toBe(0);

    const replied = await request(app).post(`${API}/ai/runs/${created.body.data.id}/reply`).set(bearer(token)).send({ message: "Use the Website Relaunch project." });
    expect(replied.status, JSON.stringify(replied.body)).toBe(200);
    const approvalWait = await waitForStatus(token, created.body.data.id, ["waiting_approval"]);
    expect(approvalWait.actions).toHaveLength(1);
    expect(provider.requests[1]?.messages.some((message) => message.role === "tool" && message.results.some((result) => result.content.includes("Website Relaunch project")))).toBe(true);
    expect(await prisma.task.count()).toBe(0);

    const approval = await request(app).post(`${API}/ai/actions/${approvalWait.actions[0].id}/approve`).set(bearer(token));
    expect(approval.status).toBe(200);
    const completed = await waitForStatus(token, created.body.data.id, ["completed"]);
    expect(completed.summary).toContain("created after your clarification");
    expect(await prisma.task.count()).toBe(1);
  });


  it("queues only one write action per model round", async () => {
    startWorkerForRunTests();
    const { token } = await signUp();
    setAiProviderForTests(new ScriptedAgentProvider([
      { text: "", toolCalls: [
        { id: "write-first", name: "create_task", input: { title: "First sequential task" } },
        { id: "write-second", name: "create_task", input: { title: "Second deferred task" } },
      ] },
      { text: "The first task was approved. The second write was deferred and not created.", toolCalls: [] },
    ]));

    const created = await request(app).post(`${API}/ai/runs`).set(bearer(token)).send({ objective: "Create two dependent tasks sequentially" });
    expect(created.status).toBe(201);
    const waiting = await waitForStatus(token, created.body.data.id, ["waiting_approval"]);
    expect(waiting.actions).toHaveLength(1);
    expect(waiting.steps.some((step: { title: string }) => step.title.includes("Write deferred"))).toBe(true);
    expect(await prisma.task.count()).toBe(0);

    const approval = await request(app).post(`${API}/ai/actions/${waiting.actions[0].id}/approve`).set(bearer(token));
    expect(approval.status).toBe(200);
    await waitForStatus(token, created.body.data.id, ["completed"]);
    expect(await prisma.task.count()).toBe(1);
  });

  it("allows a waiting-input mission to be cancelled and rejects a late answer", async () => {
    startWorkerForRunTests();
    const { token } = await signUp();
    setAiProviderForTests(new ScriptedAgentProvider([
      { text: "", toolCalls: [{ id: "cancel-clarification", name: "request_user_input", input: { question: "Which project should I inspect?" } }] },
    ]));

    const created = await request(app).post(`${API}/ai/runs`).set(bearer(token)).send({ objective: "Inspect the right project for upcoming work" });
    expect(created.status).toBe(201);
    await waitForStatus(token, created.body.data.id, ["waiting_input"]);
    const cancelled = await request(app).post(`${API}/ai/runs/${created.body.data.id}/cancel`).set(bearer(token));
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data.status).toBe("cancelled");
    const lateReply = await request(app).post(`${API}/ai/runs/${created.body.data.id}/reply`).set(bearer(token)).send({ message: "Use the first project" });
    expect(lateReply.status).toBe(409);
  });

  it("closes stale executing actions without replaying an ambiguous side effect", async () => {
    const { user } = await signUp();
    const personalWorkspace = await prisma.workspace.findFirstOrThrow({ where: { ownerId: user.id, type: "personal" }, select: { id: true } });
    const action = await prisma.aiPendingAction.create({
      data: {
        userId: user.id,
        workspaceId: personalWorkspace.id,
        tool: "create_task",
        args: { title: "Possibly already committed" },
        status: "executing",
        executingAt: new Date(Date.now() - 11 * 60_000),
        expiresAt: new Date(Date.now() + 60 * 60_000),
      },
    });

    const recovered = await recoverStaleExecutingActions(new Date());
    expect(recovered).toBe(1);
    const saved = await prisma.aiPendingAction.findUniqueOrThrow({ where: { id: action.id } });
    expect(saved.status).toBe("failed");
    expect(saved.result).toMatchObject({ error: "ACTION_EXECUTION_INTERRUPTED" });
    expect(await prisma.task.count()).toBe(0);
  });

  it("expires unresolved approval actions without executing their writes", async () => {
    const { user } = await signUp();
    const personalWorkspace = await prisma.workspace.findFirstOrThrow({ where: { ownerId: user.id, type: "personal" }, select: { id: true } });
    const action = await prisma.aiPendingAction.create({
      data: {
        userId: user.id,
        workspaceId: personalWorkspace.id,
        tool: "create_task",
        args: { title: "Must not be created without approval" },
        status: "pending",
        expiresAt: new Date(Date.now() - 60_000),
      },
    });

    const expired = await expirePendingActions(new Date());
    expect(expired).toBe(1);
    const saved = await prisma.aiPendingAction.findUniqueOrThrow({ where: { id: action.id } });
    expect(saved.status).toBe("failed");
    expect(saved.result).toMatchObject({ error: "ACTION_EXPIRED" });
    expect(await prisma.task.count()).toBe(0);
  });

  it("keeps Agent Center requests compact and retrieves workspace facts through tools", async () => {
    startWorkerForRunTests();
    const { token } = await signUp();
    const provider = new ScriptedAgentProvider([{ text: "Mission inspected.", toolCalls: [] }]);
    setAiProviderForTests(provider);

    const created = await request(app)
      .post(`${API}/ai/runs`)
      .set(bearer(token))
      .send({ objective: "Inspect my current priorities" });
    expect(created.status).toBe(201);
    await waitForStatus(token, created.body.data.id, ["completed"]);

    expect(provider.requests).toHaveLength(1);
    expect(provider.requests[0]?.system).not.toContain("workspace_snapshot");
    expect(provider.requests[0]?.system).toContain("registered tools");
    expect(provider.requests[0]?.maxOutputTokens).toBe(1024);
    expect(provider.requests[0]?.tools.map((tool) => tool.name)).toContain("list_tasks");
  });

  it("does not expose another user's mission", async () => {
    startWorkerForRunTests();
    const alice = await signUp();
    const bob = await signUp();
    setAiProviderForTests(new ScriptedAgentProvider([{ text: "Mission inspected.", toolCalls: [] }]));
    const created = await request(app).post(`${API}/ai/runs`).set(bearer(alice.token)).send({ objective: "Inspect my current priorities" });
    expect(created.status).toBe(201);
    expect((await request(app).get(`${API}/ai/runs/${created.body.data.id}`).set(bearer(bob.token))).status).toBe(404);
    await waitForStatus(alice.token, created.body.data.id, ["completed"]);
  });
});
