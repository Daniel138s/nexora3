import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/components/i18n/language-provider";
import { AppShell } from "@/components/layout/app-shell";

const mocks = vi.hoisted(() => ({
  logout: vi.fn(),
  push: vi.fn(),
  replace: vi.fn(),
  mutatePreferences: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push: mocks.push, replace: mocks.replace }),
}));

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => <a href={href} {...props}>{children}</a>,
}));

vi.mock("@/lib/auth/auth-context", () => ({
  useAuth: () => ({
    user: { id: "u-1", email: "user@example.com", name: "Nexa User", role: "user", timezone: "Europe/Berlin" },
    logout: mocks.logout,
  }),
}));

vi.mock("@/features/dashboard/queries", () => ({
  useDashboard: () => ({ data: { tasks: { overdue: 0 } } }),
}));

vi.mock("@/features/settings/queries", () => ({
  useUpdatePreferences: () => ({ mutate: mocks.mutatePreferences }),
}));
vi.mock("@/components/workspace/workspace-provider", () => ({
  useWorkspace: () => ({
    workspaces: [{ id: "w-1", name: "Acme Studio", role: "owner", type: "team" }],
    activeWorkspace: { id: "w-1", name: "Acme Studio", role: "owner", type: "team", _count: { members: 1, projects: 0, tasks: 0 } },
    selectedWorkspaceId: "w-1",
    isLoading: false,
    selectWorkspace: vi.fn(),
  }),
}));

vi.mock("@/components/theme/theme-switch", () => ({
  ThemeSwitch: () => <button type="button" aria-label="Theme settings">Theme</button>,
}));

function renderShell() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <LanguageProvider>
        <AppShell><div>Workspace content</div></AppShell>
      </LanguageProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  mocks.logout.mockReset();
  mocks.push.mockReset();
  mocks.replace.mockReset();
  mocks.mutatePreferences.mockReset();
  window.localStorage.setItem("nexora-locale", "en");
  document.body.style.overflow = "";
});

describe("workspace shell accessibility and navigation", () => {
  it("provides a skip link and a clear invite action", async () => {
    renderShell();
    const skipLink = await screen.findByRole("link", { name: "Skip to main content" });
    expect(skipLink.getAttribute("href")).toBe("#main-content");
    const invite = await screen.findByRole("link", { name: "Invite teammates" });
    expect(invite.getAttribute("href")).toBe("/team?invite=1");
  });

  it("shows primary destinations and exposes secondary workspace utilities", async () => {
    renderShell();
    for (const name of ["Overview", "My Work", "Calendar", "Projects", "Goals", "AI Assistant", "Team"]) {
      expect((await screen.findAllByRole("link", { name })).length).toBeGreaterThan(0);
    }

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /More/ }));
    for (const name of ["Today", "My Tasks", "Documents", "Settings"]) {
      expect((await screen.findAllByRole("link", { name })).length).toBeGreaterThan(0);
    }
  });
});
