/**
 * Smoke tests: every page is rendered with the REAL API (http://localhost:4000) and a real,
 * freshly registered user. Start the API first (see README). They catch runtime crashes,
 * wrong props and broken data wiring that the type checker cannot see.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/ui/toast";
import { LanguageProvider } from "@/components/i18n/language-provider";
import { setAccessToken } from "@/lib/api/client";
import { WorkspaceProvider } from "@/components/workspace/workspace-provider";

const API = process.env.TEST_API_ORIGIN ?? "http://localhost:4000";
const push = vi.fn();
const replace = vi.fn();
let routeParams: Record<string, string> = {};
let search = new URLSearchParams();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace }),
  usePathname: () => "/",
  useParams: () => routeParams,
  useSearchParams: () => search,
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));

const user = { id: "u1", email: "smoke@example.com", name: "Sara", timezone: "Asia/Tehran", role: "user" as const, emailVerified: true, emailVerifiedAt: new Date().toISOString(), createdAt: new Date().toISOString() };
vi.mock("@/lib/auth/auth-context", () => ({
  useAuth: () => ({ status: "authenticated", user, login: vi.fn(), register: vi.fn(), logout: vi.fn(), updateUser: vi.fn() }),
}));

// The app calls relative URLs ("/api/v1/..."); in tests they go straight to the API.
const realFetch = globalThis.fetch;
globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
  realFetch(typeof input === "string" && input.startsWith("/") ? `${API}${input}` : input, init)) as typeof fetch;

async function call<T>(token: string, method: string, path: string, body?: unknown): Promise<T> {
  const res = await realFetch(`${API}/api/v1${path}`, {
    method,
    headers: { "content-type": "application/json", "x-nexora-client": "web", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const json = await res.json();
  if (!json.success) throw new Error(`${method} ${path}: ${JSON.stringify(json.error)}`);
  return json.data as T;
}

let goalId = "";

beforeAll(async () => {
  const session = await call<{ accessToken: string }>("", "POST", "/auth/register", {
    email: `smoke-${Date.now()}@example.com`,
    password: "correct-horse-battery",
    name: "Sara",
    timezone: "Asia/Tehran",
  });
  setAccessToken(session.accessToken);
  const token = session.accessToken;

  const deadline = new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10);
  const draft = await call<{ id: string }>(token, "POST", "/ai/goals/plan", { goal: "Prepare for a technical internship", deadline, weeklyHours: 8 });
  const applied = await call<{ goalId: string }>(token, "POST", `/ai/drafts/${draft.id}/apply`);
  goalId = applied.goalId;
  await call(token, "POST", "/tasks", { title: "Write abstract", priority: "high" });
});

beforeEach(() => {
  routeParams = {};
  search = new URLSearchParams();
  // The smoke-test assertions are written in English; match the app's locale context.
  window.localStorage.setItem("nexora-locale", "en");
  push.mockClear();
  replace.mockClear();
});

function renderPage(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <LanguageProvider>
      <QueryClientProvider client={client}>
        <ToastProvider><WorkspaceProvider>{ui}</WorkspaceProvider></ToastProvider>
      </QueryClientProvider>
    </LanguageProvider>,
  );
}

const errors: unknown[][] = [];
beforeAll(() => {
  vi.spyOn(console, "error").mockImplementation((...args) => {
    errors.push(args);
  });
});

describe("pages render with real data", () => {
  it("agent center renders the mission composer and execution controls", async () => {
    const { default: Page } = await import("@/app/(app)/agent/page");
    renderPage(<Page />);
    expect(await screen.findByRole("heading", { name: "Agent Center" }, { timeout: 10_000 })).toBeTruthy();
    expect(screen.getByLabelText("Mission objective")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Start mission" })).toBeTruthy();
  });

  it("overview", async () => {
    const { default: Page } = await import("@/app/(app)/page");
    renderPage(<Page />);
    expect(await screen.findByText("Today’s schedule", {}, { timeout: 10_000 })).toBeTruthy();
    expect(screen.getByText("Next priorities")).toBeTruthy();
  });


  it("today: renders the unified daily workspace", async () => {
    const { default: Page } = await import("@/app/(app)/today/page");
    renderPage(<Page />);
    expect(await screen.findByRole("heading", { name: "Today" }, { timeout: 10_000 })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Events & focus blocks" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Focus list" })).toBeTruthy();
  });

  it("tasks: list, create, complete", async () => {
    const { default: Page } = await import("@/app/(app)/tasks/page");
    renderPage(<Page />);
    expect(await screen.findByText("Write abstract", {}, { timeout: 10_000 })).toBeTruthy();

    const ui = userEvent.setup();
    await ui.click(screen.getByRole("button", { name: "New task" }));
    const dialog = await screen.findByRole("dialog");
    await ui.type(within(dialog).getByLabelText("Title"), "Book the exam");
    await ui.click(within(dialog).getByRole("button", { name: "Create task" }));
    expect(await screen.findByText("Book the exam", {}, { timeout: 10_000 })).toBeTruthy();

    await ui.click(screen.getByLabelText("Complete Book the exam"));
    await ui.click(screen.getByRole("tab", { name: "Completed" }));
    expect(await screen.findByText("Book the exam", {}, { timeout: 10_000 })).toBeTruthy();
  });

  it("my work reads the unified-work API response and renders personal tasks", async () => {
    const { default: Page } = await import("@/app/(app)/my-work/page");
    renderPage(<Page />);

    expect(await screen.findByText("Write abstract", {}, { timeout: 10_000 })).toBeTruthy();
    expect(screen.getByText("Open tasks")).toBeTruthy();
    expect(screen.getAllByText("Personal").length).toBeGreaterThan(0);
    expect(screen.getByRole("tab", { name: /All work/i })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Search work items" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Complete Write abstract" })).toBeTruthy();
  });

  it("tasks: edit dialog saves", async () => {
    const { default: Page } = await import("@/app/(app)/tasks/page");
    renderPage(<Page />);
    const ui = userEvent.setup();
    await ui.click(await screen.findByText("Write abstract", {}, { timeout: 10_000 }));
    const dialog = await screen.findByRole("dialog");
    const title = within(dialog).getByLabelText("Title");
    await ui.clear(title);
    await ui.type(title, "Write abstract v2");
    await ui.click(within(dialog).getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("Write abstract v2", {}, { timeout: 10_000 })).toBeTruthy();
  });

  it("goals list and detail", async () => {
    const { default: List } = await import("@/app/(app)/goals/page");
    const first = renderPage(<List />);
    expect(await screen.findByText("Prepare for a technical internship", {}, { timeout: 10_000 })).toBeTruthy();
    first.unmount();

    routeParams = { id: goalId };
    const { default: Detail } = await import("@/app/(app)/goals/[id]/page");
    renderPage(<Detail />);
    expect(await screen.findByRole("heading", { name: "Milestones" }, { timeout: 10_000 })).toBeTruthy();
    expect((await screen.findAllByText(/Foundations/i, {}, { timeout: 10_000 })).length).toBeGreaterThan(0);
  });

  it("calendar: switches views and prefills a selected hour", async () => {
    const { default: Page } = await import("@/app/(app)/calendar/page");
    renderPage(<Page />);
    const ui = userEvent.setup();

    await ui.click(await screen.findByRole("tab", { name: "Day" }));
    expect(screen.getByText("Daily timeline")).toBeTruthy();
    expect(screen.getByText("Quick Filters")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Upcoming" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Tasks Today" })).toBeTruthy();
    await ui.click(screen.getByRole("button", { name: "Add block at 9 AM" }));
    const dialog = await screen.findByRole("dialog");
    expect((within(dialog).getByLabelText("Starts") as HTMLInputElement).value).toBe("09:00");
    await ui.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await ui.click(screen.getByRole("tab", { name: "Month" }));
    expect(screen.getByRole("tab", { name: "Month" }).getAttribute("aria-selected")).toBe("true");
    await ui.click(screen.getByRole("tab", { name: "Week" }));
    expect(screen.getByRole("tab", { name: "Week" }).getAttribute("aria-selected")).toBe("true");
  });

  it("calendar: auto-schedule proposes and saves blocks", async () => {
    const { default: Page } = await import("@/app/(app)/calendar/page");
    renderPage(<Page />);
    const ui = userEvent.setup();
    await ui.click(await screen.findByRole("button", { name: /Auto-schedule/ }));
    const dialog = await screen.findByRole("dialog", {}, { timeout: 10_000 });
    const save = await within(dialog).findByRole("button", { name: /^Add \d+ blocks$/ }, { timeout: 15_000 });
    await waitFor(() => expect((save as HTMLButtonElement).disabled).toBe(false));
    await ui.click(save);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull(), { timeout: 10_000 });
  });

  it("planner: wizard generates an editable draft", async () => {
    const { default: Page } = await import("@/app/(app)/planner/page");
    renderPage(<Page />);
    const ui = userEvent.setup();
    await ui.type(await screen.findByLabelText("What do you want to achieve?"), "Learn to run a half marathon");
    await ui.click(screen.getByRole("button", { name: /Generate plan/ }));
    expect(await screen.findByText(/nothing is saved yet/i, {}, { timeout: 15_000 })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Create goal and tasks" })).toBeTruthy();
    await ui.click(screen.getByRole("button", { name: "Create goal and tasks" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith(expect.stringMatching(/^\/goals\//)), { timeout: 15_000 });
  });

  it("assistant: chat answers and conversations can be renamed and deleted", async () => {
    const { default: Page } = await import("@/app/(app)/assistant/page");
    renderPage(<Page />);
    const ui = userEvent.setup();
    await ui.type(await screen.findByLabelText("Message the assistant"), "What should I focus on today?{Enter}");
    expect(await screen.findByText("What should I focus on today?", {}, { timeout: 10_000 })).toBeTruthy();
    await waitFor(() => expect(document.body.textContent).not.toMatch(/Thinking/), { timeout: 15_000 });

    await ui.click(screen.getByRole("button", { name: /History/ }));
    await ui.click(await screen.findByLabelText("Conversation options"));
    await ui.click(screen.getByRole("menuitem", { name: "Rename" }));
    const renameDialog = await screen.findByRole("dialog");
    const renameInput = within(renameDialog).getByLabelText("Conversation title");
    await ui.clear(renameInput);
    await ui.type(renameInput, "Focus planning");
    await ui.click(within(renameDialog).getByRole("button", { name: "Save title" }));
    expect(await screen.findByText("Focus planning", {}, { timeout: 10_000 })).toBeTruthy();

    await ui.click(screen.getByRole("button", { name: /History/ }));
    await ui.click(await screen.findByLabelText("Conversation options"));
    await ui.click(screen.getByRole("menuitem", { name: "Delete conversation" }));
    const deleteDialog = await screen.findByRole("dialog");
    await ui.click(within(deleteDialog).getByRole("button", { name: "Delete conversation" }));
    expect(await screen.findByText("Your workspace, moving forward.", {}, { timeout: 10_000 })).toBeTruthy();
  });

  it("settings", async () => {
    const { default: Page } = await import("@/app/(app)/settings/page");
    renderPage(<Page />);
    expect(await screen.findByText("Weekly availability", {}, { timeout: 10_000 })).toBeTruthy();
    expect(await screen.findByLabelText("Monday start", {}, { timeout: 10_000 })).toBeTruthy();
    expect(await screen.findByText("Signed-in devices", {}, { timeout: 10_000 })).toBeTruthy();
  });

  it("forgot password: submits a privacy-preserving reset request", async () => {
    const { default: Page } = await import("@/app/(auth)/forgot-password/page");
    renderPage(<Page />);
    const ui = userEvent.setup();
    await ui.type(screen.getByLabelText("Account email"), "unknown-smoke@example.com");
    await ui.click(screen.getByRole("button", { name: "Send reset link" }));
    expect(await screen.findByText("Reset request received", {}, { timeout: 10_000 })).toBeTruthy();
  });

  it("logged no React errors", () => {
    const real = errors.filter((e) => !String(e[0]).includes("not wrapped in act"));
    expect(real, real.map((e) => String(e[0]).slice(0, 200)).join("\n")).toEqual([]);
  });
});
