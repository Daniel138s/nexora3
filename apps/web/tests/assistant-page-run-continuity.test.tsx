/**
 * Real React component test for A0: the assistant request must survive leaving and
 * returning to the page. The stream is a controllable barrier (no sleeps); the page
 * is rendered twice around an unmount to simulate an in-app navigation, inside
 * StrictMode so the double-mount cannot corrupt the run.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/components/i18n/language-provider";
import { AssistantProductPage as AssistantPage } from "@/components/product/assistant-page";
import { resetChatRuns, trackedChatRunCount } from "@/features/assistant/chat-run-manager";

const user = {
  id: "u1",
  email: "a0@example.com",
  name: "Sara",
  timezone: "Asia/Tehran",
  role: "user" as const,
  emailVerified: true,
  emailVerifiedAt: new Date().toISOString(),
  createdAt: new Date().toISOString(),
};

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/assistant",
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));
vi.mock("@/lib/auth/auth-context", () => ({
  useAuth: () => ({ status: "authenticated", user, login: vi.fn(), register: vi.fn(), logout: vi.fn(), updateUser: vi.fn() }),
}));
vi.mock("@/components/workspace/workspace-provider", () => ({
  useWorkspace: () => ({
    workspaces: [{ id: "w1", name: "Personal", type: "personal" }],
    activeWorkspace: { id: "w1", name: "Personal", type: "personal" },
    selectedWorkspaceId: "w1",
    isLoading: false,
    selectWorkspace: vi.fn(),
  }),
}));
vi.mock("@/features/ai/queries", () => ({
  useConversations: () => ({ data: [], isPending: false, refetch: vi.fn() }),
  useConversationMessages: () => ({ data: [], isPending: false }),
  usePendingActions: () => ({ data: [], isPending: false }),
  useCreateConversation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeleteConversation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useRenameConversation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useApproveAction: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useRejectAction: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

type StreamCall = { body: unknown; signal: AbortSignal; emit: (delta: string) => void; fail: (error: Error) => void; finish: () => void };

const streamCalls: StreamCall[] = [];

vi.mock("@/lib/api/client", () => {
  const stream = (
    _path: string,
    body: unknown,
    onDelta?: (delta: string) => void,
    signal?: AbortSignal,
  ) =>
    new Promise((resolve, reject) => {
      const call: StreamCall = {
        body,
        signal: signal ?? new AbortController().signal,
        emit: (delta) => onDelta?.(delta),
        fail: reject,
        finish: () => resolve({ messageId: "m1", conversationId: "c1", answer: "done" }),
      };
      streamCalls.push(call);
    });
  return {
    api: {
      stream,
      get: vi.fn(async () => []),
      post: vi.fn(async () => ({ id: "c1", title: "t" })),
      patch: vi.fn(async () => ({})),
      delete: vi.fn(async () => ({})),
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

async function send(text: string) {
  await userEvent.type(composer(), text);
  await userEvent.keyboard("{Enter}");
  await waitFor(() => expect(streamCalls.length).toBe(1));
  return streamCalls[0]!;
}

beforeEach(() => {
  streamCalls.length = 0;
  resetChatRuns();
});
afterEach(() => {
  resetChatRuns();
});

describe("assistant page — a run outlives the page", () => {
  it("keeps streaming while the page is unmounted, then shows the partial answer and a working stop", async () => {
    const view = renderPage();
    const request = await send("plan my week");
    request.emit("half ");

    // Navigation away: the component disappears, the request must not.
    view.unmount();
    request.emit("answer");
    expect(request.signal.aborted).toBe(false);
    expect(trackedChatRunCount()).toBe(1);

    // Coming back: the partial answer and the stop control are there, and no
    // second request was created by the remount.
    renderPage();
    await waitFor(() => expect(screen.getByText(/half answer/)).toBeTruthy());
    expect(streamCalls.length).toBe(1);
    expect(screen.queryByRole("button", { name: /Stop response|توقف پاسخ/ })).toBeTruthy();

    // Stop is explicit, cancels the request and issues nothing new.
    await userEvent.click(screen.getByRole("button", { name: /Stop response|توقف پاسخ/ }));
    await waitFor(() => expect(request.signal.aborted).toBe(true));
    request.emit("late delta");
    expect(streamCalls.length).toBe(1);
    expect(screen.queryByText(/late delta/)).toBeNull();
  });

  it("shows the completed answer after returning and never re-sends the turn", async () => {
    const view = renderPage();
    const request = await send("summarise today");
    request.emit("final ");
    view.unmount();

    request.emit("text");
    request.finish();
    await waitFor(() => expect(trackedChatRunCount()).toBe(1));

    renderPage();
    await waitFor(() => expect(screen.getByText(/final text/)).toBeTruthy());
    expect(streamCalls.length).toBe(1);
  });

  it("remounting the page does not abort or duplicate an active run (remount, not conversation switching)", async () => {
    const view = renderPage();
    const request = await send("first conversation");
    request.emit("streaming ");
    view.unmount();

    // A remount while the run is active must not abort or duplicate it. Real
    // conversation switching is covered by assistant-conversation-switching.test.tsx.
    renderPage();
    expect(trackedChatRunCount()).toBe(1);
    expect(request.signal.aborted).toBe(false);
    expect(streamCalls.length).toBe(1);
  });
});
