/**
 * Phase 4 (agent audit) — R6.2 criteria exercised against the REAL HEAD
 * AssistantProductPage (apps/web/src/components/product/assistant-page.tsx).
 *
 * This HEAD page has no Chat Run Manager: run state is page-local
 * (streamedAnswer / pendingQuestion / abortControllerRef singletons +
 * React-Query mutation isPending). The hooks layer (@/features/ai/queries)
 * is replaced with a store-backed double whose isPending flags are DYNAMIC
 * (true while a create/stream call is in flight), mirroring real mutation
 * semantics; only the API/provider boundary (+ auth/workspace context) is
 * controlled. No manager is imported — that module does not exist on HEAD
 * (see phase4-local-audit-as-is evidence: the attached R6.2 audit suite
 * cannot resolve "@/features/assistant/chat-run-manager" here).
 *
 * Criteria names S1/S2a/S3/S4/S5a/S5b/C1/C2/C3 come from the R6.2 closure
 * docs on the divergent branch (docs/ai-quality/round6-2-*.md). Expected
 * failures on HEAD are the evidence; do not "fix" assertions to green them.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/components/i18n/language-provider";
import { AssistantProductPage as AssistantPage } from "@/components/product/assistant-page";
import { ApiError as ClientApiError, api as clientApi } from "@/lib/api/client";

const now = () => new Date().toISOString();
type Conversation = { id: string; title: string; preview: string; createdAt: string; updatedAt: string; lastMessageAt: string };
const conv = (id: string, title: string): Conversation => ({ id, title, preview: "", createdAt: now(), updatedAt: now(), lastMessageAt: now() });
type StoredMsg = { id: string; role: "user" | "assistant"; content: string; createdAt: string; actions: []; toolsUsed: string[] };

type StreamCall = {
  body: { conversationId?: string; message?: string };
  signal: AbortSignal;
  emit: (d: string) => void;
  finish: () => void;
  fail: (e: unknown) => void;
  accumulated: string;
};

const h = vi.hoisted(() => {
  const nowIso = () => new Date().toISOString();
  const store = {
    conversations: [] as Conversation[],
    messages: {} as Record<string, StoredMsg[]>,
    pendingCreates: 0,
    activeStreams: 0,
    listeners: new Set<() => void>(),
    creates: [] as Array<{ title?: string; resolve: (v: { id: string }) => void; reject: (e: unknown) => void }>,
    streamCalls: [] as StreamCall[],
    pendingActions: [] as Array<{ id: string; summary: string; status: string; tool: string; args: Record<string, unknown>; preview: unknown; expiresAt: string }>,
    approveCalls: [] as string[],
    rejectCalls: [] as string[],
    approveError: null as Error | null,
    msgSeq: 0,
    notify() { for (const l of this.listeners) l(); },
    addConversation(c: Conversation) { this.conversations = [...this.conversations, c]; this.notify(); },
    persistTurn(cid: string, userText: string, assistantText: string) {
      const cur = this.messages[cid] ?? [];
      this.messages[cid] = [
        ...cur,
        { id: `m${++this.msgSeq}`, role: "user", content: userText, createdAt: nowIso(), actions: [], toolsUsed: [] },
        { id: `m${++this.msgSeq}`, role: "assistant", content: assistantText, createdAt: nowIso(), actions: [], toolsUsed: [] },
      ];
      this.notify();
    },
  };
  const env = {
    user: { id: "u1", email: "p4@example.com", name: "Sara", timezone: "Asia/Tehran", role: "user" as const, emailVerified: true, emailVerifiedAt: nowIso(), createdAt: nowIso() },
    workspace: { id: "w1", name: "Personal", type: "personal" as "personal" | "team" },
  };
  (globalThis as unknown as { __p4: unknown }).__p4 = { store, env };
  return { store, env };
});
const store = h.store;
const env = h.env;

const u2 = { ...env.user, id: "u2", email: "other@example.com", name: "Other" };
const w2 = { id: "w2", name: "Team Two", type: "team" as const };

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/assistant", useParams: () => ({}), useSearchParams: () => new URLSearchParams() }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("@/lib/auth/auth-context", () => ({
  useAuth: () => {
    const g = (globalThis as unknown as { __p4: { env: typeof env } }).__p4;
    return { status: "authenticated", user: g.env.user, login: vi.fn(), register: vi.fn(), logout: vi.fn(), updateUser: vi.fn() };
  },
}));
vi.mock("@/components/workspace/workspace-provider", () => ({
  useWorkspace: () => {
    const g = (globalThis as unknown as { __p4: { env: typeof env } }).__p4;
    return { workspaces: [g.env.workspace], activeWorkspace: g.env.workspace, selectedWorkspaceId: g.env.workspace.id, isLoading: false, selectWorkspace: vi.fn() };
  },
}));
vi.mock("@/features/assistant/use-speech-recognition", () => ({
  useSpeechRecognition: () => ({ supported: false, listening: false, level: 0, interim: "", error: null, toggle: vi.fn(), start: vi.fn(), stop: vi.fn() }),
}));

vi.mock("@/features/ai/queries", async () => {
  const React = await import("react");
  const g = (globalThis as unknown as { __p4: { store: typeof store } }).__p4;
  const st = g.store;
  const subscribe = (cb: () => void) => { st.listeners.add(cb); return () => { st.listeners.delete(cb); }; };
  const EMPTY: never[] = [];
  const useConversations = () => ({ data: React.useSyncExternalStore(subscribe, () => st.conversations, () => st.conversations), isPending: false, isError: false, refetch: vi.fn(async () => {}) });
  const useConversationMessages = (id?: string | null) => ({
    data: React.useSyncExternalStore(subscribe, () => (id ? st.messages[id] ?? EMPTY : EMPTY), () => EMPTY),
    isPending: false, isError: false,
  });
  const useCreateConversation = () => ({
    mutateAsync: async (title?: string) => {
      st.pendingCreates += 1; st.notify();
      try {
        return await new Promise<{ id: string }>((resolve, reject) => {
          st.creates.push({
            title,
            resolve: (v) => resolve(v),
            reject: (e) => reject(e),
          });
        });
      } finally {
        st.pendingCreates = Math.max(0, st.pendingCreates - 1); st.notify();
      }
    },
    isPending: React.useSyncExternalStore(subscribe, () => st.pendingCreates > 0, () => false),
  });
  const useChat = () => ({
    mutateAsync: async (input: { conversationId?: string; message?: string; onDelta?: (d: string) => void; signal?: AbortSignal }) => {
      const { conversationId, message, onDelta, signal } = input;
      st.activeStreams += 1; st.notify();
      const call: StreamCall = {
        body: { conversationId, message },
        signal: signal as AbortSignal,
        accumulated: "",
        emit: (d) => { if (signal?.aborted) return; call.accumulated += d; onDelta?.(d); },
        finish: () => {},
        fail: () => {},
      };
      const promise = new Promise<{ conversationId?: string }>((resolve, reject) => {
        let settled = false;
        const settle = (fn: () => void) => { if (settled) return; settled = true; st.activeStreams = Math.max(0, st.activeStreams - 1); st.notify(); fn(); };
        call.finish = () => settle(() => {
          if (conversationId) st.persistTurn(conversationId, message ?? "", call.accumulated);
          resolve({ conversationId });
        });
        call.fail = (e) => settle(() => reject(e));
        if (signal) {
          if (signal.aborted) { settle(() => reject(new DOMException("The request was cancelled.", "AbortError"))); return; }
          signal.addEventListener("abort", () => settle(() => reject(new DOMException("The request was cancelled.", "AbortError"))), { once: true });
        }
      });
      st.streamCalls.push(call);
      return promise;
    },
    isPending: React.useSyncExternalStore(subscribe, () => st.activeStreams > 0, () => false),
  });
  const noopMutation = () => ({ mutateAsync: vi.fn(async () => ({})), isPending: false, variables: undefined });
  return {
    useConversations, useConversationMessages, useCreateConversation, useChat,
    usePendingActions: () => ({ data: React.useSyncExternalStore(subscribe, () => st.pendingActions, () => st.pendingActions), isPending: false, isError: false, refetch: vi.fn(async () => {}) }),
    useDeleteConversation: noopMutation, useRenameConversation: noopMutation,
    useApproveAction: () => ({ mutateAsync: async (id: string) => { st.approveCalls.push(id); if (st.approveError) throw st.approveError; st.pendingActions = st.pendingActions.filter((a) => a.id !== id); st.notify(); return { id, status: "executed" }; }, isPending: false, variables: undefined }),
    useRejectAction: () => ({ mutateAsync: async (id: string) => { st.rejectCalls.push(id); st.pendingActions = st.pendingActions.filter((a) => a.id !== id); st.notify(); return { id, status: "rejected" }; }, isPending: false, variables: undefined }),
  };
});

vi.mock("@/lib/api/client", () => {
  class ApiError extends Error {
    status: number; code: string; requestId?: string;
    constructor(message: string, status: number, code = "UNKNOWN", requestId?: string) {
      super(message); this.status = status; this.code = code; this.requestId = requestId;
    }
  }
  return {
    ApiError,
    setAccessToken: vi.fn(),
    api: {
      page: vi.fn(async () => ({ data: [], meta: { page: 1, pageSize: 20, total: 0, totalPages: 0 } })),
      get: vi.fn(async () => []),
      post: vi.fn(async () => ({})),
      patch: vi.fn(async () => ({})),
      delete: vi.fn(async () => ({})),
      stream: vi.fn(async () => ({})),
    },
  };
});


const pendingAction = (id: string, summary: string) => ({
  id, summary, status: "pending", tool: "create_routine",
  args: { title: "ev32" } as Record<string, unknown>, preview: {} as unknown,
  expiresAt: new Date(Date.now() + 3600_000).toISOString(),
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

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const result = render(tree(client));
  return { ...result, client, rerenderWith: () => result.rerender(tree(client)) };
}

const composer = () => screen.getByRole("textbox", { name: /Message the assistant|پیام به دستیار/ }) as HTMLTextAreaElement;
const newChatButtons = () => screen.getAllByRole("button", { name: /New chat|گفتگوی جدید/i }) as HTMLButtonElement[];
const stopButton = () => screen.queryByRole("button", { name: /Stop response|توقف پاسخ/ });

async function flush() { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); }

async function setComposer(text: string) {
  fireEvent.change(composer(), { target: { value: text } });
  await flush();
}
async function pressEnter() {
  fireEvent.keyDown(composer(), { key: "Enter", code: "Enter" });
  await flush();
}
async function send(text: string) {
  await setComposer(text);
  await pressEnter();
}
async function selectConversation(titleFragment: string) {
  const btn = screen.getAllByRole("button", { name: new RegExp(titleFragment) })[0] as HTMLButtonElement;
  await userEvent.click(btn);
  await flush();
}
async function resolveCreate(index: number, id: string) {
  await act(async () => {
    store.addConversation(conv(id, store.creates[index]?.title ?? id));
    store.creates[index]!.resolve({ id });
    await Promise.resolve();
  });
  await flush();
}

beforeEach(() => {
  store.conversations = [];
  store.messages = {};
  store.pendingCreates = 0;
  store.activeStreams = 0;
  store.creates.length = 0;
  store.streamCalls.length = 0;
  store.pendingActions = [];
  store.approveCalls.length = 0;
  store.rejectCalls.length = 0;
  store.approveError = null;
  store.listeners.clear();
  store.msgSeq = 0;
  env.user = { id: "u1", email: "p4@example.com", name: "Sara", timezone: "Asia/Tehran", role: "user" as const, emailVerified: true, emailVerifiedAt: now(), createdAt: now() };
  env.workspace = { id: "w1", name: "Personal", type: "personal" as const };
});
afterEach(() => { store.streamCalls.length = 0; });

describe("Phase4 R6.2 criteria vs HEAD AssistantProductPage (no Chat Run Manager)", () => {
  it("sequential: two turns in one conversation keep ids, no new creates", async () => {
    store.conversations = [conv("c1", "ThreadAlpha")];
    renderPage(); await flush();
    await send("q1");
    await waitFor(() => expect(store.streamCalls).toHaveLength(1));
    await act(async () => { store.streamCalls[0]!.emit("A1"); });
    expect(screen.queryByText("A1")).not.toBeNull();
    await act(async () => { store.streamCalls[0]!.finish(); });
    await flush();
    await send("q2");
    await waitFor(() => expect(store.streamCalls).toHaveLength(2));
    await act(async () => { store.streamCalls[1]!.emit("A2"); store.streamCalls[1]!.finish(); });
    await flush();
    expect(screen.queryByText("A2")).not.toBeNull();
    expect(store.streamCalls.map((c) => c.body.conversationId)).toEqual(["c1", "c1"]);
    expect(store.creates).toHaveLength(0);
    expect(store.messages["c1"]?.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant"]);
  }, 15000);

  it("S3/C1 concurrent A+B: switching and second send while A is streaming", async () => {
    store.conversations = [conv("c1", "ThreadAlpha"), conv("c2", "ThreadBeta")];
    renderPage(); await flush();
    await selectConversation("ThreadAlpha");
    await send("askA");
    await waitFor(() => expect(store.streamCalls).toHaveLength(1));
    await selectConversation("ThreadBeta");
    await send("askB");
    await waitFor(() => expect(store.streamCalls).toHaveLength(2));
    expect(store.streamCalls.map((c) => c.body.conversationId)).toEqual(["c1", "c2"]);
  }, 15000);

  it("S2a New Chat during stream opens a fresh panel and B runs independently", async () => {
    store.conversations = [conv("c1", "ThreadAlpha")];
    renderPage(); await flush();
    await send("askA");
    await waitFor(() => expect(store.streamCalls).toHaveLength(1));
    const btn = newChatButtons()[0]!;
    await userEvent.click(btn);
    await flush();
    expect(btn.disabled).toBe(false);
    expect(screen.queryByText("askA")).toBeNull();
    expect(stopButton()).toBeNull();
  }, 15000);

  it("S1 creation pending locks, then streaming must NOT lock navigation", async () => {
    renderPage(); await flush();
    await send("askA");
    await waitFor(() => expect(store.creates).toHaveLength(1));
    const btn = newChatButtons()[0]!;
    expect(btn.disabled).toBe(true);
    await userEvent.click(btn);
    await flush();
    expect(store.creates).toHaveLength(1);
    await resolveCreate(0, "c1");
    await waitFor(() => expect(store.streamCalls).toHaveLength(1));
    expect(store.streamCalls[0]!.body.conversationId).toBe("c1");
    // Manager contract (S1): streaming does not lock navigation.
    expect(newChatButtons()[0]!.disabled).toBe(false);
  }, 15000);

  it("C2 creation rejection frees composer/New Chat and retry succeeds to c2", async () => {
    renderPage(); await flush();
    await send("askA");
    await waitFor(() => expect(store.creates).toHaveLength(1));
    await act(async () => { store.creates[0]!.reject(new Error("synthetic creation failure")); });
    await flush();
    expect(composer().disabled).toBe(false);
    expect(newChatButtons()[0]!.disabled).toBe(false);
    expect(stopButton()).toBeNull();
    expect(composer().value).toContain("askA");
    await userEvent.clear(composer());
    await send("retryA");
    await waitFor(() => expect(store.creates).toHaveLength(2));
    await resolveCreate(1, "c2");
    await waitFor(() => expect(store.streamCalls).toHaveLength(1));
    expect(store.streamCalls[0]!.body.conversationId).toBe("c2");
  }, 15000);

  it("S5a unmount mid-creation, return with same scope: same create+stream, no resend", async () => {
    const first = renderPage(); await flush();
    await send("askA");
    await waitFor(() => expect(store.creates).toHaveLength(1));
    first.unmount();
    await resolveCreate(0, "c1");
    await waitFor(() => expect(store.streamCalls).toHaveLength(1));
    await act(async () => { store.streamCalls[0]!.emit("A1"); store.streamCalls[0]!.finish(); });
    await flush();
    renderPage(); await flush();
    await waitFor(() => expect(screen.queryByText("A1")).not.toBeNull());
    expect(store.creates).toHaveLength(1);
    expect(store.streamCalls[0]!.body.conversationId).toBe("c1");
  }, 15000);

  it("Stop aborts the single active run and composer recovers", async () => {
    store.conversations = [conv("c1", "ThreadAlpha")];
    renderPage(); await flush();
    await send("askA");
    await waitFor(() => expect(store.streamCalls).toHaveLength(1));
    const stop = stopButton();
    expect(stop).not.toBeNull();
    await userEvent.click(stop!);
    await flush();
    expect(store.streamCalls[0]!.signal.aborted).toBe(true);
    await waitFor(() => expect(composer().disabled).toBe(false));
    expect(store.messages["c1"] ?? []).toHaveLength(0);
    await send("askAgain");
    await waitFor(() => expect(store.streamCalls).toHaveLength(2));
  }, 15000);

  it("S5b workspace switch mid-stream: previous scope text/delta must not leak", async () => {
    store.conversations = [conv("c1", "ThreadAlpha")];
    const page = renderPage(); await flush();
    await send("askW1");
    await waitFor(() => expect(store.streamCalls).toHaveLength(1));
    await act(async () => { store.streamCalls[0]!.emit("W1PART"); });
    env.workspace = { ...w2 };
    store.conversations = [];
    store.notify();
    await act(async () => { page.rerenderWith(); });
    await flush();
    await act(async () => { store.streamCalls[0]!.emit("LATE"); });
    await flush();
    expect(screen.queryByText("W1PART")).toBeNull();
    expect(screen.queryByText("LATE")).toBeNull();
    expect(composer().value).toBe("");
  }, 15000);

  it("C3-1 workspace switch mid-creation: late create must not select c1 or restore draft", async () => {
    const page = renderPage(); await flush();
    await send("askMidCreate");
    await waitFor(() => expect(store.creates).toHaveLength(1));
    env.workspace = { ...w2 };
    await act(async () => { page.rerenderWith(); });
    await flush();
    await resolveCreate(0, "c1");
    await flush();
    // Manager contract: previous-scope creation must not leak into new scope.
    expect(store.streamCalls).toHaveLength(0);
    expect(composer().value).toBe("");
    expect(screen.queryByText("askMidCreate")).toBeNull();
  }, 15000);

  it("C3-2 user switch mid-stream: previous user delta/question must not leak", async () => {
    store.conversations = [conv("c1", "ThreadAlpha")];
    const page = renderPage(); await flush();
    await send("askU1");
    await waitFor(() => expect(store.streamCalls).toHaveLength(1));
    env.user = { ...u2 };
    await act(async () => { page.rerenderWith(); });
    await act(async () => { store.streamCalls[0]!.emit("U1LATE"); });
    await flush();
    expect(screen.queryByText("U1LATE")).toBeNull();
    expect(screen.queryByText("askU1")).toBeNull();
  }, 15000);
  it("S2b New Chat after settle: late messages/history arrival does not resurrect old conversation", async () => {
    store.conversations = [conv("c1", "ThreadAlpha")];
    renderPage(); await flush();
    await send("askOne");
    await waitFor(() => expect(store.streamCalls).toHaveLength(1));
    await act(async () => { store.streamCalls[0]!.emit("A1"); store.streamCalls[0]!.finish(); });
    await flush();
    expect(screen.queryByText("A1")).not.toBeNull();
    await userEvent.click(newChatButtons()[0]!);
    await flush();
    await act(async () => { store.persistTurn("c1", "late-q", "late-a"); });
    await flush();
    expect(screen.queryByText("A1")).toBeNull();
    expect(screen.queryByText("late-a")).toBeNull();
    expect(composer().value).toBe("");
    await send("askTwo");
    await waitFor(() => expect(store.creates).toHaveLength(1));
    await resolveCreate(0, "c2");
    await waitFor(() => expect(store.streamCalls).toHaveLength(2));
    expect(store.streamCalls[1]!.body.conversationId).toBe("c2");
  }, 15000);

  it("stream failure: alert + draft restored + Try again resends once and recovers", async () => {
    store.conversations = [conv("c1", "ThreadAlpha")];
    renderPage(); await flush();
    await send("askStreamErr");
    await waitFor(() => expect(store.streamCalls).toHaveLength(1));
    await act(async () => { store.streamCalls[0]!.fail(new Error("synthetic stream failure")); });
    await flush();
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    expect(screen.getByRole("alert").textContent).toContain("synthetic stream failure");
    expect(composer().disabled).toBe(false);
    expect(composer().value).toBe("askStreamErr");
    await userEvent.click(screen.getByRole("button", { name: /Try again/ }));
    await waitFor(() => expect(store.streamCalls).toHaveLength(2));
    await act(async () => { store.streamCalls[1]!.emit("recovered"); store.streamCalls[1]!.finish(); });
    await flush();
    expect(screen.queryByText("recovered")).not.toBeNull();
    expect(store.messages["c1"]?.filter((m) => m.role === "assistant")).toHaveLength(1);
  }, 15000);

  it("refresh mid-stream: remount shows no phantom partial and no stop state", async () => {
    store.conversations = [conv("c1", "ThreadAlpha")];
    const first = renderPage(); await flush();
    await send("askRefresh");
    await waitFor(() => expect(store.streamCalls).toHaveLength(1));
    await act(async () => { store.streamCalls[0]!.emit("PARTIALXYZ"); });
    expect(screen.queryByText("PARTIALXYZ")).not.toBeNull();
    first.unmount();
    await flush();
    renderPage(); await flush();
    expect(screen.queryByText("PARTIALXYZ")).toBeNull();
    expect(stopButton()).toBeNull();
    expect(composer().disabled).toBe(false);
    await send("afterRefresh");
    await waitFor(() => expect(store.streamCalls).toHaveLength(2));
    expect(store.streamCalls[1]!.body.conversationId).toBe("c1");
  }, 15000);

  it("refresh after completed turn: persisted history re-read on remount without resend", async () => {
    store.conversations = [conv("c1", "ThreadAlpha")];
    const first = renderPage(); await flush();
    await send("askPersist");
    await waitFor(() => expect(store.streamCalls).toHaveLength(1));
    await act(async () => { store.streamCalls[0]!.emit("savedReply"); store.streamCalls[0]!.finish(); });
    await flush();
    first.unmount();
    await flush();
    renderPage(); await flush();
    await waitFor(() => expect(screen.queryByText("savedReply")).not.toBeNull());
    expect(screen.queryByText("askPersist")).not.toBeNull();
    expect(store.streamCalls).toHaveLength(1);
  }, 15000);

  it("draft isolation: switching conversation clears composer draft both ways", async () => {
    store.conversations = [conv("c1", "ThreadAlpha"), conv("c2", "ThreadBeta")];
    renderPage(); await flush();
    await selectConversation("ThreadAlpha");
    await setComposer("draftA");
    await selectConversation("ThreadBeta");
    expect(composer().value).toBe("");
    await setComposer("draftB");
    await selectConversation("ThreadAlpha");
    expect(composer().value).toBe("");
  }, 15000);

  it("preparing: previous history row is locked and click creates nothing extra", async () => {
    renderPage(); await flush();
    await send("askPrep");
    await waitFor(() => expect(store.creates).toHaveLength(1));
    await act(async () => { store.addConversation(conv("cprev", "ThreadPrev")); });
    await flush();
    const row = screen.getAllByRole("button", { name: /ThreadPrev/ })[0] as HTMLButtonElement;
    expect(row.disabled).toBe(true);
    await userEvent.click(row);
    await flush();
    expect(store.creates).toHaveLength(1);
    expect(store.streamCalls).toHaveLength(0);
    await resolveCreate(0, "c1");
    await waitFor(() => expect(store.streamCalls).toHaveLength(1));
    expect(store.streamCalls[0]!.body.conversationId).toBe("c1");
  }, 15000);

  it("reversed: stop A, then B in other conversation completes; late A delta inert", async () => {
    store.conversations = [conv("c1", "ThreadAlpha"), conv("c2", "ThreadBeta")];
    renderPage(); await flush();
    await selectConversation("ThreadAlpha");
    await send("askAstop");
    await waitFor(() => expect(store.streamCalls).toHaveLength(1));
    await act(async () => { store.streamCalls[0]!.emit("APART"); });
    await userEvent.click(stopButton()!);
    await flush();
    await waitFor(() => expect(composer().disabled).toBe(false));
    await selectConversation("ThreadBeta");
    await send("askB");
    await waitFor(() => expect(store.streamCalls).toHaveLength(2));
    await act(async () => { store.streamCalls[0]!.emit("ALATE"); store.streamCalls[1]!.emit("Bdone"); store.streamCalls[1]!.finish(); });
    await flush();
    expect(screen.queryByText("Bdone")).not.toBeNull();
    expect(screen.queryByText("ALATE")).toBeNull();
    expect(store.messages["c2"]?.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(store.messages["c1"] ?? []).toHaveLength(0);
  }, 15000);

  it("Worker UI: approve applies, success feedback, card leaves pending list", async () => {
    store.pendingActions = [pendingAction("act1", "Create ev32 routine")];
    renderPage(); await flush();
    expect(screen.queryByText("Create ev32 routine")).not.toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /Approve & apply/ }));
    await waitFor(() => expect(store.approveCalls).toEqual(["act1"]));
    await waitFor(() => expect(screen.queryByText("Create ev32 routine")).toBeNull());
    expect(screen.getByRole("status").textContent).toContain("successfully applied");
  }, 15000);

  it("Worker UI: reject records rejection and shows info feedback", async () => {
    store.pendingActions = [pendingAction("act2", "Create ev32 routine")];
    renderPage(); await flush();
    await userEvent.click(screen.getByRole("button", { name: /^Reject$/ }));
    await waitFor(() => expect(store.rejectCalls).toEqual(["act2"]));
    await waitFor(() => expect(screen.queryByText("Create ev32 routine")).toBeNull());
    expect(screen.getByRole("status").textContent).toContain("rejected");
  }, 15000);

  it("Worker UI: approve failure shows error feedback and keeps card pending", async () => {
    store.pendingActions = [pendingAction("act3", "Create ev32 routine")];
    store.approveError = new Error("synthetic approve failure");
    renderPage(); await flush();
    await userEvent.click(screen.getByRole("button", { name: /Approve & apply/ }));
    await waitFor(() => expect(store.approveCalls).toEqual(["act3"]));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("synthetic approve failure"));
    expect(screen.queryByText("Create ev32 routine")).not.toBeNull();
  }, 15000);

  it("assistant-context queries: projects/documents 500s retry per providers policy, page survives, console captured", async () => {
    const pageFn = clientApi.page as unknown as {
      getMockImplementation?: () => unknown;
      mockImplementation: (f: (path: string) => Promise<unknown>) => void;
    };
    const original = pageFn.getMockImplementation?.();
    const calls: string[] = [];
    const errors: string[] = [];
    const warns: string[] = [];
    const errSpy = vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => { errors.push(a.map(String).join(" ").slice(0, 200)); });
    const warnSpy = vi.spyOn(console, "warn").mockImplementation((...a: unknown[]) => { warns.push(a.map(String).join(" ").slice(0, 200)); });
    try {
      pageFn.mockImplementation(async (path: string) => {
        calls.push(path);
        if (path.startsWith("/projects") || path.startsWith("/documents")) throw new ClientApiError("synthetic 500", 500, "INTERNAL_ERROR");
        return { data: [], meta: { page: 1, pageSize: 20, total: 0, totalPages: 0 } };
      });
      const client = new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            refetchOnWindowFocus: false,
            retry: (count, error) => !(error instanceof ClientApiError && error.status < 500) && count < 2,
            retryDelay: () => 10,
          },
        },
      });
      render(tree(client));
      await waitFor(() => expect(calls.filter((p) => p.startsWith("/projects")).length).toBeGreaterThanOrEqual(2), { timeout: 8000 });
      await flush();
      expect(composer().disabled).toBe(false);
      console.log("P4PROBE", JSON.stringify({
        projectsCalls: calls.filter((p) => p.startsWith("/projects")).length,
        documentsCalls: calls.filter((p) => p.startsWith("/documents")).length,
        consoleErrorCount: errors.length,
        consoleWarnCount: warns.length,
        errorSample: errors.slice(0, 2),
      }));
    } finally {
      if (original) pageFn.mockImplementation(original as (path: string) => Promise<unknown>);
      errSpy.mockRestore();
      warnSpy.mockRestore();
    }
  }, 20000);

});
