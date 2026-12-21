/**
 * Chat run manager — owns the lifetime of an assistant request.
 *
 * A request must not belong to the page component: leaving the assistant route,
 * switching conversations or remounting the tree can unmount the page while the
 * server is still working. React state cannot survive that, so the run state
 * lives here, in module scope, and the page only subscribes to it.
 *
 * Rules encoded here:
 * - one run per (user, workspace, conversation) key — a second send is rejected
 *   instead of silently cancelling the first;
 * - unmounting never aborts; only an explicit `stop()` does;
 * - the accumulated text survives a remount, so a returning user sees the same
 *   partial answer and the same stop button;
 * - a finished run keeps its result until the page consumes it, and never fires
 *   a second request;
 * - the manager never touches localStorage or any other persistent store, so no
 *   conversation text leaks between users or tabs.
 */

export type ChatRunPhase = "idle" | "preparing" | "streaming" | "settled" | "stopped" | "failed";

export type ChatRunFeedback = {
  kind: "info" | "error";
  message: string;
  retryable?: boolean;
};

export type ChatRunState = {
  /** Null until a brand-new conversation has been created on the server. */
  conversationId: string | null;
  /** True when this run created the conversation it is writing into. */
  createdConversation: boolean;
  phase: ChatRunPhase;
  prompt: string;
  /** Text accumulated from the stream so far; survives navigation. */
  answer: string;
  feedback: ChatRunFeedback | null;
  /** True while the server request is in flight. */
  active: boolean;
};

export type ChatRunStart = {
  key: string;
  prompt: string;
  /** Conversation the run writes into, or null when it must create one. */
  conversationId: string | null;
  createConversation?: () => Promise<{ id: string }>;
  /** Performs the actual request; must not depend on React state. */
  send: (input: { conversationId: string; signal: AbortSignal; onDelta: (delta: string) => void }) => Promise<void>;
  /** Called once after a successful or failed request, never after an explicit stop. */
  onSettled?: (state: ChatRunState) => void;
};

const IDLE: ChatRunState = {
  conversationId: null,
  createdConversation: false,
  phase: "idle",
  prompt: "",
  answer: "",
  feedback: null,
  active: false,
};

type Run = {
  state: ChatRunState;
  controller: AbortController;
  listeners: Set<(state: ChatRunState) => void>;
  start: ChatRunStart;
};

const runs = new Map<string, Run>();

function snapshot(run: Run): ChatRunState {
  return { ...run.state };
}

function emit(run: Run) {
  const value = snapshot(run);
  for (const listener of [...run.listeners]) listener(value);
}

export function subscribeChatRun(key: string, listener: (state: ChatRunState) => void): () => void {
  const run = runs.get(key);
  if (!run) {
    listener({ ...IDLE });
    return () => {};
  }
  run.listeners.add(listener);
  listener(snapshot(run));
  return () => { run.listeners.delete(listener); };
}

export function getChatRunState(key: string): ChatRunState {
  const run = runs.get(key);
  return run ? snapshot(run) : { ...IDLE };
}

export function isChatRunActive(key: string): boolean {
  return runs.get(key)?.state.active ?? false;
}

/**
 * Start a run for `key`. Returns false when a run is already active, so a
 * double send or a remount cannot spawn a duplicate request.
 */
export function startChatRun(input: ChatRunStart): boolean {
  const existing = runs.get(input.key);
  if (existing?.state.active) return false;

  const controller = new AbortController();
  const run: Run = {
    controller,
    listeners: existing?.listeners ?? new Set(),
    start: input,
    state: {
      conversationId: input.conversationId,
      createdConversation: false,
      phase: input.conversationId ? "streaming" : "preparing",
      prompt: input.prompt,
      answer: "",
      feedback: null,
      active: true,
    },
  };
  runs.set(input.key, run);
  emit(run);

  void (async () => {
    try {
      let conversationId = input.conversationId;
      if (!conversationId) {
        if (!input.createConversation) throw new Error("A conversation is required to send this message.");
        const created = await input.createConversation();
        if (controller.signal.aborted) return;
        conversationId = created.id;
        run.state = { ...run.state, conversationId, createdConversation: true, phase: "streaming" };
        emit(run);
      }
      await input.send({
        conversationId,
        signal: controller.signal,
        onDelta: (delta) => {
          if (controller.signal.aborted || !run.state.active) return;
          run.state = { ...run.state, answer: run.state.answer + delta, phase: "streaming" };
          emit(run);
        },
      });
      if (controller.signal.aborted) return;
      run.state = { ...run.state, phase: "settled", active: false, feedback: null };
      emit(run);
      input.onSettled?.(snapshot(run));
    } catch (error) {
      if (controller.signal.aborted) {
        run.state = {
          ...run.state,
          phase: "stopped",
          active: false,
          feedback: { kind: "info", retryable: true, message: "Response stopped." },
        };
        emit(run);
        return;
      }
      run.state = {
        ...run.state,
        phase: "failed",
        active: false,
        feedback: {
          kind: "error",
          retryable: true,
          message: error instanceof Error ? error.message : "The assistant could not complete the reply.",
        },
      };
      emit(run);
      input.onSettled?.(snapshot(run));
    }
  })();

  return true;
}

/** Explicit stop: aborts the request and ignores any late delta. */
export function stopChatRun(key: string): boolean {
  const run = runs.get(key);
  if (!run || !run.state.active) return false;
  run.controller.abort();
  run.state = { ...run.state, active: false, phase: "stopped", feedback: { kind: "info", retryable: true, message: "Response stopped." } };
  emit(run);
  return true;
}

/** Clear a settled run once the page has consumed its result. */
export function clearChatRun(key: string, options: { keepListeners?: boolean } = {}): void {
  const run = runs.get(key);
  if (!run || run.state.active) return;
  if (options.keepListeners) {
    run.state = { ...IDLE };
    run.listeners.clear();
    runs.delete(key);
    return;
  }
  run.state = { ...IDLE };
  emit(run);
  runs.delete(key);
}

/** Abort and drop every run for a workspace — used on logout or identity change. */
export function resetChatRuns(predicate?: (key: string) => boolean): void {
  for (const [key, run] of [...runs]) {
    if (predicate && !predicate(key)) continue;
    run.controller.abort("reset");
    run.state = { ...IDLE };
    runs.delete(key);
  }
}

/** Test helper: the number of runs currently tracked. */
export function trackedChatRunCount(): number {
  return runs.size;
}
