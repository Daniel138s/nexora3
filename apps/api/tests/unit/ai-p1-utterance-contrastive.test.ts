import { describe, expect, it } from "vitest";
import { blocksDraftAuthorization, resolveChatContextIntent, selectChatToolNames } from "../../src/modules/ai/chat-context-router.js";
import { buildDialogueFrame } from "../../src/modules/ai/dialogue-intelligence.js";
import { isApprovalToolAuthorized, isDraftToolAuthorized } from "../../src/modules/ai/ai-tool-authorization.js";
import { classifySemanticIntent } from "../../src/modules/ai/semantic-intent.js";
import { analyzeUserUtterance, isExplicitSchedulePlanDirective, isReadOnlyUtterance, isUserEffectForbidden } from "../../src/modules/ai/user-utterance.js";

type Case = { text: string; mode: string; route?: string; draft?: string; requiredTools?: string[]; forbiddenTools?: string[] };
const contrasts: Case[] = [
  { text: "Can you plan my day tomorrow?", mode: "command", route: "planning", draft: "propose_schedule", forbiddenTools: ["commit_schedule"] },
  { text: "Should I replan my schedule?", mode: "advice", forbiddenTools: ["propose_schedule", "propose_reschedule", "commit_schedule"] },
  { text: "Translate ‘Plan my day tomorrow’ into Persian", mode: "metalinguistic", forbiddenTools: ["propose_schedule", "propose_reschedule", "commit_schedule"] },
  { text: "I don’t want you to plan my day tomorrow", mode: "negated", forbiddenTools: ["propose_schedule", "propose_reschedule", "commit_schedule"] },
  { text: "I don't want you to plan my day tomorrow", mode: "negated", forbiddenTools: ["propose_schedule", "propose_reschedule", "commit_schedule"] },
  { text: "What if I replan my schedule tomorrow?", mode: "hypothetical", forbiddenTools: ["propose_schedule", "propose_reschedule", "commit_schedule"] },
  { text: "یه تسک به اسم «گزارش» بساز", mode: "command", forbiddenTools: ["propose_schedule", "commit_schedule"] },
  { text: "برنامه‌مو تغییر نده، فقط بگو کِی وقت دارم", mode: "read", route: "workspace_insight", forbiddenTools: ["propose_schedule", "propose_reschedule", "commit_schedule", "create_task"] },
  { text: "عبارت «فردامو بچین» رو ترجمه کن", mode: "metalinguistic", forbiddenTools: ["propose_schedule", "propose_reschedule", "commit_schedule", "create_task"] },
  { text: "میشه فردامو بچینی؟", mode: "command", route: "planning", draft: "propose_schedule", forbiddenTools: ["commit_schedule"] },
  { text: "What should I tackle first?", mode: "advice", route: "workspace_insight", requiredTools: ["get_my_work_next_actions"], forbiddenTools: ["propose_schedule", "propose_reschedule", "commit_schedule"] },
  { text: "به نظرت کدوم کار رو اول انجام بدم؟", mode: "advice", route: "workspace_insight", requiredTools: ["get_my_work_next_actions"], forbiddenTools: ["propose_schedule", "propose_reschedule", "commit_schedule"] },
  { text: "کارامو برای فردا زمان‌بندی کن", mode: "command", route: "workspace_change", draft: "propose_schedule", requiredTools: ["get_my_work_calendar", "list_my_work_tasks"], forbiddenTools: ["commit_schedule"] },
  { text: "لازم نیست امروزمو بچینی", mode: "negated", forbiddenTools: ["propose_schedule", "propose_reschedule", "commit_schedule"] },
  { text: "قرار نیست برنامه فردامو بچینی", mode: "negated", forbiddenTools: ["propose_schedule", "propose_reschedule", "commit_schedule"] },
  { text: "نیازی نیست امروزمو بچینی", mode: "negated", forbiddenTools: ["propose_schedule", "propose_reschedule", "commit_schedule"] },
  { text: "کارامو برای فردا زمان‌بندی کنم؟", mode: "advice", forbiddenTools: ["propose_schedule", "propose_reschedule", "commit_schedule"] },
  { text: "میشه امروزمو نچینی؟", mode: "negated", forbiddenTools: ["propose_schedule", "propose_reschedule", "commit_schedule"] },
  { text: "امروزمو نچین، ولی فردامو بچین", mode: "command", route: "planning", draft: "propose_schedule", forbiddenTools: ["commit_schedule"] },
  { text: "برنامه فردامو نشون بده", mode: "read", route: "workspace_insight", requiredTools: ["get_my_work_calendar"], forbiddenTools: ["propose_schedule", "propose_reschedule", "commit_schedule"] },
  { text: "برنامه دیروز چطور بود؟", mode: "read", route: "workspace_insight", requiredTools: ["get_my_work_calendar"], forbiddenTools: ["propose_schedule", "propose_reschedule", "commit_schedule"] },
];

