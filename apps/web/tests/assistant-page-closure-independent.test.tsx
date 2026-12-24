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
  messages: {} as Record<string, Array<{ id: string; role: "user" | "assistant"; content: string; createdAt: string; actions?: unknown[]; toolsUsed?: string[] }>>,
  pendingCreates: 0,
  listeners: new Set<() => void>(),
  creates: [] as Array<{ body: unknown; resolve: (value: { id: string }) => void; reject: (error: unknown) => void }>,
  userId: "u1",
  workspaceId: "w1",
  notify() { for (const listener of this.listeners) listener(); },
};
(globalThis as unknown as { __p2: typeof store }).__p2 = store;

const user = { id: "u1", email: "p2@example.com", name: "Sara", timezone: "Asia/Tehran", role: "user" as const, emailVerified: true, emailVerifiedAt: now(), createdAt: now() };

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/assistant", useParams: () => ({}), useSearchParams: () => new URLSearchParams() }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("@/lib/auth/auth-context", async () => {
  const React = await import("react");
  const sub = (l: () => void) => { store.listeners.add(l); return () => { store.listeners.delete(l); }; };
  return { useAuth: () => { const id = React.useSyncExternalStore(sub, () => store.userId, () => store.userId); return { status: "authenticated", user: { ...user, id }, login: vi.fn(), register: vi.fn(), logout: vi.fn(), updateUser: vi.fn() }; } };
});
vi.mock("@/components/workspace/workspace-provider", async () => {
  const React = await import("react");
  const sub = (l: () => void) => { store.listeners.add(l); return () => { store.listeners.delete(l); }; };
  return { useWorkspace: () => { const id = React.useSyncExternalStore(sub, () => store.workspaceId, () => store.workspaceId); const workspace = { id, name: "Workspace", type: "personal" as const }; return { workspaces: [workspace], activeWorkspace: workspace, selectedWorkspaceId: id, isLoading: false, selectWorkspace: vi.fn() }; } };
});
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

type StreamCall = { messageId: string; body: { conversationId?: string; message?: string }; signal: AbortSignal; emit: (d: string) => void; fail: (e: Error) => void; finish: () => void };
const streamCalls: StreamCall[] = [];

