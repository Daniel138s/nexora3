/**
 * Round 5 regression coverage for the run identity lifecycle: a pending slot must
 * not stay reserved after the conversation id is known.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getChatRunState,
  resetChatRuns,
  startChatRun,
  stopChatRun,
  subscribeChatRun,
  trackedChatRunCount,
} from "@/features/assistant/chat-run-manager";

afterEach(() => resetChatRuns());

function controlled() {
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => { release = resolve; });
  let abortSignal: AbortSignal | null = null;
  let emit!: (delta: string) => void;
  const send = vi.fn(async ({ signal, onDelta }: { signal: AbortSignal; onDelta: (delta: string) => void }) => {
    abortSignal = signal;
    emit = onDelta;
    await waiting;
  });
  return { send, delta: (text: string) => emit(text), finish: () => release(), get signal() { return abortSignal; } };
}

const tick = async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); };

describe("pending -> real conversation identity lifecycle", () => {
  it("releases the pending slot so a second new conversation can start while the first still streams", async () => {
    const first = controlled();
    expect(startChatRun({
      key: "u:w:pending",
      prompt: "first",
      conversationId: null,
      createConversation: async () => ({ id: "c1" }),
      send: first.send,
    })).toBe(true);
    await tick();
    expect(getChatRunState("u:w:c1")).toMatchObject({ active: true, conversationId: "c1" });

    const second = controlled();
    expect(startChatRun({
      key: "u:w:pending",
      prompt: "second",
      conversationId: null,
      createConversation: async () => ({ id: "c2" }),
      send: second.send,
    })).toBe(true);
    await tick();

    expect(getChatRunState("u:w:c1").active).toBe(true);
    expect(getChatRunState("u:w:c2").active).toBe(true);
    expect(trackedChatRunCount()).toBe(2);

    expect(stopChatRun("u:w:c2")).toBe(true);
    expect(getChatRunState("u:w:c2").active).toBe(false);
    expect(getChatRunState("u:w:c1").active).toBe(true);
    expect(first.signal?.aborted).toBe(false);
    expect(second.signal?.aborted).toBe(true);
  });

  it("keeps a subscription made on the pending key alive across the identity transfer", async () => {
    const first = controlled();
    const seen: Array<{ answer: string; conversationId: string | null }> = [];
    const off = subscribeChatRun("u:w:pending", (state) => seen.push({ answer: state.answer, conversationId: state.conversationId }));
    startChatRun({
      key: "u:w:pending",
      prompt: "first",
      conversationId: null,
      createConversation: async () => ({ id: "c1" }),
      send: first.send,
    });
    await tick();
    first.delta("partial");
    expect(seen.at(-1)).toMatchObject({ answer: "partial", conversationId: "c1" });
    off();
  });

  it("keeps conversation B's text when conversation A completes", async () => {
    const a = controlled();
    const b = controlled();
    startChatRun({ key: "u:w:a", prompt: "A", conversationId: "a", send: a.send });
    startChatRun({ key: "u:w:b", prompt: "B", conversationId: "b", send: b.send });
    a.delta("A1");
    b.delta("B1");
    a.finish();
    await tick();
    expect(getChatRunState("u:w:a").phase).toBe("settled");
    expect(getChatRunState("u:w:b")).toMatchObject({ phase: "streaming", answer: "B1", active: true });
    b.finish();
    await tick();
    expect(getChatRunState("u:w:b").phase).toBe("settled");
    expect(getChatRunState("u:w:a").answer).toBe("A1");
  });

  it("does not attach a new pending request to a run created earlier", async () => {
    const first = controlled();
    startChatRun({ key: "u:w:pending", prompt: "first", conversationId: null, createConversation: async () => ({ id: "c1" }), send: first.send });
    await tick();
    const second = controlled();
    startChatRun({ key: "u:w:pending", prompt: "second", conversationId: null, createConversation: async () => ({ id: "c2" }), send: second.send });
    await tick();
    second.delta("only B");
    expect(getChatRunState("u:w:c2").answer).toBe("only B");
    expect(getChatRunState("u:w:c1").answer).toBe("");
  });
});
