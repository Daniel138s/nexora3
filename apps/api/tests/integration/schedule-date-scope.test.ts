import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import { prisma } from "../../src/infrastructure/prisma.js";
import { addDays, localDate } from "../../src/common/utils/time.js";
import type { AiProvider, ConverseRequest, ConverseResult } from "../../src/modules/ai/provider.js";
import { setAiProviderForTests } from "../../src/modules/ai/providers/index.js";
import { API, app, bearer, signUp, useCleanDatabase } from "../helpers.js";

useCleanDatabase();

afterEach(() => setAiProviderForTests(undefined));

/** A provider whose tool calls are scripted by the test, so the server-side normalization is what is under test. */
class ScriptedProvider implements AiProvider {
  readonly name = "scripted";
  readonly requests: ConverseRequest[] = [];
  constructor(private readonly steps: ConverseResult[]) {}
  async generateStructured() {
    return { value: {} };
  }
  async converse(request: ConverseRequest) {
    this.requests.push(request);
    return this.steps.shift() ?? { text: "done", toolCalls: [] };
  }
}

const everyDay = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: "00:00", end: "23:59" }));

async function setup() {
  const me = await signUp();
  await request(app).patch(`${API}/users/me/preferences`).set(bearer(me.token)).send({
    availability: everyDay,
    maxDailyWorkMinutes: 600,
    bufferMinutes: 0,
  }).expect(200);
  const workspace = await prisma.workspaceMember.findFirstOrThrow({
    where: { userId: me.user.id, workspace: { type: "personal", ownerId: me.user.id } },
    select: { workspaceId: true },
  });
  for (const [index, title] of ["Deep work block", "Follow-up email", "Review notes"].entries()) {
    await request(app).post(`${API}/tasks`).set(bearer(me.token)).set("x-workspace-id", workspace.workspaceId)
      .send({ title, estimatedMinutes: 60, priority: index === 0 ? "high" : "medium" }).expect(201);
  }
  const timezone = (await prisma.user.findUniqueOrThrow({ where: { id: me.user.id }, select: { timezone: true } })).timezone;
  return { ...me, workspaceId: workspace.workspaceId, timezone };
}

const localKey = (date: { year: number; month: number; day: number }) =>
  `${date.year}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`;

function scheduleStart(expectedDays: number, argumentDays: number): ConverseResult {
  return {
    text: "",
    toolCalls: [{ id: `call-${expectedDays}`, name: "propose_schedule", input: { horizonDays: 7, startAfterDays: argumentDays } }],
  };
}

async function latestProposal(userId: string) {
  return prisma.schedulePlanProposal.findFirstOrThrow({
    where: { userId },
    orderBy: { createdAt: "desc" },
  });
}

describe("schedule start scope belongs to the authorized clause", () => {
  it("uses the positive clause date and refuses the model's conflicting start date", async () => {
    const me = await setup();
    setAiProviderForTests(new ScriptedProvider([scheduleStart(1, 0), { text: "ready", toolCalls: [] }]));

    const response = await request(app).post(`${API}/ai/chat`).set(bearer(me.token))
      .send({ message: "از امروز نچین ولی از فردا بچین" });
    expect(response.status, JSON.stringify(response.body)).toBe(200);

    const proposal = await latestProposal(me.user.id);
    expect(proposal.input).toMatchObject({ startAfterDays: 1 });
    const tomorrow = localKey(addDays(localDate(new Date(), me.timezone), 1));
    const blocks = (proposal.proposal as { scenarios: Array<{ id: string; proposal: { blocks: Array<{ startsAt: string }> } }> })
      .scenarios.flatMap((scenario) => scenario.proposal.blocks);
    expect(blocks.length).toBeGreaterThan(0);
    expect(blocks.every((block) => localKey(localDate(new Date(block.startsAt), me.timezone)) >= tomorrow)).toBe(true);
  });

  it("persists only authorized dates when the proposal is committed", async () => {
    const me = await setup();
    setAiProviderForTests(new ScriptedProvider([scheduleStart(1, 0), { text: "ready", toolCalls: [] }]));
    await request(app).post(`${API}/ai/chat`).set(bearer(me.token))
      .send({ message: "Don't schedule anything today, schedule tomorrow" }).expect(200);
    const proposal = await latestProposal(me.user.id);

    await request(app).post(`${API}/my-work/plans/${proposal.id}/commit`).set(bearer(me.token))
      .send({ scenarioId: "balanced" }).expect(201);

    const blocks = await prisma.scheduleBlock.findMany({ where: { userId: me.user.id, status: "planned" } });
    expect(blocks.length).toBeGreaterThan(0);
    const tomorrowKey = localKey(addDays(localDate(new Date(), me.timezone), 1));
    const todayKey = localKey(localDate(new Date(), me.timezone));
    expect(blocks.every((block) => localKey(localDate(block.startsAt, me.timezone)) >= tomorrowKey)).toBe(true);
    expect(blocks.some((block) => localKey(localDate(block.startsAt, me.timezone)) === todayKey)).toBe(false);
  });

  it("asks instead of planning when the only date belongs to a negated clause", async () => {
    const me = await setup();
    setAiProviderForTests(new ScriptedProvider([scheduleStart(0, 0), { text: "ready", toolCalls: [] }]));

    const response = await request(app).post(`${API}/ai/chat`).set(bearer(me.token))
      .send({ message: "Don't schedule anything today, but plan my week" }).expect(200);

    expect(await prisma.schedulePlanProposal.count({ where: { userId: me.user.id } })).toBe(0);
    expect(response.body.data.reply).toContain("today");
  });

  it("never turns a denied day into a scheduled day when the turn is not authorized", async () => {
    const me = await setup();
    setAiProviderForTests(new ScriptedProvider([scheduleStart(0, 0), { text: "ready", toolCalls: [] }]));

    await request(app).post(`${API}/ai/chat`).set(bearer(me.token))
      .send({ message: "امروز رو نچین ولی برنامه رو بچین" }).expect(200);

    expect(await prisma.schedulePlanProposal.count({ where: { userId: me.user.id } })).toBe(0);
    expect(await prisma.scheduleBlock.count({ where: { userId: me.user.id } })).toBe(0);
  });

  it("refuses to plan from an invalid calendar date instead of rolling it over", async () => {
    const me = await setup();
    setAiProviderForTests(new ScriptedProvider([scheduleStart(0, 0), { text: "ready", toolCalls: [] }]));

    const response = await request(app).post(`${API}/ai/chat`).set(bearer(me.token))
      .send({ message: "Please schedule everything starting 2026-13-01" }).expect(200);

    expect(await prisma.schedulePlanProposal.count({ where: { userId: me.user.id } })).toBe(0);
    expect(response.body.data.reply).toContain("2026-13-01");
  });
});
