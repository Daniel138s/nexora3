/**
 * Round 6.1.1 — multi-turn continuity on a real conversation address.
 *
 * A subscription made on `u:w:c1` belongs to the conversation, not to one run: the
 * assistant page subscribes once per conversation key, so a second message in the same
 * conversation must reach the same listener without a remount or a resubscribe.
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

const SCOPE = "u:w";
const pending = () => conversationRunKey(SCOPE, null);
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

function flush() {
  return Promise.resolve().then(() => undefined).then(() => undefined).then(() => undefined);
}

function startRun(key: string, prompt: string, conversationId: string | null) {
  const creation = deferred<{ id: string }>();
  const completion = deferred<void>();
  let push: (delta: string) => void = () => {};
  let sending = false;
  const started = startChatRun({
    key,
    prompt,
    conversationId,
    createConversation: conversationId ? undefined : () => creation.promise,
    send: ({ onDelta }) => {
      push = onDelta;
      sending = true;
      return completion.promise;
    },
  });
  return {
    started,
    creation,
    completion,
    get sending() {
      return sending;
    },
    bind: (id: string) => creation.resolve({ id }),
    delta: (chunk: string) => push(chunk),
    settle: () => completion.resolve(),
    fail: (message: string) => completion.reject(new Error(message)),
  };
}

function record(key: string) {
  const states: ChatRunState[] = [];
  const unsubscribe = subscribeChatRun(key, (state) => states.push(state));
  return {
    states,
    get last() {
      return states[states.length - 1] as ChatRunState;
    },
    answers: () => states.map((state) => state.answer),
    unsubscribe,
  };
}

beforeEach(() => {
  resetChatRuns();
  setChatRunIdentity(SCOPE);
});

describe("M1 — real-key subscription survives settle + clear", () => {
  it("delivers a second run to a subscription made during the first run", async () => {
    const first = startRun(pending(), "first", null);
    first.bind("c1");
    await flush();
    first.delta("A1");
    expect(getChatRunState(keyFor("c1")).answer).toBe("A1");

    const seen = record(keyFor("c1"));
    expect(seen.last.answer).toBe("A1");

    first.settle();
    await flush();
    expect(seen.last.phase).toBe("settled");
    clearChatRun(keyFor("c1"));
    expect(seen.last.phase).toBe("idle");

    const second = startRun(keyFor("c1"), "second", "c1");
    await flush();
    second.delta("follow answer");
    expect(seen.last.answer).toBe("follow answer");
    second.settle();
    await flush();
    expect(seen.last.phase).toBe("settled");
    expect(seen.last.answer).toBe("follow answer");
  });
});

describe("M2 — three sequential turns, one persistent subscription", () => {
  it("shows each turn's answer in order", async () => {
    const seen = record(keyFor("c1"));
    for (const [index, answer] of ["one", "two", "three"].entries()) {
      const run = startRun(keyFor("c1"), `turn ${index + 1}`, "c1");
      // eslint-disable-next-line no-await-in-loop
      await flush();
      run.delta(answer);
      expect(seen.last.answer).toBe(answer);
      run.settle();
      // eslint-disable-next-line no-await-in-loop
      await flush();
      expect(seen.last.phase).toBe("settled");
      clearChatRun(keyFor("c1"));
      expect(seen.last.phase).toBe("idle");
    }
    expect(seen.answers()).toContain("three");
  });
});

describe("M3 — second send after a settled run without clear", () => {
  it("resets the listener to the new run's state", async () => {
    const seen = record(keyFor("c1"));
    const first = startRun(keyFor("c1"), "first", "c1");
    await flush();
    first.delta("answer one");
    first.settle();
    await flush();
    expect(seen.last.phase).toBe("settled");

    const second = startRun(keyFor("c1"), "second", "c1");
    await flush();
    expect(seen.last.phase).toBe("streaming");
    expect(seen.last.answer).toBe("");
    second.delta("answer two");
    expect(seen.last.answer).toBe("answer two");
  });
});

describe("M4 — second send after a failed run", () => {
  it("recovers on the same subscription", async () => {
    const seen = record(keyFor("c1"));
    const failed = startRun(keyFor("c1"), "fail", "c1");
    await flush();
    failed.fail("provider down");
    await flush();
    expect(seen.last.phase).toBe("failed");

    const retry = startRun(keyFor("c1"), "retry", "c1");
    await flush();
    retry.delta("recovered");
    expect(seen.last.answer).toBe("recovered");
    expect(seen.last.phase).toBe("streaming");
  });
});

describe("M5 — second send after a stopped run", () => {
  it("keeps the subscription alive after stop", async () => {
    const seen = record(keyFor("c1"));
    const first = startRun(keyFor("c1"), "stop me", "c1");
    await flush();
    first.delta("partial");
    expect(stopChatRun(keyFor("c1"))).toBe(true);
    expect(seen.last.phase).toBe("stopped");

    const second = startRun(keyFor("c1"), "again", "c1");
    await flush();
    second.delta("fresh answer");
    expect(seen.last.answer).toBe("fresh answer");
  });
});

describe("M6 — subscription created before the first real-key send", () => {
  it("receives every later turn", async () => {
    const seen = record(keyFor("c1"));
    expect(seen.last.phase).toBe("idle");
    const first = startRun(keyFor("c1"), "first", "c1");
    await flush();
    first.delta("a1");
    expect(seen.last.answer).toBe("a1");
    first.settle();
    await flush();

    const second = startRun(keyFor("c1"), "second", "c1");
    await flush();
    second.delta("a2");
    expect(seen.last.answer).toBe("a2");
  });
});

describe("M7 — pending subscription follows the bound run", () => {
  it("keeps receiving after the pending address is released", async () => {
    const pendingSeen = record(pending());
    const first = startRun(pending(), "first", null);
    first.bind("c1");
    await flush();
    first.delta("bound");
    expect(pendingSeen.last.answer).toBe("bound");
    expect(pendingSeen.last.conversationId).toBe("c1");
  });
});

describe("M8 — concurrent conversations, multiple turns each", () => {
  it("never crosses notifications between c1 and c2", async () => {
    const one = record(keyFor("c1"));
    const two = record(keyFor("c2"));
    const runOne = startRun(keyFor("c1"), "one", "c1");
    const runTwo = startRun(keyFor("c2"), "two", "c2");
    await flush();
    runOne.delta("c1-a");
    runTwo.delta("c2-a");
    expect(one.last.answer).toBe("c1-a");
    expect(two.last.answer).toBe("c2-a");
    runOne.settle();
    runTwo.settle();
    await flush();

    const secondOne = startRun(keyFor("c1"), "one again", "c1");
    await flush();
    secondOne.delta("c1-b");
    expect(one.last.answer).toBe("c1-b");
    expect(two.last.answer).toBe("c2-a");
    expect(two.last.phase).toBe("settled");
  });
});

describe("M9 — a superseded run cannot publish into the newer turn", () => {
  it("ignores late deltas and a late completion from the stopped run", async () => {
    const seen = record(keyFor("c1"));
    const stale = startRun(keyFor("c1"), "old", "c1");
    await flush();
    stale.delta("old-1");
    expect(seen.last.answer).toBe("old-1");
    expect(stopChatRun(keyFor("c1"))).toBe(true);

    const fresh = startRun(keyFor("c1"), "new", "c1");
    await flush();
    fresh.delta("new-1");
    expect(seen.last.answer).toBe("new-1");
    expect(seen.last.phase).toBe("streaming");

    // The superseded request keeps running in the background: its late callback must
    // neither change the visible answer nor settle the new turn.
    stale.delta("old-2");
    stale.settle();
    await flush();
    expect(seen.last.answer).toBe("new-1");
    expect(seen.last.phase).toBe("streaming");
    expect(getChatRunState(keyFor("c1")).prompt).toBe("new");

    fresh.settle();
    await flush();
    expect(seen.last.phase).toBe("settled");
    expect(seen.last.answer).toBe("new-1");
  });

  it("ignores a late completion from a failed run after a retry started", async () => {
    const seen = record(keyFor("c1"));
    const failed = startRun(keyFor("c1"), "broken", "c1");
    await flush();
    failed.fail("provider down");
    await flush();
    expect(seen.last.phase).toBe("failed");

    const retry = startRun(keyFor("c1"), "retry", "c1");
    await flush();
    retry.delta("recovered");
    expect(seen.last.answer).toBe("recovered");

    failed.settle();
    await flush();
    expect(seen.last.answer).toBe("recovered");
    expect(seen.last.phase).toBe("streaming");
  });
});

describe("M10 — repeated sends do not grow the registry", () => {
  it("keeps one run and one listener per conversation", async () => {
    const seen = record(keyFor("c1"));
    for (let index = 0; index < 5; index += 1) {
      const run = startRun(keyFor("c1"), `turn ${index}`, "c1");
      // eslint-disable-next-line no-await-in-loop
      await flush();
      run.delta(`a${index}`);
      run.settle();
      // eslint-disable-next-line no-await-in-loop
      await flush();
    }
    expect(trackedChatRunCount()).toBe(1);
    expect(trackedChatRunListenerCount()).toBe(1);
    expect(seen.last.phase).toBe("settled");
  });
});

describe("M11 — unsubscribe stops all delivery", () => {
  it("does not notify after unsubscribe", async () => {
    const seen = record(keyFor("c1"));
    seen.unsubscribe();
    const run = startRun(keyFor("c1"), "turn", "c1");
    await flush();
    run.delta("invisible");
    expect(seen.states.length).toBe(1);
    expect(trackedChatRunListenerCount()).toBe(0);
  });
});

describe("M12 — identity reset", () => {
  it("drops old-scope listeners and ignores late callbacks", async () => {
    const seen = record(keyFor("c1"));
    const run = startRun(keyFor("c1"), "turn", "c1");
    await flush();
    run.delta("before reset");
    expect(seen.last.answer).toBe("before reset");

    resetChatRuns();
    const countAfterReset = seen.states.length;
    run.delta("after reset");
    run.settle();
    await flush();
    expect(seen.states.length).toBe(countAfterReset);
    expect(getChatRunState(keyFor("c1")).phase).toBe("idle");
    expect(trackedChatRunCount()).toBe(0);
  });
});
