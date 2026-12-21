import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearChatRun,
  getChatRunState,
  resetChatRuns,
  startChatRun,
  stopChatRun,
  subscribeChatRun,
  trackedChatRunCount,
} from "@/features/assistant/chat-run-manager";

/** A request whose completion the test controls: no sleeps, only barriers. */
function controlledRequest() {
  let release!: () => void;
  let fail!: (error: Error) => void;
  let capturedSignal: AbortSignal | null = null;
  let emitDelta!: (delta: string) => void;
  const started = new Promise<void>((resolve) => {
    const gate = { resolve };
    void gate;
    resolve();
  });
  const send = vi.fn(({ signal, onDelta }: { signal: AbortSignal; onDelta: (delta: string) => void }) => {
    capturedSignal = signal;
    emitDelta = onDelta;
    return new Promise<void>((resolve, reject) => {
      release = resolve;
      fail = reject;
    });
  });
  return {
    started,
    send,
    get signal() { return capturedSignal; },
    delta: (text: string) => emitDelta(text),
    finish: () => release(),
    reject: (error: Error) => fail(error),
  };
}

const key = "user-1:workspace-1:conversation-1";

afterEach(() => {
  resetChatRuns();
  vi.restoreAllMocks();
});

describe("chat run manager: lifetime is independent of the page", () => {
  it("keeps streaming after every subscriber unsubscribes (navigation away)", async () => {
    const request = controlledRequest();
    expect(startChatRun({ key, prompt: "hello", conversationId: "conversation-1", send: request.send })).toBe(true);

    const unsubscribe = subscribeChatRun(key, () => {});
    expect(getChatRunState(key).active).toBe(true);
    unsubscribe(); // the assistant page unmounts

    request.delta("partial ");
    request.delta("answer");
    expect(request.signal?.aborted).toBe(false);
    expect(getChatRunState(key)).toMatchObject({ active: true, phase: "streaming", answer: "partial answer" });

    request.finish();
    await Promise.resolve();
    await Promise.resolve();
    expect(getChatRunState(key)).toMatchObject({ active: false, phase: "settled", answer: "partial answer" });
    expect(request.send).toHaveBeenCalledTimes(1);
  });

  it("shows the accumulated text and the stop control when the page returns", async () => {
    const request = controlledRequest();
    startChatRun({ key, prompt: "hello", conversationId: "conversation-1", send: request.send });
    request.delta("first half ");

    const seen: Array<{ answer: string; active: boolean }> = [];
    const unsubscribe = subscribeChatRun(key, (state) => seen.push({ answer: state.answer, active: state.active }));
    expect(seen[0]).toEqual({ answer: "first half ", active: true });
    unsubscribe();
  });

  it("rejects a second send while a run is active instead of cancelling the first", () => {
    const request = controlledRequest();
    expect(startChatRun({ key, prompt: "one", conversationId: "conversation-1", send: request.send })).toBe(true);
    const second = vi.fn(async () => {});
    expect(startChatRun({ key, prompt: "two", conversationId: "conversation-1", send: second })).toBe(false);
    expect(second).not.toHaveBeenCalled();
    expect(request.send).toHaveBeenCalledTimes(1);
  });

  it("stops only on an explicit stop and ignores late deltas", () => {
    const request = controlledRequest();
    startChatRun({ key, prompt: "hello", conversationId: "conversation-1", send: request.send });
    request.delta("before stop");
    expect(stopChatRun(key)).toBe(true);
    expect(request.signal?.aborted).toBe(true);
    request.delta("late delta");
    expect(getChatRunState(key)).toMatchObject({ active: false, phase: "stopped", answer: "before stop" });
  });

  it("creates the conversation once and publishes its id without a duplicate request", async () => {
    const createConversation = vi.fn(async () => ({ id: "conversation-9" }));
    const request = controlledRequest();
    startChatRun({ key: "user-1:workspace-1:pending", prompt: "hi", conversationId: null, createConversation, send: request.send });
    await Promise.resolve();
    await Promise.resolve();
    expect(createConversation).toHaveBeenCalledTimes(1);
    expect(getChatRunState("user-1:workspace-1:pending").conversationId).toBe("conversation-9");
    expect(request.send).toHaveBeenCalledTimes(1);
  });

  it("attaches a failure to the same turn and allows an explicit retry", async () => {
    const request = controlledRequest();
    startChatRun({ key, prompt: "hello", conversationId: "conversation-1", send: request.send });
    request.reject(new Error("provider down"));
    await Promise.resolve();
    await Promise.resolve();
    expect(getChatRunState(key)).toMatchObject({ active: false, phase: "failed", feedback: { kind: "error" } });
    clearChatRun(key);
    expect(trackedChatRunCount()).toBe(0);
  });

  it("drops every run when the identity changes", () => {
    const first = controlledRequest();
    const second = controlledRequest();
    startChatRun({ key, prompt: "a", conversationId: "conversation-1", send: first.send });
    startChatRun({ key: "user-2:workspace-2:conversation-2", prompt: "b", conversationId: "conversation-2", send: second.send });
    resetChatRuns();
    expect(first.signal?.aborted).toBe(true);
    expect(second.signal?.aborted).toBe(true);
    expect(trackedChatRunCount()).toBe(0);
    expect(getChatRunState(key)).toMatchObject({ active: false, phase: "idle", answer: "" });
  });
});
