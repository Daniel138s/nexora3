/**
 * Round 6.1 — run identity and subscription isolation.
 *
 * A pending key is a temporary address, not a broadcast channel: once a run has
 * received its real conversation id, that address must stop answering for it and
 * must never feed a fresh New Chat context with a historical run's state.
 */
import { beforeEach, describe, expect, it } from "vitest";
import {
  clearChatRun,
  conversationRunKey,
  getChatRunState,
  resetChatRuns,
  setChatRunIdentity,
  startChatRun,
  stopChatRun,
  subscribeChatRun,
  trackedChatRunCount,
  trackedChatRunListenerCount,
  type ChatRunState,
} from "../src/features/assistant/chat-run-manager";

const SCOPE = "u1:w1";
const pendingKey = () => conversationRunKey(SCOPE, null);
const keyFor = (id: string) => conversationRunKey(SCOPE, id);

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

type Harness = ReturnType<typeof startControllableRun>;

function startControllableRun(prompt: string, conversationId: string | null) {
  const creation = deferred<{ id: string }>();
  const completion = deferred<void>();
  const deltas: string[] = [];
  let push: (delta: string) => void = () => {};
  const started = startChatRun({
    key: pendingKey(),
    prompt,
    conversationId,
    createConversation: conversationId ? undefined : () => creation.promise,
    send: async ({ onDelta }) => {
      push = onDelta;
      await completion.promise;
    },
  });
  return {
    started,
    creation,
    completion,
    deltas,
    delta: (chunk: string) => {
      deltas.push(chunk);
      push(chunk);
    },
    finish: () => completion.resolve(),
    fail: (message: string) => completion.reject(new Error(message)),
  };
}

/** Flush the microtask queue so a resolved creation promise can bind. */
function flush() {
  return Promise.resolve()
    .then(() => undefined)
    .then(() => undefined)
    .then(() => undefined);
}

function record(key: string) {
  const states: ChatRunState[] = [];
  const unsubscribe = subscribeChatRun(key, (state) => states.push(state));
  return {
    states,
    get last() {
      return states[states.length - 1] as ChatRunState;
    },
    unsubscribe,
  };
}

beforeEach(() => {
  resetChatRuns();
  setChatRunIdentity(SCOPE);
});

