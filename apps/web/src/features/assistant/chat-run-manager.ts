/**
 * Chat run manager — owns the lifetime of an assistant request.
 *
 * A request must not belong to the page component: leaving the assistant route,
 * switching conversations or remounting the tree can unmount the page while the
 * server is still working. React state cannot survive that, so the run state
 * lives here, in module scope, and the page only subscribes to it.
 *
 * Key contract: a key is `<scope>:<conversationId>`, or `<scope>:pending` while a
 * brand-new conversation has not been created yet. `<scope>` identifies the user
 * and the workspace (`<userId>:<workspaceId>`), so two users or two workspaces can
 * never address the same run.
 *
 * Rules encoded here:
 * - one run per key — a second send is rejected instead of silently cancelling
 *   the first;
 * - a subscription is valid before the run exists and survives StrictMode
 *   double-subscribe/unsubscribe, so a page that mounts first still sees the
 *   first delta;
 * - a run that creates its own conversation becomes reachable under the real
 *   conversation key (alias), so the page and Stop work as soon as the id is
 *   known — the pending key never leaks into the UI;
 * - unmounting never aborts; only an explicit `stopChatRun()` does;
 * - the accumulated text survives a remount, so a returning user sees the same
 *   partial answer and the same stop button;
 * - a finished run keeps its result until the page consumes it, and never fires
 *   a second request;
 * - the manager never touches localStorage or any other persistent store, so no
 *   conversation text leaks between users, workspaces or tabs.
 */

export type ChatRunPhase = "idle" | "preparing" | "streaming" | "settled" | "stopped" | "failed";

export type ChatRunFeedback = {
  kind: "info" | "error";
  message: string;
  retryable?: boolean;
  /** Machine-readable reason so the page can localise without parsing prose. */
  reason?: "stopped" | "failed";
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

type Listener = (state: ChatRunState) => void;

type Run = {
  state: ChatRunState;
  controller: AbortController;
  /** Key the run was started with; its hub always keeps receiving this run. */
  originKey: string;
  /** Keys that currently resolve to this run (the real conversation id after transfer). */
  aliases: Set<string>;
  start: ChatRunStart;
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

/** Every live run, independent of how it is addressed. */
const registry = new Set<Run>();
/** key → run: the origin key until the pending slot is released, then the real id. */
const index = new Map<string, Run>();
/** Subscriptions live apart from runs so they survive before the first send. */
const hubs = new Map<string, Set<Listener>>();
/** The identity that currently owns the registry, set by the authenticated shell. */
let currentScope: string | null = null;

function snapshot(run: Run): ChatRunState {
  return { ...run.state };
}

function listenersFor(run: Run): Set<Listener> {
  const listeners = new Set<Listener>();
  // The origin hub is always included, so a subscription made on the pending key
  // keeps receiving the run after its real conversation id takes over.
  for (const listener of hubs.get(run.originKey) ?? []) listeners.add(listener);
  for (const alias of run.aliases) {
    for (const listener of hubs.get(alias) ?? []) listeners.add(listener);
  }
  return listeners;
}

/** Synchronous fan-out: a delta is visible to every subscriber in the same tick. */
function emit(run: Run) {
  for (const listener of listenersFor(run)) listener(snapshot(run));
}

/** Strict index lookup: only an owning run answers a key (used to gate a new send). */
function resolve(key: string): Run | undefined {
  return index.get(key);
}

/**
 * Lookup for read paths: the key may have been released when a pending run moved to
 * its real conversation id, but the run still owns that origin and its subscribers
 * must keep seeing it.
 */
function resolveForRead(key: string): Run | undefined {
  const direct = index.get(key);
  if (direct) return direct;
  for (const run of registry) if (run.originKey === key) return run;
  return undefined;
}

/** `<scope>:<conversationId>` — the key a run is addressable by once its id is known. */
export function conversationRunKey(scope: string | null | undefined, conversationId: string | null): string {
  return `${scope ?? "anon:none"}:${conversationId ?? "pending"}`;
}

function aliasForConversation(key: string, conversationId: string): string {
  const separator = key.lastIndexOf(":");
  const scope = separator > 0 ? key.slice(0, separator) : key;
  return `${scope}:${conversationId}`;
}

/**
 * Hand the run over to its real conversation key and release the pending slot, so
 * the next brand-new conversation can start instead of colliding with this one.
 */
function bindConversation(run: Run, alias: string) {
  if (run.aliases.has(alias)) {
    index.set(alias, run);
    return;
  }
  run.aliases.add(alias);
  index.set(alias, run);
  if (index.get(run.originKey) === run) index.delete(run.originKey);
}

/**
 * Subscribe to the state of one conversation (or of `:pending` before its id is
 * known). The subscription is kept even when no run exists yet, so a page that
 * mounts before the first send still receives the first delta.
 */
export function subscribeChatRun(key: string, listener: Listener): () => void {
  const hub = hubs.get(key) ?? new Set<Listener>();
  hub.add(listener);
  hubs.set(key, hub);

  const run = resolveForRead(key);
  listener(run ? snapshot(run) : { ...IDLE });

  return () => {
    const current = hubs.get(key);
    if (!current) return;
    current.delete(listener);
    if (current.size === 0) hubs.delete(key);
  };
}

export function getChatRunState(key: string): ChatRunState {
  const run = resolveForRead(key);
  return run ? snapshot(run) : { ...IDLE };
}

export function isChatRunActive(key: string): boolean {
  return resolveForRead(key)?.state.active ?? false;
}

/**
 * Start a run for `key`. Returns false when a run is already active for that
 * key, so a double send or a remount cannot spawn a duplicate request.
 */
export function startChatRun(input: ChatRunStart): boolean {
  const existing = resolve(input.key);
  if (existing?.state.active) return false;

  const controller = new AbortController();
  const run: Run = {
    controller,
    originKey: input.key,
    aliases: new Set([input.key]),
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
  registry.add(run);
  index.set(input.key, run);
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
        bindConversation(run, aliasForConversation(input.key, conversationId));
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
          feedback: { kind: "info", retryable: true, reason: "stopped", message: "Response stopped." },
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
          reason: "failed",
          message: error instanceof Error ? error.message : "The assistant could not complete the reply.",
        },
      };
      emit(run);
      input.onSettled?.(snapshot(run));
    }
  })();

  return true;
}

