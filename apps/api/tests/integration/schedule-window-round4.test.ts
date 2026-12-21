/**
 * Round 4: the requested window (start + duration or end) must reach the planner,
 * the proposal and the database. The model may widen it; the server may not.
 */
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
  constructor(private readonly steps: ConverseResult[]) {}
  async generateStructured() { return { value: {} }; }
  async converse(input: ConverseRequest) {
    this.requests.push(input);
    return this.steps.shift() ?? { text: "done", toolCalls: [] };
  }
}

const everyDay = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: "00:00", end: "23:59" }));

async function setup(options: { dailyMinutes?: number; tasks?: number; taskMinutes?: number; titlePrefix?: string } = {}) {
  const me = await signUp();
  await request(app).patch(`${API}/users/me/preferences`).set(bearer(me.token)).send({
    availability: everyDay,
    maxDailyWorkMinutes: options.dailyMinutes ?? 600,
    bufferMinutes: 0,
  }).expect(200);
  const workspace = await prisma.workspaceMember.findFirstOrThrow({
    where: { userId: me.user.id, workspace: { type: "personal", ownerId: me.user.id } },
    select: { workspaceId: true },
  });
  const count = options.tasks ?? 3;
  for (let index = 0; index < count; index += 1) {
    await request(app).post(`${API}/tasks`).set(bearer(me.token)).set("x-workspace-id", workspace.workspaceId)
      .send({ title: `${options.titlePrefix ?? "Window task"} ${index + 1}`, estimatedMinutes: options.taskMinutes ?? 60, priority: "high" })
      .expect(201);
  }
  const timezone = (await prisma.user.findUniqueOrThrow({ where: { id: me.user.id }, select: { timezone: true } })).timezone;
  return { ...me, workspaceId: workspace.workspaceId, timezone };
}

const keyOf = (parts: { year: number; month: number; day: number }) =>
  `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
const dayKey = (date: Date, timezone: string) => keyOf(localDate(date, timezone));

function proposalSteps(startAfterDays: number, horizonDays = 30): ConverseResult[] {
  return [
    { text: "", toolCalls: [{ id: "call-1", name: "propose_schedule", input: { horizonDays, startAfterDays } }] },
    { text: "ready", toolCalls: [] },
  ];
}

async function latestProposal(userId: string) {
  return prisma.schedulePlanProposal.findFirstOrThrow({ where: { userId }, orderBy: { createdAt: "desc" } });
}

type StoredProposal = { scenarios: Array<{ id: string; proposal: { blocks: Array<{ startsAt: string; endsAt: string }> } }> };

function blockDays(proposal: { proposal: unknown }, timezone: string): string[] {
  return (proposal.proposal as StoredProposal).scenarios
    .flatMap((scenario) => scenario.proposal.blocks)
    .map((block) => dayKey(new Date(block.startsAt), timezone));
}

describe("round 4: the requested window is a server fact", () => {
  it("keeps «از فردا فقط برای سه روز» inside days 1..3 even when the model asks for 30 days", async () => {
    const me = await setup({ tasks: 4 });
    setAiProviderForTests(new ScriptedProvider(proposalSteps(0, 30)));

    const response = await request(app).post(`${API}/ai/chat`).set(bearer(me.token))
      .send({ message: "از فردا فقط برای سه روز برنامه‌ام رو بچین" });
    expect(response.status, JSON.stringify(response.body)).toBe(200);

    const today = localDate(new Date(), me.timezone);
    const allowed = new Set([1, 2, 3].map((offset) => keyOf(addDays(today, offset))));
    const before = keyOf(today);

    const proposal = await latestProposal(me.user.id);
    const days = blockDays(proposal, me.timezone);
    expect(days.length).toBeGreaterThan(0);
    expect(days.every((day) => allowed.has(day)), days.join(",")).toBe(true);
    expect(days.some((day) => day === before)).toBe(false);
    expect((proposal.input as { startAfterDays?: number }).startAfterDays).toBe(1);
  });

  it("writes only in-window blocks to the database when the proposal is committed", async () => {
    const me = await setup({ tasks: 4 });
    setAiProviderForTests(new ScriptedProvider(proposalSteps(0, 30)));
    await request(app).post(`${API}/ai/chat`).set(bearer(me.token))
      .send({ message: "از فردا فقط برای سه روز برنامه‌ام رو بچین" }).expect(200);
    const proposal = await latestProposal(me.user.id);
    await request(app).post(`${API}/my-work/plans/${proposal.id}/commit`).set(bearer(me.token))
      .send({ scenarioId: "balanced" }).expect(201);

    const blocks = await prisma.scheduleBlock.findMany({ where: { userId: me.user.id, status: "planned" }, select: { startsAt: true } });
    expect(blocks.length).toBeGreaterThan(0);
    const today = localDate(new Date(), me.timezone);
    const allowed = new Set([1, 2, 3].map((offset) => keyOf(addDays(today, offset))));
    expect(blocks.every((block) => allowed.has(dayKey(block.startsAt, me.timezone)))).toBe(true);
  });

  it("does not push overflow past day 3 when capacity inside the window is short", async () => {
    // Eight 60-minute tasks against 120 minutes a day inside a three-day window.
    const me = await setup({ tasks: 8, dailyMinutes: 120 });
    setAiProviderForTests(new ScriptedProvider(proposalSteps(0, 30)));
    await request(app).post(`${API}/ai/chat`).set(bearer(me.token))
      .send({ message: "از فردا فقط برای سه روز برنامه‌ام رو بچین" }).expect(200);

    const today = localDate(new Date(), me.timezone);
    const allowed = new Set([1, 2, 3].map((offset) => keyOf(addDays(today, offset))));
    const proposal = await latestProposal(me.user.id);
    expect(blockDays(proposal, me.timezone).every((day) => allowed.has(day))).toBe(true);
  });

  it("asks a question instead of proposing when two durations conflict", async () => {
    const me = await setup();
    setAiProviderForTests(new ScriptedProvider(proposalSteps(0, 30)));
    await request(app).post(`${API}/ai/chat`).set(bearer(me.token))
      .send({ message: "از فردا به مدت ۳ روز یا به مدت ۵ روز بچین" }).expect(200);

    expect(await prisma.schedulePlanProposal.count({ where: { userId: me.user.id } })).toBe(0);
    expect(await prisma.scheduleBlock.count({ where: { userId: me.user.id } })).toBe(0);
  });

  it("rejects a duration that runs past the 30-day horizon before any proposal", async () => {
    const me = await setup();
    setAiProviderForTests(new ScriptedProvider(proposalSteps(0, 30)));
    await request(app).post(`${API}/ai/chat`).set(bearer(me.token))
      .send({ message: "از فردا به مدت 40 روز برنامه‌ام رو بچین" }).expect(200);

    expect(await prisma.schedulePlanProposal.count({ where: { userId: me.user.id } })).toBe(0);
    expect(await prisma.scheduleBlock.count({ where: { userId: me.user.id } })).toBe(0);
  });
});
