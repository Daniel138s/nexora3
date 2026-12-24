/**
 * Round 6.2 — New Chat and answer ownership on the real Assistant page.
 *
 * The page is the real component with the real run manager; only the API/provider
 * boundary is controlled (deferred conversation creation with a reactive isPending,
 * a mutable history, per-conversation messages and a barrier stream per request).
 * No sleeps, no remount tricks, no manager mocking.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/components/i18n/language-provider";
import { AssistantProductPage as AssistantPage } from "@/components/product/assistant-page";
import { resetChatRuns, trackedChatRunCount } from "@/features/assistant/chat-run-manager";

const user = {
  id: "u1", email: "r62@example.com", name: "Sara", timezone: "Asia/Tehran", role: "user" as const,
  emailVerified: true, emailVerifiedAt: new Date().toISOString(), createdAt: new Date().toISOString(),
};

type Conversation = { id: string; title: string; updatedAt: string };
type Message = { id: string; role: "user" | "assistant"; content: string; createdAt: string; actions?: unknown[] };

const store = {
  conversations: [] as Conversation[],
  messages: {} as Record<string, Message[]>,
  pendingCreates: 0,
  listeners: new Set<() => void>(),
  creates: [] as Array<{ resolve: (value: { id: string }) => void; reject: (error: unknown) => void; body: unknown }>,
  notify() { for (const listener of this.listeners) listener(); },
};
(globalThis as unknown as { __r62: typeof store }).__r62 = store;

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/assistant",
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));
vi.mock("@/lib/auth/auth-context", () => ({
  useAuth: () => ({ status: "authenticated", user, login: vi.fn(), register: vi.fn(), logout: vi.fn(), updateUser: vi.fn() }),
}));
vi.mock("@/components/workspace/workspace-provider", () => ({
  useWorkspace: () => ({
    workspaces: [{ id: "w1", name: "Personal", type: "personal" }],
    activeWorkspace: { id: "w1", name: "Personal", type: "personal" },
    selectedWorkspaceId: "w1", isLoading: false, selectWorkspace: vi.fn(),
  }),
}));

vi.mock("@/features/ai/queries", async () => {
  const React = await import("react");
  const subscribe = (listener: () => void) => { store.listeners.add(listener); return () => { store.listeners.delete(listener); }; };
  const EMPTY: never[] = [];
  const useConversations = () => {
    const data = React.useSyncExternalStore(subscribe, () => store.conversations, () => store.conversations);
    return { data, isPending: false, refetch: vi.fn() };
  };
  const useConversationMessages = (conversationId?: string | null) => {
    const data = React.useSyncExternalStore(
      subscribe,
      () => (conversationId ? store.messages[conversationId] ?? EMPTY : EMPTY),
      () => EMPTY,
    );
    return { data, isPending: false };
  };
  const useCreateConversation = () => {
    const pending = React.useSyncExternalStore(subscribe, () => store.pendingCreates > 0, () => false);
    return {
      isPending: pending,
      mutateAsync: (body: unknown) => {
        store.pendingCreates += 1;
        store.notify();
        let resolve!: (value: { id: string }) => void;
        let reject!: (error: unknown) => void;
        const promise = new Promise<{ id: string }>((res, rej) => { resolve = res; reject = rej; });
        store.creates.push({ resolve, reject, body });
        const settle = () => { store.pendingCreates -= 1; store.notify(); };
        return promise.then(
          (value) => { settle(); store.conversations = [...store.conversations, { id: value.id, title: "New conversation", updatedAt: new Date().toISOString() }]; store.notify(); return value; },
          (error) => { settle(); throw error; },
        );
      },
    };
  };
  const noopMutation = () => ({ mutateAsync: vi.fn(async () => ({})), isPending: false });
  return {
    useConversations,
    useConversationMessages,
    usePendingActions: () => ({ data: [], isPending: false }),
    useCreateConversation,
    useDeleteConversation: noopMutation,
    useRenameConversation: noopMutation,
    useApproveAction: noopMutation,
    useRejectAction: noopMutation,
  };
});

type StreamCall = { path: string; body: { conversationId?: string; message?: string }; signal: AbortSignal; emit: (delta: string) => void; fail: (error: Error) => void; finish: () => void };
const streamCalls: StreamCall[] = [];

vi.mock("@/lib/api/client", () => {
  const stream = (path: string, body: { conversationId?: string }, onDelta?: (delta: string) => void, signal?: AbortSignal) =>
    new Promise((resolve, reject) => {
      streamCalls.push({
        path, body,
        signal: signal ?? new AbortController().signal,
        emit: (delta) => onDelta?.(delta),
        fail: reject,
        finish: () => resolve({ messageId: `m-${streamCalls.length}`, conversationId: body.conversationId, answer: "done" }),
      });
    });
  return {
    api: {
      stream,
      get: vi.fn(async () => []),
      // The page creates the conversation through this boundary (not through the
      // mutation hook), so the deferred creation and its reactive isPending live here.
      post: vi.fn((path: string, body: unknown) => {
        if (typeof path === "string" && path.includes("/ai/conversations")) {
          store.pendingCreates += 1;
          store.notify();
          return new Promise((resolve, reject) => {
            store.creates.push({
              body,
              resolve: (value: { id: string }) => { store.pendingCreates = Math.max(0, store.pendingCreates - 1); store.notify(); resolve(value); },
              reject: (error: unknown) => { store.pendingCreates = Math.max(0, store.pendingCreates - 1); store.notify(); reject(error); },
            });
          });
        }
        return Promise.resolve({});
      }),
      patch: vi.fn(async () => ({})),
      delete: vi.fn(async () => ({})),
      page: vi.fn(async () => ({ data: [], meta: { page: 1, pageSize: 20, total: 0, totalPages: 0 } })),
    },
    setAccessToken: vi.fn(),
    ApiError: class ApiError extends Error {},
  };
});

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <StrictMode>
      <QueryClientProvider client={client}>
        <LanguageProvider>
          <AssistantPage />
        </LanguageProvider>
      </QueryClientProvider>
    </StrictMode>,
  );
}

const composer = () => screen.getByRole("textbox", { name: /Message the assistant|پیام به دستیار/ });
const newChat = () => screen.getByRole("button", { name: /New chat|گفتگو(ی)? جدید|چت جدید/i });
const stopButton = () => screen.queryByRole("button", { name: /Stop response|توقف پاسخ/ });

async function flush() {
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
}

async function resolveCreate(index: number, id: string) {
  await act(async () => { store.creates[index]!.resolve({ id }); await Promise.resolve(); });
  await flush();
}

async function send(text: string) {
  const user = userEvent.setup();
  await user.type(composer(), text);
  const streamsBefore = streamCalls.length;
  const createsBefore = store.creates.length;
  await user.keyboard("{Enter}");
  // A brand-new conversation reaches the creation boundary first; an existing one goes
  // straight to the stream. Either way the send must have started exactly once.
  await waitFor(() => expect(streamCalls.length + store.creates.length).toBeGreaterThan(streamsBefore + createsBefore));
  return { streamsBefore, createsBefore };
}

beforeEach(() => {
  streamCalls.length = 0;
  store.conversations = [];
  store.messages = {};
  store.pendingCreates = 0;
  store.creates.length = 0;
  store.listeners.clear();
  resetChatRuns();
});
afterEach(() => { resetChatRuns(); });

describe("R6.2 — explicit New Chat owns a fresh request", () => {
  it("does not adopt or display the previous answer after New Chat", async () => {
    renderPage();

    // A on an empty page: the server assigns c1 and the answer streams.
    await send("A question");
    await waitFor(() => expect(store.creates.length).toBe(1));
    await resolveCreate(0, "c1");
    await waitFor(() => expect(streamCalls.length).toBe(1));
    const first = streamCalls[0]!;
    expect(first.body.conversationId).toBe("c1");
    await act(async () => { first.emit("A1"); });
    await waitFor(() => expect(screen.getByText(/A1/)).toBeTruthy());
    expect((newChat() as HTMLButtonElement).disabled).toBe(false);

    // Explicit New Chat while A is still streaming.
    await userEvent.click(newChat());
    await flush();
    expect(first.signal.aborted).toBe(false);

    // Fresh context: welcome, empty usable composer, no Stop, no A content.
    expect(screen.queryByText(/A1/)).toBeNull();
    expect(stopButton()).toBeNull();
    expect((composer() as HTMLTextAreaElement).value).toBe("");

    // A keeps streaming and the history refreshes: still not A's panel.
    await act(async () => { first.emit("A2"); });
    store.conversations = [...store.conversations];
    store.notify();
    await flush();
    expect(screen.queryByText(/A2/)).toBeNull();
    expect(first.signal.aborted).toBe(false);

    // B: a second, independent creation sending exactly once to c2.
    await send("B question");
    await waitFor(() => expect(store.creates.length).toBe(2));
    await resolveCreate(1, "c2");
    await waitFor(() => expect(streamCalls.length).toBe(2));
    const second = streamCalls[1]!;
    expect(streamCalls.length).toBe(2);
    expect(second.body.conversationId).toBe("c2");
    expect(second.body.conversationId).not.toBe("c1");
    await act(async () => { second.emit("B1"); });
    await waitFor(() => expect(screen.getByText(/B1/)).toBeTruthy());
    expect(trackedChatRunCount()).toBe(2);
  });
});
