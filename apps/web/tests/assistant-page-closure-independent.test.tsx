/**
 * Closure v16 independent continuity suite (Mission 2, additive).
 *
 * SUT: the REAL AssistantProductPage + the REAL @/features/ai/queries hooks
 * (useCreateConversation/useChat run as-is, incl. their React-Query
 * invalidation). The only doubles sit at environment boundaries:
 *  - transport: @/lib/api/client (api.page/get/post/stream) — a controllable
 *    synthetic server scoped by (user, workspace), like the real API's
 *    auth+workspace scoping. Stream calls are deferred promises: no timers,
 *    no sleeps, no polling; aborts reject exactly like fetch AbortError.
 *  - shell context: auth/workspace providers, router, speech recognition.
 *
 * Reconciliation vs the Closure v16 text: this HEAD (a0992405) has no
 * chat-run-manager module, so there is no Manager to import; run isolation
 * under test is whatever the page itself implements (Mission 2 may fix
 * assistant-page.tsx only). A missing/non-AbortSignal signal FAILS here —
 * the transport never substitutes one.
 *
 * Priority: S3 (concurrent runs) + S5b (user/workspace switch) first.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/components/i18n/language-provider";
import { AssistantProductPage as AssistantPage } from "@/components/product/assistant-page";

const nowIso = () => new Date().toISOString();
type Conv = { id: string; title: string; preview: string; createdAt: string; updatedAt: string; lastMessageAt: string };
type StoredMsg = { id: string; role: "user" | "assistant"; content: string; createdAt: string; actions: []; toolsUsed: string[] };

type CreateCall = { scope: string; title?: string; resolve: (v: { id: string }) => void; reject: (e: unknown) => void };
type StreamCall = {
  scope: string;
  body: { conversationId?: string; message?: string; regenerate?: boolean };
  signal: unknown;
  signalIsAbortSignal: boolean;
  accumulated: string;
  settled: boolean;
  emit: (d: string) => void;
  finish: () => void;
  fail: (e: unknown) => void;
};

const h = vi.hoisted(() => {
  const nowIsoLocal = () => new Date().toISOString();
  const store = {
    buckets: new Map<string, { conversations: Conv[]; messages: Record<string, StoredMsg[]> }>(),
    creates: [] as CreateCall[],
    streams: [] as StreamCall[],
    msgSeq: 0,
    bucket(scope: string) {
      let b = this.buckets.get(scope);
      if (!b) { b = { conversations: [], messages: {} }; this.buckets.set(scope, b); }
      return b;
    },
    addMessage(scope: string, cid: string, role: "user" | "assistant", content: string): StoredMsg {
      const b = this.bucket(scope);
      const msg: StoredMsg = { id: `m${++this.msgSeq}`, role, content, createdAt: new Date().toISOString(), actions: [], toolsUsed: [] };
      b.messages[cid] = [...(b.messages[cid] ?? []), msg];
      return msg;
    },
  };
  const env = {
    user: { id: "u1", email: "closure@example.com", name: "Sara", timezone: "Asia/Tehran", role: "user" as const, emailVerified: true, emailVerifiedAt: nowIsoLocal(), createdAt: nowIsoLocal() },
    workspace: { id: "w1", name: "Personal", type: "personal" as "personal" | "team" },
  };
  (globalThis as unknown as { __closure: unknown }).__closure = { store, env };
  return { store, env };
});
const store = h.store;
const env = h.env;
const scopeNow = () => `${env.user.id}:${env.workspace.id}`;
const U2 = { ...env.user, id: "u2", email: "other@example.com", name: "Omar" };
const W2 = { id: "w2", name: "Team Two", type: "team" as const };
const conv = (id: string, title: string): Conv => ({ id, title, preview: "", createdAt: nowIso(), updatedAt: nowIso(), lastMessageAt: nowIso() });

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/assistant", useParams: () => ({}), useSearchParams: () => new URLSearchParams() }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("@/lib/auth/auth-context", () => ({
  useAuth: () => {
    const g = (globalThis as unknown as { __closure: { env: typeof env } }).__closure;
    return { status: "authenticated", user: g.env.user, login: vi.fn(), register: vi.fn(), logout: vi.fn(), updateUser: vi.fn() };
  },
}));
vi.mock("@/components/workspace/workspace-provider", () => ({
  useWorkspace: () => {
    const g = (globalThis as unknown as { __closure: { env: typeof env } }).__closure;
    return { workspaces: [g.env.workspace], activeWorkspace: g.env.workspace, selectedWorkspaceId: g.env.workspace.id, isLoading: false, selectWorkspace: vi.fn() };
  },
}));
vi.mock("@/features/assistant/use-speech-recognition", () => ({
  useSpeechRecognition: () => ({ supported: false, listening: false, level: 0, interim: "", error: null, toggle: vi.fn(), start: vi.fn(), stop: vi.fn() }),
}));

// Transport double: scoped synthetic server. Real hooks (features/ai/queries)
// and the page's own api calls all flow through here.
vi.mock("@/lib/api/client", () => {
  class ApiError extends Error {
    status: number; code: string; requestId?: string;
    constructor(message: string, status: number, code = "UNKNOWN", requestId?: string) {
      super(message); this.status = status; this.code = code; this.requestId = requestId;
    }
  }
  const g = () => (globalThis as unknown as { __closure: { store: typeof store; env: typeof env } }).__closure;
  const page = async (url: string) => {
    const { store: st, env: e } = g();
    const scope = `${e.user.id}:${e.workspace.id}`;
    const bucket = st.bucket(scope);
    const meta = { page: 1, pageSize: 50, total: 0, totalPages: 0 };
    const convMsgs = url.match(/^\/ai\/conversations\/([^/]+)\/messages/);
    if (convMsgs) {
      const cid = decodeURIComponent(convMsgs[1]!);
      const owned = bucket.conversations.some((c) => c.id === cid);
      return { data: owned ? bucket.messages[cid] ?? [] : [], meta };
    }
    if (url.startsWith("/ai/conversations")) return { data: [...bucket.conversations], meta };
    return { data: [], meta };
  };
  const api = {
    page,
    get: vi.fn(async () => []),
    post: vi.fn(async (url: string, body?: Record<string, unknown>) => {
      const { store: st, env: e } = g();
      if (url === "/ai/conversations") {
        const scope = `${e.user.id}:${e.workspace.id}`;
        return await new Promise<{ id: string }>((resolve, reject) => {
          st.creates.push({ scope, title: typeof body?.title === "string" ? body.title : undefined, resolve, reject });
        });
      }
      return {};
    }),
    patch: vi.fn(async () => ({})),
    delete: vi.fn(async () => ({})),
    stream: vi.fn(async (url: string, body: { conversationId?: string; message?: string; regenerate?: boolean }, onDelta?: (d: string) => void, signal?: unknown) => {
      const { store: st, env: e } = g();
      void url;
      const scope = `${e.user.id}:${e.workspace.id}`;
      const call: StreamCall = {
        scope,
        body,
        signal,
        signalIsAbortSignal: typeof AbortSignal !== "undefined" && signal instanceof AbortSignal,
        accumulated: "",
        settled: false,
        emit: () => {},
        finish: () => {},
        fail: () => {},
      };
      const promise = new Promise<{ conversationId?: string }>((resolve, reject) => {
        const settle = (fn: () => void) => { if (call.settled) return; call.settled = true; fn(); };
        call.emit = (d) => {
          if (call.settled) return;
          if (signal instanceof AbortSignal && signal.aborted) return;
          call.accumulated += d;
          onDelta?.(d);
        };
        call.finish = () => settle(() => {
          if (body.conversationId) {
            st.addMessage(scope, body.conversationId, "user", body.message ?? "");
            st.addMessage(scope, body.conversationId, "assistant", call.accumulated);
          }
          resolve({ conversationId: body.conversationId });
        });
        call.fail = (err) => settle(() => reject(err));
        if (signal instanceof AbortSignal) {
          if (signal.aborted) { settle(() => reject(new DOMException("The request was cancelled.", "AbortError"))); return; }
          signal.addEventListener("abort", () => settle(() => reject(new DOMException("The request was cancelled.", "AbortError"))), { once: true });
        }
      });
      st.streams.push(call);
      return promise;
    }),
  };
  return { ApiError, setAccessToken: vi.fn(), api };
});

function tree(client: QueryClient) {
  return (
    <StrictMode>
      <QueryClientProvider client={client}>
        <LanguageProvider>
          <AssistantPage />
        </LanguageProvider>
      </QueryClientProvider>
    </StrictMode>
  );
}

function makeClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
}
function renderPage(client = makeClient()) {
  const result = render(tree(client));
  return { ...result, client, rerenderWith: (c: QueryClient = client) => result.rerender(tree(c)) };
}

const composer = () => screen.getByRole("textbox", { name: /Message the assistant|پیام به دستیار/ }) as HTMLTextAreaElement;
const stopButton = () => screen.queryByRole("button", { name: /Stop response|توقف پاسخ/ });
const flush = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); };

async function setComposer(text: string) {
  fireEvent.change(composer(), { target: { value: text } });
  await flush();
}
async function send(text: string) {
  await setComposer(text);
  fireEvent.keyDown(composer(), { key: "Enter", code: "Enter" });
  await flush();
}
async function selectConversation(titleFragment: string) {
  const btn = screen.getAllByRole("button", { name: new RegExp(titleFragment) })[0] as HTMLButtonElement;
  await userEvent.click(btn);
  await flush();
}
async function emit(stream: StreamCall, text: string) {
  await act(async () => { stream.emit(text); });
  await flush();
}
async function resolveCreate(index: number, id: string) {
  const call = store.creates[index]!;
  await act(async () => {
    const bucket = store.bucket(call.scope);
    bucket.conversations = [{ ...conv(id, call.title ?? id) }, ...bucket.conversations];
    call.resolve({ id });
    await Promise.resolve();
  });
  await flush();
}
function seed(scope: string, c: Conv) {
  const b = store.bucket(scope);
  b.conversations = [c, ...b.conversations];
}
function storedCount(scope: string, cid: string, role: "user" | "assistant") {
  return (store.bucket(scope).messages[cid] ?? []).filter((m) => m.role === role).length;
}

beforeEach(() => {
  store.buckets.clear();
  store.creates.length = 0;
  store.streams.length = 0;
  store.msgSeq = 0;
  env.user = { id: "u1", email: "closure@example.com", name: "Sara", timezone: "Asia/Tehran", role: "user" as const, emailVerified: true, emailVerifiedAt: nowIso(), createdAt: nowIso() };
  env.workspace = { id: "w1", name: "Personal", type: "personal" as const };
});
afterEach(() => { store.streams.length = 0; });

describe("Closure v16 independent: real page + real ai hooks, transport double only", () => {
  it("sequential sanity: real AbortSignal, stable per-stream run id, exactly-once display, no extra create", async () => {
    seed("u1:w1", conv("c1", "ThreadAlpha"));
    renderPage();
    await waitFor(() => expect(screen.getByText("ThreadAlpha")).toBeTruthy());
    await selectConversation("ThreadAlpha");
    await send("seq-q1");
    await waitFor(() => expect(store.streams).toHaveLength(1));
    expect(store.streams[0]!.signalIsAbortSignal).toBe(true);
    await emit(store.streams[0]!, "seq-answer-1 ");
    const streamingRow = document.querySelector("[data-run-id]");
    expect(streamingRow).not.toBeNull();
    const firstRunId = streamingRow!.getAttribute("data-run-id");
    expect(firstRunId).toBeTruthy();
    await emit(store.streams[0]!, "tail");
    expect(document.querySelector("[data-run-id]")?.getAttribute("data-run-id")).toBe(firstRunId);
    await act(async () => { store.streams[0]!.finish(); });
    await waitFor(() => expect(screen.getAllByText(/seq-answer-1/).length).toBeGreaterThan(0));
    await flush();
    expect(screen.getAllByText(/seq-answer-1/).length).toBe(1);
    expect(storedCount("u1:w1", "c1", "assistant")).toBe(1);
    // Second turn in the same conversation: no new create, first signal untouched.
    await send("seq-q2");
    await waitFor(() => expect(store.streams).toHaveLength(2));
    expect(store.creates).toHaveLength(0);
    expect((store.streams[0]!.signal as AbortSignal).aborted).toBe(false);
    await act(async () => { store.streams[1]!.finish(); });
    await flush();
  }, 15000);

  it("S3 concurrent A+B: switch while streaming, background delta hidden until return, reversed completion, exactly once", async () => {
    seed("u1:w1", conv("c2", "ThreadBeta"));
    seed("u1:w1", conv("c1", "ThreadAlpha"));
    renderPage();
    await waitFor(() => expect(screen.getByText("ThreadAlpha")).toBeTruthy());
    await selectConversation("ThreadAlpha");
    await send("askA");
    await waitFor(() => expect(store.streams).toHaveLength(1));
    expect(store.streams[0]!.body.conversationId).toBe("c1");
    // Navigation must not lock while A streams.
    await selectConversation("ThreadBeta");
    expect(screen.queryByText("askA")).toBeNull();
    await send("askB");
    await waitFor(() => expect(store.streams).toHaveLength(2));
    expect(store.creates).toHaveLength(0);
    expect(store.streams.map((s) => s.body.conversationId)).toEqual(["c1", "c2"]);
    // Background delta for A must not appear in B's view.
    await emit(store.streams[0]!, "A-delta-token");
    expect(screen.queryByText(/A-delta-token/)).toBeNull();
    // Reversed completion: B finishes first.
    await emit(store.streams[1]!, "B-answer-token");
    await act(async () => { store.streams[1]!.finish(); });
    await waitFor(() => expect(screen.getAllByText(/B-answer-token/).length).toBe(1));
    // Back in A: its buffered delta is visible, still streaming.
    await selectConversation("ThreadAlpha");
    await waitFor(() => expect(screen.queryByText(/A-delta-token/)).not.toBeNull());
    expect(stopButton()).not.toBeNull();
    await act(async () => { store.streams[0]!.finish(); });
    await waitFor(() => expect(screen.getAllByText(/A-delta-token/).length).toBe(1));
    expect(storedCount("u1:w1", "c1", "assistant")).toBe(1);
    expect(storedCount("u1:w1", "c2", "assistant")).toBe(1);
    expect(store.creates).toHaveLength(0);
  }, 15000);

  it("S4 stop B while A continues; late A failure is harmless to B's draft", async () => {
    seed("u1:w1", conv("c2", "ThreadBeta"));
    seed("u1:w1", conv("c1", "ThreadAlpha"));
    renderPage();
    await waitFor(() => expect(screen.getByText("ThreadAlpha")).toBeTruthy());
    await selectConversation("ThreadAlpha");
    await send("askA");
    await waitFor(() => expect(store.streams).toHaveLength(1));
    await selectConversation("ThreadBeta");
    await send("askB");
    await waitFor(() => expect(store.streams).toHaveLength(2));
    await emit(store.streams[0]!, "A-partial-token");
    const stop = stopButton();
    expect(stop).not.toBeNull();
    await userEvent.click(stop!);
    await flush();
    expect((store.streams[1]!.signal as AbortSignal).aborted).toBe(true);
    expect((store.streams[0]!.signal as AbortSignal).aborted).toBe(false);
    await waitFor(() => expect(composer().disabled).toBe(false));
    // A's late failure while we sit in B with an unsent draft must not touch B.
    await setComposer("draftB-keep");
    await act(async () => { store.streams[0]!.fail(new Error("late A failure")); });
    await flush();
    expect(composer().value).toBe("draftB-keep");
    expect(screen.queryByRole("alert")).toBeNull();
    // B's aborted draft restore must not resurrect in A either.
    await selectConversation("ThreadAlpha");
    await flush();
    expect(screen.queryByText(/A-partial-token/)).toBeNull();
    expect(composer().value).toBe("");
  }, 15000);

  it("S5b user switch mid-stream (same workspace): no leak across owners, late events inert after return", async () => {
    seed("u1:w1", conv("c1", "ThreadAlpha"));
    seed("u2:w1", conv("c9", "ThreadOmar"));
    const page = renderPage();
    await waitFor(() => expect(screen.getByText("ThreadAlpha")).toBeTruthy());
    await selectConversation("ThreadAlpha");
    await send("askU1");
    await waitFor(() => expect(store.streams).toHaveLength(1));
    await emit(store.streams[0]!, "U1PART");
    // Owner switch = new session. The real app clears the query cache on
    // logout (lib/auth/auth-context.tsx queryClient.clear()); the page
    // instance and its run store stay mounted — exactly what is under test.
    env.user = { ...U2 };
    await act(async () => { page.client.clear(); page.rerenderWith(); });
    await flush();
    await emit(store.streams[0]!, "U1LATE");
    await flush();
    expect(screen.queryByText(/U1PART/)).toBeNull();
    expect(screen.queryByText(/U1LATE/)).toBeNull();
    expect(screen.queryByText("askU1")).toBeNull();
    expect(composer().value).toBe("");
    await waitFor(() => expect(screen.getByText("ThreadOmar")).toBeTruthy());
    // Return to first owner: late events from the old run stay inert.
    env.user = { id: "u1", email: "closure@example.com", name: "Sara", timezone: "Asia/Tehran", role: "user" as const, emailVerified: true, emailVerifiedAt: nowIso(), createdAt: nowIso() };
    await act(async () => { page.client.clear(); page.rerenderWith(); });
    await flush();
    await emit(store.streams[0]!, "U1LATE2");
    await flush();
    expect(screen.queryByText(/U1PART/)).toBeNull();
    expect(screen.queryByText(/U1LATE2/)).toBeNull();
    expect(composer().value).toBe("");
  }, 15000);

  it("S5b workspace switch mid-stream: work in second scope cleanly, return has no leak", async () => {
    seed("u1:w1", conv("c1", "ThreadAlpha"));
    const page = renderPage();
    await waitFor(() => expect(screen.getByText("ThreadAlpha")).toBeTruthy());
    await selectConversation("ThreadAlpha");
    await send("askW1");
    await waitFor(() => expect(store.streams).toHaveLength(1));
    await emit(store.streams[0]!, "W1PART");
    env.workspace = { ...W2 };
    await act(async () => { page.rerenderWith(); });
    await flush();
    await emit(store.streams[0]!, "W1LATE");
    await flush();
    expect(screen.queryByText(/W1PART/)).toBeNull();
    expect(screen.queryByText(/W1LATE/)).toBeNull();
    expect(screen.queryByText("askW1")).toBeNull();
    expect(composer().value).toBe("");
    // Work in the second scope: fresh send creates there, not in w1.
    await send("askW2");
    await waitFor(() => expect(store.creates).toHaveLength(1));
    expect(store.creates[0]!.scope).toBe("u1:w2");
    await resolveCreate(0, "cw2");
    await waitFor(() => expect(store.streams).toHaveLength(2));
    expect(store.streams[1]!.body.conversationId).toBe("cw2");
    await emit(store.streams[1]!, "W2-answer");
    await act(async () => { store.streams[1]!.finish(); });
    await waitFor(() => expect(screen.getAllByText(/W2-answer/).length).toBe(1));
    // Return to first scope: old run's late events inert, view clean.
    env.workspace = { id: "w1", name: "Personal", type: "personal" as const };
    await act(async () => { page.rerenderWith(); });
    await flush();
    await emit(store.streams[0]!, "W1LATE2");
    await flush();
    expect(screen.queryByText(/W1PART/)).toBeNull();
    expect(screen.queryByText(/W1LATE2/)).toBeNull();
    expect(screen.queryByText(/W2-answer/)).toBeNull();
    expect(composer().value).toBe("");
    expect(storedCount("u1:w1", "c1", "assistant")).toBe(0);
    expect(storedCount("u1:w2", "cw2", "assistant")).toBe(1);
  }, 15000);
});
