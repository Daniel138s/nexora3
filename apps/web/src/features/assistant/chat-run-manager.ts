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

/**
 * A subscription records which run it belongs to. `runId === null` means "the run
 * that currently owns this address", which is how a page can subscribe before the
 * first send. An entry is never re-used by an unrelated run: the pending address is
 * temporary, so once a run releases it, a newer subscriber on that address does not
 * inherit the older run's stream.
 */
type Subscription = { listener: Listener; runId: string | null };

type Run = {
  /** Stable identity of the logical run, independent of any address it answers. */
  id: string;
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
const hubs = new Map<string, Set<Subscription>>();
let nextRunId = 0;
/** The identity that currently owns the registry, set by the authenticated shell. */
let currentScope: string | null = null;

function snapshot(run: Run): ChatRunState {
  return { ...run.state };
}

/**
 * The listeners a run may notify.
 *
 * - an entry explicitly bound to this run always counts (it followed the run across
 *   its pending → real transition);
 * - an unbound entry counts only while this run actually owns that address, which is
 *   false for a pending address the run has already released.
 */
function listenersFor(run: Run): Set<Listener> {
  const listeners = new Set<Listener>();
  const keys = [run.originKey, ...run.aliases];
  for (const key of keys) {
    const hub = hubs.get(key);
    if (!hub) continue;
    for (const subscription of hub) {
      // A subscription follows the conversation address it was made on: the run that
      // currently owns that address delivers to it, whichever run that is. An explicit
      // binding keeps a pending subscriber attached across the pending → real transfer.
      if (subscription.runId === run.id || index.get(key) === run) {
        listeners.add(subscription.listener);
      }
    }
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
 * Lookup for read paths.
 *
 * Only the current owner of an address answers it. A released pending address must
 * never resolve back to the run that used to own it: that is what let a second,
 * unrelated request inherit an older run's stream.
 */
function resolveForRead(key: string): Run | undefined {
  return index.get(key);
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
  transferSubscriptions(run, alias);
}

/**
 * Move this run's subscriptions from the pending address to its real conversation
 * address, so they keep receiving it, and leave the pending address free for the
 * next brand-new conversation. Unbound entries are this run's: they were waiting for
 * whatever owned the pending slot when the send began.
 */
function transferSubscriptions(run: Run, alias: string) {
  const originHub = hubs.get(run.originKey);
  if (!originHub || originHub.size === 0) return;
  let target = hubs.get(alias);
  if (target && target !== originHub) {
    for (const subscription of [...originHub]) {
      if (subscription.runId !== null && subscription.runId !== run.id) continue;
      originHub.delete(subscription);
      subscription.runId = run.id;
      target.add(subscription);
    }
  } else {
    for (const subscription of originHub) {
      if (subscription.runId === null || subscription.runId === run.id) subscription.runId = run.id;
    }
    hubs.set(alias, originHub);
    if (run.originKey !== alias) hubs.delete(run.originKey);
    return;
  }
  if (originHub.size === 0) hubs.delete(run.originKey);
}

/**
 * Subscribe to the state of one conversation (or of `:pending` before its id is
 * known). The subscription is kept even when no run exists yet, so a page that
 * mounts before the first send still receives the first delta.
 */
export function subscribeChatRun(key: string, listener: Listener): () => void {
  const run = resolveForRead(key);
  // Bind to the run that owns the address right now (if any). A subscription made
  // after a run released the pending address is left unbound and will follow the
  // next owner only.
  const subscription: Subscription = { listener, runId: run ? run.id : null };
  const hub = hubs.get(key) ?? new Set<Subscription>();
  hub.add(subscription);
  hubs.set(key, hub);

  listener(run ? snapshot(run) : { ...IDLE });

  return () => {
    for (const [hubKey, candidate] of [...hubs]) {
      if (!candidate.delete(subscription)) continue;
      if (candidate.size === 0) hubs.delete(hubKey);
    }
  };
}

/**
 * The run that was started from `originKey`, if it has already received a real
 * conversation id — used only by a page that is still sitting on the pending address
 * and needs to adopt the id the server just assigned. It is deliberately *not* a
 * state channel: it never delivers deltas and never answers for a released address
 * through `getChatRunState`. Only the newest run started from that address is
 * reported, so a newer pending request can never adopt an older run's conversation.
 */
export function getPendingOriginState(originKey: string): ChatRunState | null {
  let newest: Run | undefined;
  for (const run of registry) if (run.originKey === originKey) newest = run;
  if (!newest || !newest.state.conversationId) return null;
  return snapshot(newest);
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
  // A finished run on this address is superseded: release it so the registry keeps one
  // run per conversation instead of one per message.
  if (existing) retireRun(existing);

  const controller = new AbortController();
  const run: Run = {
    id: `run-${(nextRunId += 1)}`,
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
  // Subscriptions on this address belong to its current owner, so hand them to the new
  // run now: the superseded run can no longer publish into them.
  const hub = hubs.get(input.key);
  if (hub) for (const subscription of hub) subscription.runId = run.id;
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
  const listeners = [...listenersFor(run)];
  for (const alias of run.aliases) {
    if (index.get(alias) === run) index.delete(alias);
  }
  if (index.get(run.originKey) === run) index.delete(run.originKey);
  registry.delete(run);
  run.state = { ...IDLE };
  for (const listener of listeners) listener({ ...IDLE });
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
    detachRunSubscriptions(run);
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
 * Forget a finished run completely: no address answers for it and it stops occupying
 * the registry, so repeated turns in one conversation cannot accumulate history.
 */
function retireRun(run: Run) {
  for (const alias of run.aliases) if (index.get(alias) === run) index.delete(alias);
  if (index.get(run.originKey) === run) index.delete(run.originKey);
  registry.delete(run);
}

/** Drop every subscription that belongs to this run; used on reset only. */
function detachRunSubscriptions(run: Run) {
  for (const [key, hub] of [...hubs]) {
    for (const subscription of [...hub]) if (subscription.runId === run.id) hub.delete(subscription);
    if (hub.size === 0) hubs.delete(key);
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