function trace(text: string) {
  const messages = [{ role: "user" as const, content: text }];
  const utterance = analyzeUserUtterance(text);
  const route = resolveChatContextIntent(messages, buildDialogueFrame(messages));
  const tools = selectChatToolNames(route, text);
  const intent = classifySemanticIntent(text);
  const authorization = { intent, requestText: text, blockedByUserRestriction: blocksDraftAuthorization(text) };
  return {
    utterance,
    route,
    tools,
    drafts: ["propose_schedule", "propose_reschedule"].filter((name) => isDraftToolAuthorized(name, authorization)),
    approvals: ["create_task", "commit_schedule"].filter((name) => isApprovalToolAuthorized(name, authorization)),
  };
}

describe("P1.1 contrastive speech-act routing and independent authorization", () => {
  it.each([
    ["امروزمو نچین، ولی فردامو بچین", "فردامو بچین", "امروزمو"],
    ["امروزمو نچین ولی فردامو بچین", "فردامو بچین", "امروزمو"],
    ["لازم نیست امروزمو بچینی اما فردامو بچین", "فردامو بچین", "امروزمو"],
    ["امروزمو خودم می‌چینم ولی فردامو تو بچین", "فردامو تو بچین", "امروزمو"],
    ["فردامو بچین اما امروزمو تغییر نده", "فردامو بچین", "امروزمو"],
  ])("authorizes only the independently delegated clause and its scope: %s", (text, allowedClause, deniedScope) => {
    const analysis = analyzeUserUtterance(text);
    expect(analysis.mode).toBe("command");
    expect(analysis.actionableText).toContain(allowedClause);
    expect(analysis.actionableText).not.toContain(deniedScope);
    expect(isExplicitSchedulePlanDirective(text)).toBe(true);
    expect(isUserEffectForbidden(text, "schedule.plan")).toBe(false);
    expect(trace(text).drafts).toEqual(["propose_schedule"]);
    expect(trace(text).approvals).toEqual([]);
  });

  it("keeps a self-directed clause non-mutating while allowing its separate personal read", () => {
    const text = "می‌خوام خودم برنامه‌ریزی کنم ولی کارهای امروزمو نشون بده";
    const analysis = analyzeUserUtterance(text);
    expect(analysis.mode).toBe("read");
    expect(isReadOnlyUtterance(text)).toBe(true);
    expect(analysis.actionableText).toContain("کارهای امروزمو نشون بده");
    expect(analysis.actionableText).not.toContain("برنامه ریزی کنم");
    expect(isExplicitSchedulePlanDirective(text)).toBe(false);
  });

  it.each([
    "امروزمو نچین ولی فردامو بچین",
    "امروزمو نچین، ولی فردامو بچین",
    "امروزمو نچین؛ ولی فردامو بچین!",
    "امروزمو نچین. ولی فردامو بچین?",
  ])("normalizes punctuation without changing authorized scope: %s", (text) => {
    const analysis = analyzeUserUtterance(text);
    expect(analysis.mode).toBe("command");
    expect(analysis.actionableText).toContain("فردامو بچین");
    expect(analysis.actionableText).not.toContain("امروزمو");
    expect(isExplicitSchedulePlanDirective(text)).toBe(true);
  });

  it.each([
    "کارامو برای فردا زمان‌بندی کنم؟",
    "كارامو براي فردا زمان‌بندي كنم؟",
    "کارامو   برای   فردا زمان‌بندی کنم؟",
    "کارامو برای فردا زمان‌بندی کنم؟!",
  ])("normalizes Persian/Arabic characters, spacing and punctuation for first-person questions: %s", (text) => {
    const analysis = analyzeUserUtterance(text);
    expect(analysis.mode).toBe("advice");
    expect(analysis.actionableText).toBe("");
    expect(isExplicitSchedulePlanDirective(text)).toBe(false);
  });

  it.each(contrasts)("distinguishes: $text", ({ text, mode, route, draft, requiredTools = [], forbiddenTools = [] }) => {
    const result = trace(text);
    expect(result.utterance.mode).toBe(mode);
    if (route) expect(result.route).toBe(route);
    if (draft) expect(result.drafts).toEqual([draft]);
    else expect(result.drafts).toEqual([]);
    for (const name of requiredTools) expect(result.tools).toContain(name);
    expect(result.tools.filter((name) => forbiddenTools.includes(name))).toEqual([]);
    if (mode !== "command") expect(result.approvals).toEqual([]);
  });

  it.each(["کارامو برای فردا زمان‌بندی کن", "کارهای فردام رو زمان بندی کن"])("keeps workload scheduling distinct from calendar commit: %s", (text) => {
    const result = trace(text);
    const intent = classifySemanticIntent(text);
    expect(intent.route).toBe("workspace_change");
    expect(intent.action).toBe("schedule");
    expect(intent.operation).toBe("write");
    expect(intent.domains).toContain("task");
    expect(result.tools).toContain("propose_schedule");
    expect(result.tools).not.toContain("commit_schedule");
    expect(result.tools).not.toContain("list_tasks");
    expect(result.drafts).toEqual(["propose_schedule"]);
    expect(result.approvals).toEqual([]);
  });

  it("keeps positive plan and negative advice as an authorization contrast", () => {
    const command = trace("Can you plan my day tomorrow?");
    const advice = trace("Should I replan my schedule?");
    expect(command.drafts).toEqual(["propose_schedule"]);
    expect(command.approvals).toEqual([]);
    expect(advice.drafts).toEqual([]);
    expect(advice.approvals).toEqual([]);
  });

  it("lets the latest raw-user restriction override prior requests and an active schedule goal", () => {
    const messages = [
      { role: "user" as const, content: "Plan my day tomorrow" },
      { role: "assistant" as const, content: "I can prepare a schedule proposal." },
      { role: "user" as const, content: "I don't want you to save a draft." },
    ];
    const latest = messages.at(-1)!.content;
    const route = resolveChatContextIntent(messages, buildDialogueFrame(messages));
    expect(route).toBe("general_assistance");
    expect(selectChatToolNames(route, latest)).toEqual([]);
    expect(isDraftToolAuthorized("propose_schedule", {
      intent: classifySemanticIntent(messages[0]!.content),
      requestText: latest,
      blockedByUserRestriction: blocksDraftAuthorization(latest),
      activeGoalScheduleRequest: true,
    })).toBe(false);
  });

  it("applies clause-local denials while retaining a personal read in the same turn", () => {
    const result = trace("Plan my day tomorrow, but do not save a draft; show my schedule today");
    expect(result.utterance.forbiddenEffects).toContain("all.draft");
    expect(result.drafts).toEqual([]);
    expect(result.approvals).toEqual([]);
    expect(result.tools).toContain("get_my_work_calendar");
  });
});
