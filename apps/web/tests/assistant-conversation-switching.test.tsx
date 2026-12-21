/**
 * Round 5 A0.5:C1/C2/C3 — real conversation switching while a response streams.
 * The page is the real component; only the network layer and the session are stubbed,
 * and the stream is a deterministic barrier.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/components/i18n/language-provider";
import { AssistantProductPage } from "@/components/product/assistant-page";
import { resetChatRuns } from "@/features/assistant/chat-run-manager";

const user = {
  id: "u1", email: "switch@example.com", name: "Sara", timezone: "Asia/Tehran",
  role: "user" as const, emailVerified: true, emailVerifiedAt: new Date().toISOString(), createdAt: new Date().toISOString(),
};

const iso = new Date().toISOString();
const conversations = [
  { id: "cA", title: "Alpha", createdAt: iso, updatedAt: iso, lastMessageAt: iso, messageCount: 1 },
  { id: "cB", title: "Beta", createdAt: iso, updatedAt: iso, lastMessageAt: iso, messageCount: 1 },
];

type StoredMessage = { id: string; role: "user" | "assistant"; content: string; createdAt: string; toolsUsed: string[]; actions: never[] };
const messagesByConversation: Record<string, StoredMessage[]> = {
  cA: [{ id: "mA1", role: "assistant", content: "Alpha history", createdAt: iso, toolsUsed: [], actions: [] }],
  cB: [{ id: "mB1", role: "assistant", content: "Beta history", createdAt: iso, toolsUsed: [], actions: [] }],
};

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
let selectedConversationId: string | null = null;
vi.mock("@/features/ai/queries", () => ({
  useConversations: () => ({ data: conversations, isPending: false, refetch: vi.fn() }),
  useConversationMessages: (id: string | null) => ({ data: id ? messagesByConversation[id] ?? [] : [], isPending: false }),
  usePendingActions: () => ({ data: [], isPending: false }),
  useCreateConversation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeleteConversation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useRenameConversation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useApproveAction: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useRejectAction: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

type Stream = { body: { conversationId?: string; message?: string }; signal: AbortSignal; emit: (delta: string) => void; finish: () => void; fail: (error: Error) => void };
const streams: Stream[] = [];

vi.mock("@/lib/api/client", () => ({
  api: {
    stream: (_path: string, body: { conversationId?: string; message?: string }, onDelta?: (delta: string) => void, signal?: AbortSignal) =>
      new Promise((resolve, reject) => {
        streams.push({
          body, signal: signal ?? new AbortController().signal,
          emit: (delta) => onDelta?.(delta),
          finish: () => resolve({ messageId: "m", conversationId: body.conversationId, answer: "done" }),
          fail: reject,
        });
      }),
    get: vi.fn(async () => []),
    page: vi.fn(async () => ({ items: [], total: 0 })),
    post: vi.fn(async () => ({ id: "cNew" })),
    patch: vi.fn(async () => ({})),
    delete: vi.fn(async () => ({})),
  },
  setAccessToken: vi.fn(),
  ApiError: class ApiError extends Error {},
}));

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <StrictMode>
      <QueryClientProvider client={client}>
        <LanguageProvider><AssistantProductPage /></LanguageProvider>
      </QueryClientProvider>
    </StrictMode>,
  );
}

const composer = () => screen.getByRole("textbox", { name: /Message the assistant|پیام به دستیار/ });

async function sendIn(text: string) {
  const before = streams.length;
  await userEvent.type(composer(), text);
  await userEvent.keyboard("{Enter}");
  await waitFor(() => expect(streams.length).toBe(before + 1));
  return streams.at(-1)!;
}

async function openConversation(title: string) {
  const row = await screen.findByRole("button", { name: new RegExp(title) });
  await userEvent.click(row);
  await waitFor(() => expect(screen.getByText(new RegExp(`${title} history`))).toBeTruthy());
}

beforeEach(() => { streams.length = 0; selectedConversationId = null; resetChatRuns(); });
afterEach(() => resetChatRuns());

describe("A0.5 — switching conversations while a response streams", () => {
  it("C1: opens B while A streams, keeps A alive, and never leaks A's text into B", async () => {
    renderPage();
    await openConversation("Alpha");
    const a = await sendIn("plan alpha");
    a.emit("A partial");
    await waitFor(() => expect(screen.getByText(/A partial/)).toBeTruthy());

    // The navigation controls are usable while A is streaming.
    const newChat = screen.getAllByRole("button", { name: /New conversation|گفتگوی جدید/ })[0]!;
    expect((newChat as HTMLButtonElement).disabled).toBe(false);
    const beta = screen.getByRole("button", { name: /Beta/ });
    expect((beta as HTMLButtonElement).disabled).toBe(false);

    await userEvent.click(beta);
    await waitFor(() => expect(screen.getByText(/Beta history/)).toBeTruthy());
    expect(screen.queryByText(/A partial/)).toBeNull();
    expect(a.signal.aborted).toBe(false);

    a.emit(" still streaming");
    expect(screen.queryByText(/still streaming/)).toBeNull();
    expect(screen.getByText(/Beta history/)).toBeTruthy();

    await openConversation("Alpha");
    await waitFor(() => expect(screen.getByText(/A partial still streaming/)).toBeTruthy());
    expect(streams.length).toBe(1);
  });

  it("C2: a second conversation can send while the first is active, and both stay independent", async () => {
    renderPage();
    await openConversation("Alpha");
    const a = await sendIn("alpha question");
    a.emit("A1");

    await openConversation("Beta");
    const b = await sendIn("beta question");
    expect(streams.length).toBe(2);
    expect(streams[1]!.body.conversationId).toBe("cB");
    b.emit("B1");

    b.finish();
    await waitFor(() => expect(screen.getByText(/B1/)).toBeTruthy());
    expect(a.signal.aborted).toBe(false);
    a.emit("A2");
    a.finish();
    await waitFor(() => expect(streams.length).toBe(2));
  });

  it("C3: Stop cancels only the selected conversation", async () => {
    renderPage();
    await openConversation("Alpha");
    const a = await sendIn("alpha");
    a.emit("A streaming");
    await openConversation("Beta");
    const b = await sendIn("beta");
    b.emit("B streaming");

    const stop = await screen.findByRole("button", { name: /Stop response|توقف پاسخ/ });
    await userEvent.click(stop);
    await waitFor(() => expect(b.signal.aborted).toBe(true));
    expect(a.signal.aborted).toBe(false);

    a.emit("A done streaming");
    a.finish();
    await waitFor(() => expect(screen.getByText(/Beta history/)).toBeTruthy());
  });
});
