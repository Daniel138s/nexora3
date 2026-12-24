import request from "supertest";
import { describe, expect, it } from "vitest";
import { MockProvider } from "../../src/modules/ai/providers/mock.provider.js";
import { prisma } from "../../src/infrastructure/prisma.js";
import { normalizeDialogueText } from "../../src/modules/ai/dialogue-intelligence.js";
import { API, app, bearer, signUp, useCleanDatabase } from "../helpers.js";
import { createScriptedConversationProvider, replayConversation } from "../fixtures/conversation-replay.js";

useCleanDatabase();

const fixedNow = new Date("2026-12-19T08:30:00.000Z");
const requestedStart = new Date("2026-12-26T04:30:00.000Z"); // 08:00 Asia/Tehran
const requestedEnd = new Date("2026-12-26T06:30:00.000Z"); // 10:00 Asia/Tehran

function providerForExplicitCalendarEvent() {
  return createScriptedConversationProvider((request, turnIndex) => {
    const last = request.messages.at(-1);
    if (turnIndex === 0 && last?.role === "user" && last.text.includes("جلسه") && last.text.includes("صبح")
      && request.tools.some((tool) => tool.name === "commit_schedule")) {
      return {
        text: "",
        toolCalls: [{
          id: "explicit-calendar-call",
          name: "commit_schedule",
          input: {
            workspaceTarget: "personal",
            blocks: [{ title: "جلسه", startsAt: requestedStart.toISOString(), endsAt: requestedEnd.toISOString() }],
          },
        }],
      };
    }
    if (last?.role === "tool") return { text: "درخواست برای تأیید آماده است.", toolCalls: [] };
    return { text: "برای ثبت، اقدام را در بررسی تغییرات تأیید کن.", toolCalls: [] };
  }, new MockProvider());
}

function providerForCalendarReplay() {
  return createScriptedConversationProvider((request, turnIndex) => {
    const last = request.messages.at(-1);
    const hasCommitTool = request.tools.some((tool) => tool.name === "commit_schedule");
    if (turnIndex === 1 && last?.role === "user" && last.text.trim() === "صبح" && hasCommitTool) {
      return {
        text: "",
        toolCalls: [{
          id: `calendar-call-${turnIndex}`,
          name: "commit_schedule",
          input: {
            workspaceTarget: "personal",
            blocks: [{ title: "جلسه", startsAt: requestedStart.toISOString(), endsAt: requestedEnd.toISOString() }],
          },
        }],
      };
    }
    if (last?.role === "tool") return { text: "درخواست آمادهٔ بررسی و تأیید است.", toolCalls: [] };
    return { text: "برای تکمیل درخواست، فقط بازهٔ زمانی را مشخص کن.", toolCalls: [] };
  }, new MockProvider());
}