describe("round 6.1 — released pending address", () => {
  it("does not serve a historical run to a fresh subscriber", async () => {
    const runA = startControllableRun("A", null);
    expect(runA.started).toBe(true);
    runA.creation.resolve({ id: "c1" });
    await flush();
    runA.delta("A1");
    expect(getChatRunState(keyFor("c1")).answer).toBe("A1");

    // A fresh New Chat subscription on the same legacy pending address.
    const fresh = record(pendingKey());
    expect(fresh.last.phase).toBe("idle");
    expect(fresh.last.answer).toBe("");

    // A late delta from the released run must not reach it.
    runA.delta("A2");
    expect(fresh.states.some((state) => state.answer.includes("A1") || state.answer.includes("A2"))).toBe(false);
  });

  it("starts B on the released pending key while A is still streaming", async () => {
    const runA = startControllableRun("A", null);
    runA.creation.resolve({ id: "c1" });
    await flush();
    runA.delta("A1");
    const fresh = record(pendingKey());

    const runB = startControllableRun("B", null);
    expect(runB.started).toBe(true);
    expect(trackedChatRunCount()).toBe(2);

    // A late delta from the released run while B is preparing.
    runA.delta("A2");
    expect(fresh.last.answer).toBe("");

    runB.creation.resolve({ id: "c2" });
    await flush();
    runB.delta("B1");
    expect(fresh.last.answer).toBe("B1");
    // Pending lookup after B binds must never resolve to A's conversation.
    expect(getChatRunState(pendingKey()).conversationId).toBeNull();
    expect(getChatRunState(keyFor("c2")).answer).toBe("B1");
    expect(getChatRunState(keyFor("c1")).answer).toBe("A1A2");
  });

  it("keeps A's own subscription alive across the pending→real transition", async () => {
    const before = record(pendingKey());
    const runA = startControllableRun("A", null);
    runA.creation.resolve({ id: "c1" });
    await flush();
    runA.delta("A1");
    expect(before.last.answer).toBe("A1");
    expect(before.last.conversationId).toBe("c1");
  });

  it("settles independently: B finishes before A, then A finishes", async () => {
    const runA = startControllableRun("A", null);
    runA.creation.resolve({ id: "c1" });
    await flush();
    const runB = startControllableRun("B", null);
    runB.creation.resolve({ id: "c2" });
    await flush();

    runB.finish();
    await flush();
    expect(getChatRunState(keyFor("c2")).phase).toBe("settled");
    expect(getChatRunState(keyFor("c1")).phase).toBe("streaming");
    expect(getChatRunState(keyFor("c1")).active).toBe(true);

    runA.finish();
    await flush();
    expect(getChatRunState(keyFor("c1")).phase).toBe("settled");
    expect(getChatRunState(keyFor("c2")).phase).toBe("settled");
  });

  it("stops only B while A keeps streaming", async () => {
    const runA = startControllableRun("A", null);
    runA.creation.resolve({ id: "c1" });
    await flush();
    const runB = startControllableRun("B", null);
    runB.creation.resolve({ id: "c2" });
    await flush();

    expect(stopChatRun(keyFor("c2"))).toBe(true);
    expect(getChatRunState(keyFor("c2")).phase).toBe("stopped");
    expect(getChatRunState(keyFor("c1")).active).toBe(true);

    runA.delta("A3");
    expect(getChatRunState(keyFor("c1")).answer).toBe("A3");
  });

  it("clears B without losing A", async () => {
    const runA = startControllableRun("A", null);
    runA.creation.resolve({ id: "c1" });
    await flush();
    const runB = startControllableRun("B", null);
    runB.creation.resolve({ id: "c2" });
    await flush();
    runB.finish();
    await flush();

    clearChatRun(keyFor("c2"));
    expect(getChatRunState(keyFor("c2")).phase).toBe("idle");
    expect(getChatRunState(keyFor("c1")).active).toBe(true);
    runA.delta("A4");
    expect(getChatRunState(keyFor("c1")).answer).toBe("A4");
  });

  it("supports three consecutive new conversations", async () => {
    const runs: Harness[] = [];
    for (let index = 0; index < 3; index += 1) {
      const run = startControllableRun(String.fromCharCode(65 + index), null);
      expect(run.started).toBe(true);
      run.creation.resolve({ id: `c${index + 1}` });
      // eslint-disable-next-line no-await-in-loop
      await flush();
      runs.push(run);
    }
    runs.forEach((run, index) => run.delta(`R${index + 1}`));

    expect(getChatRunState(keyFor("c1")).answer).toBe("R1");
    expect(getChatRunState(keyFor("c2")).answer).toBe("R2");
    expect(getChatRunState(keyFor("c3")).answer).toBe("R3");
    expect(getChatRunState(pendingKey()).phase).toBe("idle");
  });

  it("resets scope during a pending creation without leaking it later", async () => {
    const runA = startControllableRun("A", null);
    resetChatRuns();
    runA.creation.resolve({ id: "c1" });
    await flush();
    expect(getChatRunState(keyFor("c1")).phase).toBe("idle");
    runA.delta("late");
    expect(getChatRunState(keyFor("c1")).answer).toBe("");
    expect(trackedChatRunCount()).toBe(0);
  });

  it("cleans up listeners on unsubscribe", () => {
    const before = trackedChatRunListenerCount();
    const one = record(pendingKey());
    const two = record(keyFor("c9"));
    expect(trackedChatRunListenerCount()).toBe(before + 2);
    one.unsubscribe();
    two.unsubscribe();
    expect(trackedChatRunListenerCount()).toBe(before);
  });

  it("still rejects a duplicate send for the owner address", async () => {
    const runA = startControllableRun("A", "c1");
    const duplicate = startChatRun({ key: pendingKey(), prompt: "again", conversationId: null, send: async () => {} });
    expect(runA.started).toBe(true);
    expect(duplicate).toBe(false);
    runA.finish();
    await flush();
  });
});