/** Explicit stop: aborts this conversation's request and ignores any late delta. */
export function stopChatRun(key: string): boolean {
  const run = resolveForRead(key);
  if (!run || !run.state.active) return false;
  run.controller.abort();
  run.state = {
    ...run.state,
    active: false,
    phase: "stopped",
    feedback: { kind: "info", retryable: true, reason: "stopped", message: "Response stopped." },
  };
  emit(run);
  return true;
}

/** Clear a settled run once the page has consumed its result; listeners stay. */
export function clearChatRun(key: string): void {
  const run = resolveForRead(key);
  if (!run || run.state.active) return;
  for (const alias of run.aliases) {
    if (index.get(alias) === run) index.delete(alias);
  }
  if (index.get(run.originKey) === run) index.delete(run.originKey);
  registry.delete(run);
  run.state = { ...IDLE };
  for (const listener of listenersFor(run)) listener({ ...IDLE });
}

/**
 * Abort and drop every run — used on logout or a real identity change. When a
 * predicate is given only the matching scopes are reset (workspace switch).
 */
export function resetChatRuns(predicate?: (key: string) => boolean): void {
  for (const run of [...registry]) {
    const keys = [run.originKey, ...run.aliases, run.state.conversationId ? aliasForConversation(run.originKey, run.state.conversationId) : ""];
    if (predicate && !keys.some((key) => key && predicate(key))) continue;
    run.controller.abort("reset");
    run.state = { ...IDLE };
    const listeners = [...listenersFor(run)];
    for (const alias of run.aliases) {
      if (index.get(alias) === run) index.delete(alias);
    }
    if (index.get(run.originKey) === run) index.delete(run.originKey);
    registry.delete(run);
    for (const listener of listeners) listener({ ...IDLE });
  }
  if (!predicate) {
    hubs.clear();
    currentScope = null;
  }
}

/**
 * Called by the authenticated shell with `<userId>:<workspaceId>`. Only a real
 * change of identity resets the registry — a remount, a re-render or a transient
 * loading state must not abort an in-flight request or hide its answer.
 * Returns true when a reset happened.
 */
export function setChatRunIdentity(identity: string | null | undefined): boolean {
  // A missing identity means "not known yet", not "logged out".
  if (!identity) return false;
  if (currentScope === null) {
    currentScope = identity;
    return false;
  }
  if (currentScope === identity) return false;
  currentScope = identity;
  resetChatRuns();
  currentScope = identity;
  return true;
}

export function getChatRunIdentity(): string | null {
  return currentScope;
}

/** Test helper: the number of runs currently tracked. */
export function trackedChatRunCount(): number {
  return registry.size;
}

/** Test helper: the number of live subscriptions. */
export function trackedChatRunListenerCount(): number {
  let total = 0;
  for (const hub of hubs.values()) total += hub.size;
  return total;
}
