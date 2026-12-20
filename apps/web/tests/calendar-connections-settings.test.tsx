import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/components/i18n/language-provider";
import { ToastProvider } from "@/components/ui/toast";
import { CalendarConnectionsSettings } from "@/components/settings/calendar-connections-settings";

const { getMock, postMock } = vi.hoisted(() => ({ getMock: vi.fn(), postMock: vi.fn() }));
vi.mock("@/lib/api/client", () => ({
  api: { get: getMock, post: postMock },
  ApiError: class ApiError extends Error {},
}));

function renderSettings() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <LanguageProvider>
        <ToastProvider><CalendarConnectionsSettings /></ToastProvider>
      </LanguageProvider>
    </QueryClientProvider>,
  );
}

describe("calendar connection recovery controls", () => {
  it("offers a manual sync for an outdated connection and refreshes schedule queries", async () => {
    getMock.mockResolvedValue([{
      id: "connection-1",
      provider: "google",
      accountEmail: "test@example.invalid",
      status: "active",
      lastSyncedAt: new Date(Date.now() - 30 * 60_000).toISOString(),
      nextSyncAt: "2026-12-16T10:15:00.000Z",
      lastError: null,
    }]);
    postMock.mockResolvedValue({ fetched: 12, syncedAt: new Date().toISOString() });
    renderSettings();

    const syncButton = await screen.findByRole("button", { name: /sync now/i });
    fireEvent.click(syncButton);

    await waitFor(() => expect(postMock).toHaveBeenCalledWith("/integrations/calendars/connection-1/sync", {}));
    expect((await screen.findByRole("status")).textContent).toMatch(/sync completed/i);
  });

  it("shows a reconnect action when provider authorization has expired", async () => {
    getMock.mockResolvedValueOnce([{
      id: "connection-2",
      provider: "microsoft",
      accountEmail: "test@example.invalid",
      status: "reauth_required",
      lastSyncedAt: "2026-12-16T11:50:00.000Z",
      nextSyncAt: null,
      lastError: "refresh_token_rejected",
    }]);
    renderSettings();

    expect(await screen.findByRole("button", { name: /reconnect/i })).toBeTruthy();
    expect(screen.getByText(/reconnect required/i)).toBeTruthy();
  });
});