vi.mock("@/lib/api/client", () => {
  const stream = (_path: string, body: { conversationId?: string }, onDelta?: (d: string) => void, signal?: AbortSignal) =>
    new Promise((resolve, reject) => {
      const messageId = `m-${streamCalls.length + 1}`;
      streamCalls.push({ messageId, body, signal: signal ?? new AbortController().signal, emit: (d) => onDelta?.(d), fail: reject, finish: () => resolve({ messageId }) });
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

describe("C1 — two conversations, reverse completion, second turns", () => {
  it("keeps both streams, stored copies and second turns separated", async () => {
    store.conversations = [conv("c1", "Alpha"), conv("c2", "Beta")];
    renderPage(); await flush();
    const ui = userEvent.setup();

    await ui.click(screen.getByRole("button", { name: /Alpha/ })); await flush();
    await send("alpha first");
    await waitFor(() => expect(streamCalls.length).toBe(1));
    const alpha = streamCalls[0]!;
    expect(alpha.body.conversationId).toBe("c1");

    await ui.click(screen.getByRole("button", { name: /Beta/ })); await flush();
    await send("beta first");
    await waitFor(() => expect(streamCalls.length).toBe(2));
    const beta = streamCalls[1]!;
    expect(beta.body.conversationId).toBe("c2");

    await act(async () => { alpha.emit("AlphaFirst"); beta.emit("BetaFirst"); });
    await waitFor(() => expect(screen.getByText(/BetaFirst/)).toBeTruthy());
    expect(screen.queryByText(/AlphaFirst/)).toBeNull();

    await ui.click(screen.getByRole("button", { name: /Alpha/ })); await flush();
    await waitFor(() => expect(screen.getByText(/AlphaFirst/)).toBeTruthy());
    expect(alpha.signal.aborted).toBe(false);

    // Reverse completion order, then the stored copy of Alpha lands.
    await act(async () => { beta.finish(); await Promise.resolve(); alpha.finish(); await Promise.resolve(); });
    store.messages = { c1: [{ id: "s1", role: "assistant", content: "AlphaFirst", createdAt: now(), actions: [], toolsUsed: [] }] };
    store.notify(); await flush();
    expect(screen.getAllByText(/AlphaFirst/).length).toBe(1);

    // Second turns in both conversations without a new creation.
    await send("alpha second");
    await waitFor(() => expect(streamCalls.length).toBe(3));
    expect(streamCalls[2]!.body.conversationId).toBe("c1");
    await act(async () => { streamCalls[2]!.emit("AlphaSecond"); streamCalls[2]!.finish(); await Promise.resolve(); });
    await waitFor(() => expect(screen.getByText(/AlphaSecond/)).toBeTruthy());

    await ui.click(screen.getByRole("button", { name: /Beta/ })); await flush();
    // Beta keeps its own settled answer; a late delta on a settled run is ignored by design.
    await act(async () => { beta.emit("BetaLate"); });
    expect(screen.queryByText(/BetaLate/)).toBeNull();
    await waitFor(() => expect(screen.getByText(/BetaFirst/)).toBeTruthy());
    expect(screen.queryByText(/AlphaSecond/)).toBeNull();
    expect(store.creates.length).toBe(0);
    expect(new Set(streamCalls.map((call) => call.messageId)).size).toBe(3);
  });
});

describe("C2 — creation rejection allows a retry", () => {
  it("frees the controls and sends the retry to the new conversation", async () => {
    renderPage(); await flush();
    await send("ask");
    await waitFor(() => expect(store.creates.length).toBe(1));
    await act(async () => { store.creates[0]!.reject(new Error("synthetic creation failure")); await Promise.resolve(); });
    await flush();
    expect(newChat().disabled).toBe(false);
    expect(composer().disabled).toBe(false);
    expect(stopButton()).toBeNull();

    await userEvent.clear(composer());
    await send("retry");
    await waitFor(() => expect(store.creates.length).toBe(2));
    await resolveCreate(1, "c2");
    await waitFor(() => expect(streamCalls.length).toBe(1));
    expect(streamCalls[0]!.body.conversationId).toBe("c2");
  });
});

describe("C3 — identity and workspace isolation", () => {
  it("does not adopt the previous workspace's id or text", async () => {
    renderPage(); await flush();
    await send("A question in w1");
    await waitFor(() => expect(store.creates.length).toBe(1));
    await act(async () => { store.workspaceId = "w2"; store.notify(); });
    await flush();
    expect(composer().value).toBe("");
    expect(stopButton()).toBeNull();

    await send("B question in w2");
    await waitFor(() => expect(store.creates.length).toBe(2));
    await resolveCreate(0, "c1");
    await flush();
    expect(composer().value).toBe("");
    await resolveCreate(1, "c2");
    await waitFor(() => expect(streamCalls.length).toBe(1));
    expect(streamCalls[0]!.body.conversationId).toBe("c2");
    expect(streamCalls.filter((call) => call.body.conversationId === "c1").length).toBe(0);
    await act(async () => { streamCalls[0]!.emit("B1"); });
    await waitFor(() => expect(screen.getByText(/B1/)).toBeTruthy());
  });

  it("clears the panel when the user changes mid-stream", async () => {
    renderPage(); await flush();
    await send("A question");
    await waitFor(() => expect(store.creates.length).toBe(1));
    await resolveCreate(0, "c1");
    await waitFor(() => expect(streamCalls.length).toBe(1));
    await act(async () => { streamCalls[0]!.emit("A1"); });
    await waitFor(() => expect(screen.getByText(/A1/)).toBeTruthy());
    await act(async () => { store.userId = "u2"; store.notify(); });
    await flush();
    expect(screen.queryByText(/A1/)).toBeNull();
    expect(composer().value).toBe("");
    expect(stopButton()).toBeNull();
  });
});