describe("deterministic conversation replay against persisted chat and approval services", () => {
  it("preserves the Saturday event across a morning clarification, then persists exactly once only after approval", async () => {
    const { user, token } = await signUp({ timezone: "Asia/Tehran" });
    const workspace = await prisma.workspace.findFirstOrThrow({ where: { ownerId: user.id, type: "personal" } });
    const provider = providerForCalendarReplay();
    const replay = await replayConversation({
      userId: user.id,
      workspaceId: workspace.id,
      turns: ["شنبه هفته دیگه ساعت ۸ تا ۱۰ جلسه دارم بذارش تو برنامم", "صبح"],
      now: fixedNow,
      provider,
    });

    expect(replay.turns).toHaveLength(2);
    const firstReply = normalizeDialogueText(replay.turns[0]!.response.reply);
    expect(firstReply).toContain("صبح");
    expect(firstReply).toMatch(/بعدازظهر|شب/u);
    expect(replay.turns[0]!.response.pendingActions).toHaveLength(0);
    expect(replay.turns[0]!.evidence.timezone).toBe("Asia/Tehran");
    expect(replay.turns[0]!.evidence.serverLocalDate).toBe("2026-12-19");
    expect(replay.turns[1]!.evidence.conversationId).toBe(replay.turns[0]!.evidence.conversationId);
    expect(replay.turns[1]!.evidence.activeRequestIdentifier).not.toBeNull();
    expect(replay.turns[1]!.response.toolsUsed).toContain("commit_schedule");
    expect(replay.turns[1]!.response.pendingActions).toHaveLength(1);
    expect(await prisma.scheduleBlock.count({ where: { userId: user.id } })).toBe(0);

    for (const observed of replay.observedUserMessages) {
      if (observed.turnIndex === 0) expect(observed.messages.join("\n")).not.toContain("صبح");
      if (observed.turnIndex === 1) expect(observed.messages.join("\n")).toContain("صبح");
    }
    expect(replay.observedUserMessages.every((observed) => observed.turnIndex >= 0 && observed.turnIndex < 2)).toBe(true);

    const pending = await prisma.aiPendingAction.findFirstOrThrow({ where: { userId: user.id, workspaceId: workspace.id, tool: "commit_schedule", status: "pending" } });
    expect(pending.args).toMatchObject({ blocks: [{ title: "جلسه" }] });
    const persistedBeforeApproval = await prisma.scheduleBlock.count({ where: { userId: user.id, workspaceId: workspace.id } });
    expect(persistedBeforeApproval).toBe(0);

    const approvalRequests = await Promise.all([
      request(app).post(`${API}/ai/actions/${pending.id}/approve`).set(bearer(token)).set("x-workspace-id", workspace.id).send({}),
      request(app).post(`${API}/ai/actions/${pending.id}/approve`).set(bearer(token)).set("x-workspace-id", workspace.id).send({}),
    ]);
    expect(approvalRequests.filter((response) => response.status === 200)).toHaveLength(1);
    expect(approvalRequests.filter((response) => response.status === 409)).toHaveLength(1);

    const finalBlocks = await prisma.scheduleBlock.findMany({ where: { userId: user.id, workspaceId: workspace.id, status: "planned" } });
    expect(finalBlocks).toHaveLength(1);
    expect(finalBlocks[0]).toMatchObject({ title: "جلسه", startsAt: requestedStart, endsAt: requestedEnd, lockedByUser: false });
    expect(await prisma.aiPendingAction.findUniqueOrThrow({ where: { id: pending.id } })).toMatchObject({ status: "executed" });
    expect(await prisma.scheduleBlock.count({ where: { userId: user.id, workspaceId: workspace.id, startsAt: requestedStart, endsAt: requestedEnd } })).toBe(1);
  }, 20_000);

  it("does not report success when real persistence disagrees with the approved calendar range", async () => {
    const { user, token } = await signUp({ timezone: "Asia/Tehran" });
    const workspace = await prisma.workspace.findFirstOrThrow({ where: { ownerId: user.id, type: "personal" } });
    const replay = await replayConversation({
      userId: user.id,
      workspaceId: workspace.id,
      turns: ["شنبه هفته دیگه ساعت ۸ تا ۱۰ صبح جلسه دارم بذارش تو برنامم"],
      now: fixedNow,
      provider: providerForExplicitCalendarEvent(),
    });
    expect(replay.turns[0]!.response.pendingActions).toHaveLength(1);
    const pending = await prisma.aiPendingAction.findFirstOrThrow({ where: { userId: user.id, tool: "commit_schedule", status: "pending" } });

    await prisma.$executeRaw`CREATE OR REPLACE FUNCTION public.vitest_adjust_schedule_block_start() RETURNS trigger AS $$ BEGIN NEW."startsAt" = NEW."startsAt" + INTERVAL '5 minutes'; RETURN NEW; END; $$ LANGUAGE plpgsql`;
    await prisma.$executeRaw`CREATE TRIGGER vitest_adjust_schedule_block_start BEFORE INSERT ON "ScheduleBlock" FOR EACH ROW EXECUTE FUNCTION public.vitest_adjust_schedule_block_start()`;
    let approvalStatus = 0;
    try {
      const response = await request(app)
        .post(`${API}/ai/actions/${pending.id}/approve`)
        .set(bearer(token))
        .set("x-workspace-id", workspace.id)
        .send({});
      approvalStatus = response.status;
      expect(response.status).not.toBe(200);
    } finally {
      await prisma.$executeRaw`DROP TRIGGER IF EXISTS vitest_adjust_schedule_block_start ON "ScheduleBlock"`;
      await prisma.$executeRaw`DROP FUNCTION IF EXISTS public.vitest_adjust_schedule_block_start()`;
    }

    expect(approvalStatus).toBe(500);
    expect(await prisma.aiPendingAction.findUniqueOrThrow({ where: { id: pending.id } })).toMatchObject({ status: "failed", result: { code: "ACTION_RESULT_UNVERIFIED" } });
    const persisted = await prisma.scheduleBlock.findMany({ where: { userId: user.id, workspaceId: workspace.id, status: "planned" } });
    expect(persisted).toHaveLength(1);
    expect(persisted[0]!.startsAt.getTime()).not.toBe(requestedStart.getTime());
  }, 20_000);

  it("does not bind a standalone day-part answer to a previous user's conversation", async () => {
    const { user } = await signUp({ timezone: "Asia/Tehran" });
    const workspace = await prisma.workspace.findFirstOrThrow({ where: { ownerId: user.id, type: "personal" } });
    const replay = await replayConversation({
      userId: user.id,
      workspaceId: workspace.id,
      turns: ["صبح"],
      now: fixedNow,
      provider: providerForCalendarReplay(),
    });
    expect(replay.turns).toHaveLength(1);
    expect(replay.turns[0]!.response.pendingActions).toHaveLength(0);
    expect(replay.turns[0]!.response.toolsUsed).not.toContain("commit_schedule");
    expect(await prisma.scheduleBlock.count({ where: { userId: user.id } })).toBe(0);
  }, 20_000);
});
