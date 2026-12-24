/**
 * Round 6.2 Phase 2 — real AssistantProductPage + real Chat Run Manager.
 * Only the API/provider boundary is controlled; creation goes through the same call the
 * page uses in production (api.post /ai/conversations) and stays pending via a deferred.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/components/i18n/language-provider";
import { AssistantProductPage as AssistantPage } from "@/components/product/assistant-page";
import { resetChatRuns } from "@/features/assistant/chat-run-manager";

const now = () => new Date().toISOString();
type Conversation = { id: string; title: string; createdAt: string; updatedAt: string; lastMessageAt: string };
const conv = (id: string, title: string): Conversation => ({ id, title, createdAt: now(), updatedAt: now(), lastMessageAt: now() });

const store = {
  conversations: [] as Conversation[],
  messages: {} as Record<string, Array<{ id: string; role: "user" | "assistant"; content: string; createdAt: string }>>,
  pendingCreates: 0,
  listeners: new Set<() => void>(),
  creates: [] as Array<{ body: unknown; resolve: (value: { id: string }) => void; reject: (error: unknown) => void }>,
  notify() { for (const listener of this.listeners) listener(); },
};
(globalThis as unknown as { __p2: typeof store }).__p2 = store;

const user = { id: "u1", email: "p2@example.com", name: "Sara", timezone: "Asia/Tehran", role: "user" as const, emailVerified: true, emailVerifiedAt: now(), createdAt: now() };

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/assistant", useParams: () => ({}), useSearchParams: () => new URLSearchParams() }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("@/lib/auth/auth-context", () => ({ useAuth: () => ({ status: "authenticated", user, login: vi.fn(), register: vi.fn(), logout: vi.fn(), updateUser: vi.fn() }) }));
vi.mock("@/components/workspace/workspace-provider", () => ({
  useWorkspace: () => ({ workspaces: [{ id: "w1", name: "Personal", type: "personal" }], activeWorkspace: { id: "w1", name: "Personal", type: "personal" }, selectedWorkspaceId: "w1", isLoading: false, selectWorkspace: vi.fn() }),
}));
vi.mock("@/features/ai/queries", async () => {
  const React = await import("react");
  const subscribe = (listener: () => void) => { store.listeners.add(listener); return () => { store.listeners.delete(listener); }; };
  const EMPTY: never[] = [];
  const useConversations = () => ({ data: React.useSyncExternalStore(subscribe, () => store.conversations, () => store.conversations), isPending: false, refetch: vi.fn() });
  const useConversationMessages = (id?: string | null) => ({
    data: React.useSyncExternalStore(subscribe, () => (id ? store.messages[id] ?? EMPTY : EMPTY), () => EMPTY),
    isPending: false,
  });
  const noop = () => ({ mutateAsync: vi.fn(async () => ({})), isPending: false });
  return {
    useConversations, useConversationMessages,
    usePendingActions: () => ({ data: [], isPending: false }),
    // Independent from api.post on purpose: exactly like production.
    useCreateConversation: () => ({ mutateAsync: vi.fn(async () => ({ id: "unused" })), isPending: false }),
    useDeleteConversation: noop, useRenameConversation: noop, useApproveAction: noop, useRejectAction: noop,
  };
});

type StreamCall = { body: { conversationId?: string; message?: string }; signal: AbortSignal; emit: (d: string) => void; fail: (e: Error) => void; finish: () => void };
const streamCalls: StreamCall[] = [];

vi.mock("@/lib/api/client", () => {
  const stream = (_path: string, body: { conversationId?: string }, onDelta?: (d: string) => void, signal?: AbortSignal) =>
    new Promise((resolve, reject) => {
      streamCalls.push({ body, signal: signal ?? new AbortController().signal, emit: (d) => onDelta?.(d), fail: reject, finish: () => resolve({ messageId: `m${streamCalls.length}` }) });
    });
  return {
    api: {
      stream,
      get: vi.fn(async () => []),
      post: vi.fn((path: string, body: unknown) => {
        if (path.includes("/ai/conversations")) {
          store.pendingCreates += 1; store.notify();
          return new Promise((resolve, reject) => {
            store.creates.push({
              body,
              resolve: (value) => { store.pendingCreates = Math.max(0, store.pendingCreates - 1); store.notify(); resolve(value); },
              reject: (error) => { store.pendingCreates = Math.max(0, store.pendingCreates - 1); store.notify(); reject(error); },
            });
          });
        }
        return Promise.resolve({});
      }),
      patch: vi.fn(async () => ({})), delete: vi.fn(async () => ({})),
      page: vi.fn(async () => ({ data: [], meta: { page: 1, pageSize: 20, total: 0, totalPages: 0 } })),
    },
    setAccessToken: vi.fn(), ApiError: class ApiError extends Error {},
  };
});

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<StrictMode><QueryClientProvider client={client}><LanguageProvider><AssistantPage /></LanguageProvider></QueryClientProvider></StrictMode>);
}

const composer = () => screen.getByRole("textbox", { name: /Message the assistant|پیام به دستیار/ }) as HTMLTextAreaElement;
const newChat = () => screen.getByRole("button", { name: /New chat|گفتگوی جدید|چت جدید/i }) as HTMLButtonElement;
const stopButton = () => screen.queryByRole("button", { name: /Stop response|توقف پاسخ/ });

async function flush() { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); }
async function resolveCreate(index: number, id: string) {
  await act(async () => { store.creates[index]!.resolve({ id }); await Promise.resolve(); });
  await flush();
}
async function send(text: string) {
  await userEvent.type(composer(), text);
  const before = streamCalls.length + store.creates.length;
  await userEvent.keyboard("{Enter}");
  await waitFor(() => expect(streamCalls.length + store.creates.length).toBeGreaterThan(before));
}

beforeEach(() => {
  streamCalls.length = 0;
  store.conversations = []; store.messages = {}; store.pendingCreates = 0; store.creates.length = 0; store.listeners.clear();
  resetChatRuns();
});
afterEach(() => { resetChatRuns(); });

describe("S1 — navigation while a creation is pending", () => {
  it("locks New Chat until the real id arrives, then frees it without locking the stream", async () => {
    store.conversations = [conv("c0", "Previous conversation")];
    renderPage(); await flush();
    await userEvent.click(newChat()); await flush();

    await send("A question");
    await waitFor(() => expect(store.creates.length).toBe(1));
    expect(newChat().disabled).toBe(true);
    await userEvent.click(newChat()); await flush();
    expect(store.creates.length).toBe(1);
    expect(composer().value).toBe("");

    await resolveCreate(0, "c1");
    await waitFor(() => expect(streamCalls.length).toBe(1));
    const first = streamCalls[0]!;
    expect(first.body.conversationId).toBe("c1");
    expect(newChat().disabled).toBe(false);
    await act(async () => { first.emit("A1"); });
    await waitFor(() => expect(screen.getByText(/A1/)).toBeTruthy());
    expect(newChat().disabled).toBe(false);
    expect(first.signal.aborted).toBe(false);
  });
});

describe("S2 — New Chat during a stream, and after settle", () => {
  it("keeps a fresh panel through late data and sends B to its own conversation", async () => {
    store.conversations = [conv("c0", "Previous conversation")];
    renderPage(); await flush();
    await userEvent.click(newChat()); await flush();

    await send("A question");
    await waitFor(() => expect(store.creates.length).toBe(1));
    await resolveCreate(0, "c1");
    await waitFor(() => expect(streamCalls.length).toBe(1));
    const first = streamCalls[0]!;
    await act(async () => { first.emit("A1"); });
    await waitFor(() => expect(screen.getByText(/A1/)).toBeTruthy());

    await userEvent.click(newChat()); await flush();
    expect(first.signal.aborted).toBe(false);
    expect(screen.queryByText(/A1/)).toBeNull();
    expect(stopButton()).toBeNull();
    expect(composer().value).toBe("");

    await act(async () => { first.emit("A2"); });
    store.conversations = [conv("c0", "Previous conversation"), conv("c1", "A question")];
    store.notify(); await flush();
    expect(screen.queryByText(/A2/)).toBeNull();
    expect(first.signal.aborted).toBe(false);

    await send("B question");
    await waitFor(() => expect(store.creates.length).toBe(2));
    await resolveCreate(1, "c2");
    await waitFor(() => expect(streamCalls.length).toBe(2));
    const second = streamCalls[1]!;
    expect(second.body.conversationId).toBe("c2");
    expect(streamCalls.filter((call) => call.body.conversationId === "c2").length).toBe(1);
    await act(async () => { second.emit("B1"); });
    await waitFor(() => expect(screen.getByText(/B1/)).toBeTruthy());
    expect(screen.queryByText(/A1/)).toBeNull();
  });

  it("stays fresh after settle and ignores the late stored copy", async () => {
    renderPage(); await flush();
    await send("A question");
    await waitFor(() => expect(store.creates.length).toBe(1));
    await resolveCreate(0, "c1");
    await waitFor(() => expect(streamCalls.length).toBe(1));
    const first = streamCalls[0]!;
    await act(async () => { first.emit("A answer"); await Promise.resolve(); first.finish(); });
    await waitFor(() => expect(screen.getByText(/A answer/)).toBeTruthy());

    await userEvent.click(newChat()); await flush();
    expect(screen.queryByText(/A answer/)).toBeNull();
    store.messages = { c1: [{ id: "m1", role: "assistant", content: "A answer", createdAt: now() }] };
    store.conversations = [conv("c1", "A question")];
    store.notify(); await flush();
    expect(screen.queryByText(/A answer/)).toBeNull();
  });
});

describe("S4 — Stop belongs to one conversation", () => {
  it("aborts only B and keeps A streaming", async () => {
    store.conversations = [conv("c1", "Conversation one"), conv("c2", "Conversation two")];
    const view = renderPage(); await flush();
    const ui = userEvent.setup();

    await ui.click(screen.getByRole("button", { name: /Conversation one/ })); await flush();
    await send("first thread");
    await waitFor(() => expect(streamCalls.length).toBe(1));
    const streamA = streamCalls[0]!;
    expect(streamA.body.conversationId).toBe("c1");

    await ui.click(screen.getByRole("button", { name: /Conversation two/ })); await flush();
    await send("second thread");
    await waitFor(() => expect(streamCalls.length).toBe(2));
    const streamB = streamCalls[1]!;
    expect(streamB.body.conversationId).toBe("c2");

    await act(async () => { streamA.emit("A1"); streamB.emit("B1"); });
    await ui.click(screen.getByRole("button", { name: /Stop response|توقف پاسخ/ }));
    await waitFor(() => expect(streamB.signal.aborted).toBe(true));
    expect(streamA.signal.aborted).toBe(false);
    await act(async () => { streamB.emit("late B delta"); });
    expect(screen.queryByText(/late B delta/)).toBeNull();
    view.unmount();
    expect(streamA.signal.aborted).toBe(false);
  });
});

describe("S5 — returning to a pending creation", () => {
  it("reuses the same creation and never sends the turn twice", async () => {
    const view = renderPage(); await flush();
    await send("A question");
    await waitFor(() => expect(store.creates.length).toBe(1));

    view.unmount();
    await resolveCreate(0, "c1");
    await waitFor(() => expect(streamCalls.length).toBe(1));
    const first = streamCalls[0]!;
    await act(async () => { first.emit("A1"); });

    renderPage();
    await waitFor(() => expect(screen.getByText(/A1/)).toBeTruthy());
    expect(store.creates.length).toBe(1);
    expect(streamCalls.length).toBe(1);
    expect(first.signal.aborted).toBe(false);
  });
});
