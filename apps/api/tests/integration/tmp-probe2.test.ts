import request from "supertest";
import { afterEach, describe, it } from "vitest";
import type { AiProvider, ConverseRequest, ConverseResult } from "../../src/modules/ai/provider.js";
import { setAiProviderForTests } from "../../src/modules/ai/providers/index.js";
import { API, app, bearer, signUp, useCleanDatabase } from "../helpers.js";

useCleanDatabase();
afterEach(() => setAiProviderForTests(undefined));

class ScriptedProvider implements AiProvider {
  readonly name = "scripted";
  structuredCalls = 0;
  readonly requests: ConverseRequest[] = [];
  constructor(private readonly structured: unknown[] = [], private readonly steps: ConverseResult[] = []) {}
  async generateStructured() { return { value: this.structured[Math.min(this.structuredCalls++, this.structured.length - 1)] }; }
  async converse(request: ConverseRequest) { this.requests.push(request); return this.steps.shift() ?? { text: "done", toolCalls: [] }; }
}
const show = (label: string, r: any, provider: ScriptedProvider) => console.log(label, JSON.stringify({ status: r.status, reply: r.body.data?.reply ?? r.body.error, tools: r.body.data?.toolsUsed, pending: r.body.data?.pendingActions?.map((a: any) => ({ tool: a.tool, args: a.args })), intent: r.body.data?.semanticIntent && { a: r.body.data.semanticIntent.action, d: r.body.data.semanticIntent.domains, op: r.body.data.semanticIntent.operation } }), "REQ", provider.requests.length);

describe("probe2", () => {
  it("task complete", async () => {
    const { token } = await signUp();
    const created = await request(app).post(`${API}/tasks`).set(bearer(token)).send({ title: "Review release checklist" });
    const taskId = created.body.data.id as string;
    const provider = new ScriptedProvider([], [
      { text: "", toolCalls: [{ id: "r1", name: "list_tasks", input: { limit: 10 } }] },
      { text: "", toolCalls: [{ id: "r2", name: "list_my_work_tasks", input: { q: "Review release checklist", limit: 10 } }] },
      { text: "", toolCalls: [{ id: "u1", name: "update_task", input: { taskId, status: "done" } }] },
      { text: "The update is ready for approval.", toolCalls: [] },
    ]);
    setAiProviderForTests(provider);
    const r = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({ message: "تسک من را تکمیل کن: Review release checklist" });
    show("TASKUPDATE", r, provider);
  });

  it("move referenced block", async () => {
    const { token } = await signUp();
    const provider = new ScriptedProvider([], []);
    setAiProviderForTests(provider);
    const first = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({ message: "برای فردا ساعت ۱۷ تا ۱۸ یک تسک با موضوع شیمی ۱۳ بساز" });
    const id = first.body.data.pendingActions[0].id as string;
    await request(app).post(`${API}/ai/actions/${id}/approve`).set(bearer(token));
    const second = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({ conversationId: first.body.data.conversationId, message: "از تقویم حذفش کن بزارش برای پس فردا" });
    show("MOVEREF", second, provider);
  });

  it("same time new title", async () => {
    const { token } = await signUp();
    const provider = new ScriptedProvider([], [{ text: "I cannot add calendar items", toolCalls: [] }]);
    setAiProviderForTests(provider);
    const first = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({ message: "بیا تو تقویم برای فردا ساعت 9 شب تا 10 یک تسک با موضوع فیزیک بزار" });
    show("SAMETIME-1", first, provider);
    const second = await request(app).post(`${API}/ai/chat`).set(bearer(token)).send({ conversationId: first.body.data.conversationId, message: "همین طور برای پس فردا همین ساعت بزار خواب" });
    show("SAMETIME-2", second, provider);
  });
});
