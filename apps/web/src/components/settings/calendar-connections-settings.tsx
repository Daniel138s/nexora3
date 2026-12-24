"use client";

import { useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CalendarSync, Link2, RefreshCw } from "lucide-react";
import { useLanguage } from "@/components/i18n/language-provider";
import { ErrorState, LoadingBlock } from "@/components/ui/feedback";
import { Button, Card } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/api/client";

const SYNC_MAX_AGE_MS = 20 * 60_000;
type CalendarProvider = "google" | "microsoft";
type CalendarConnection = {
  id: string;
  provider: CalendarProvider;
  accountEmail: string;
  status: "active" | "reauth_required";
  lastSyncedAt: string | null;
  nextSyncAt: string | null;
  lastError: string | null;
};
type OAuthStart = { authorizationUrl: string; expiresInSeconds: number };
type SyncResult = { fetched: number; syncedAt: string };

const providers: Array<{ id: CalendarProvider; label: string; faLabel: string }> = [
  { id: "google", label: "Google Calendar", faLabel: "تقویم گوگل" },
  { id: "microsoft", label: "Microsoft Outlook", faLabel: "تقویم مایکروسافت" },
];

function needsSync(connection: CalendarConnection): boolean {
  return connection.status !== "active"
    || !connection.lastSyncedAt
    || Date.now() - new Date(connection.lastSyncedAt).getTime() > SYNC_MAX_AGE_MS
    || Boolean(connection.lastError);
}

export function CalendarConnectionsSettings() {
  const { t, locale } = useLanguage();
  const toast = useToast();
  const queryClient = useQueryClient();
  const connections = useQuery({
    queryKey: ["calendar-connections", "settings"],
    queryFn: () => api.get<CalendarConnection[]>("/integrations/calendars"),
    staleTime: 30_000,
  });

  useEffect(() => {
    const url = new URL(window.location.href);
    const status = url.searchParams.get("calendar");
    if (!status) return;
    if (status === "connected") {
      toast.success(t("تقویم خارجی با موفقیت متصل شد.", "External calendar connected."));
      void queryClient.invalidateQueries({ queryKey: ["calendar-connections"] });
    } else {
      toast.error(t("اتصال تقویم کامل نشد. دوباره تلاش کن یا وضعیت دسترسی را بررسی کن.", "Calendar connection did not complete. Try again or check provider permissions."));
    }
    url.searchParams.delete("calendar");
    url.searchParams.delete("provider");
    url.searchParams.delete("reason");
    window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
  }, [queryClient, t, toast]);

  const connect = useMutation({
    mutationFn: async (provider: CalendarProvider) => api.post<OAuthStart>(`/integrations/calendars/oauth/${provider}/start`, {}),
    onSuccess: ({ authorizationUrl }) => window.location.assign(authorizationUrl),
    onError: (error) => toast.error(error),
  });

  const sync = useMutation({
    mutationFn: ({ id }: { id: string }) => api.post<SyncResult>(`/integrations/calendars/${encodeURIComponent(id)}/sync`, {}),
    onSuccess: async (result) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["calendar-connections"] }),
        queryClient.invalidateQueries({ queryKey: ["calendar"] }),
        queryClient.invalidateQueries({ queryKey: ["schedule"] }),
      ]);
      toast.success(t(`همگام‌سازی انجام شد؛ ${result.fetched} رویداد بررسی شد.`, `Calendar sync completed; ${result.fetched} events checked.`));
    },
    onError: (error) => toast.error(error),
  });

  return (
    <Card>
      <div className="border-b border-line px-5 py-4">
        <h2 className="text-sm font-semibold">{t("تقویم‌های خارجی", "External calendars")}</h2>
        <p className="mt-0.5 text-xs text-muted">{t("تقویم را متصل و تازه نگه دار تا زمان‌بندی NEXORA تعارض‌ها را در نظر بگیرد.", "Connect and refresh your calendar so NEXORA can account for conflicts when scheduling.")}</p>
      </div>
      <div className="space-y-4 p-5">
        {connections.isPending ? <LoadingBlock /> : connections.isError ? (
          <ErrorState error={connections.error} onRetry={() => void connections.refetch()} />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {providers.map((provider) => {
              const connection = connections.data.find((item) => item.provider === provider.id);
              const stale = connection ? needsSync(connection) : false;
              const busy = connect.isPending || sync.isPending;
              return (
                <div key={provider.id} className="rounded-xl border border-line p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-2.5">
                      <span className="mt-0.5 rounded-lg bg-surface-soft p-2 text-muted"><CalendarSync size={16} /></span>
                      <div className="min-w-0">
                        <h3 className="text-sm font-medium">{t(provider.faLabel, provider.label)}</h3>
                        {connection ? <p className="mt-1 truncate text-xs text-muted">{connection.accountEmail}</p> : <p className="mt-1 text-xs text-muted">{t("متصل نیست", "Not connected")}</p>}
                      </div>
                    </div>
                    {connection && <span className={`rounded-full px-2 py-1 text-[10px] ${connection.status === "active" && !stale ? "bg-ok-soft text-ok" : "bg-warn-soft text-warn"}`}>
                      {connection.status !== "active" ? t("نیاز به اتصال مجدد", "Reconnect required") : stale ? t("نیاز به همگام‌سازی", "Sync needed") : t("به‌روز", "Up to date")}
                    </span>}
                  </div>
                  {connection?.lastSyncedAt && <p className="mt-3 text-[11px] text-muted">
                    {t("آخرین همگام‌سازی:", "Last synced:")} {new Intl.DateTimeFormat(locale === "fa" ? "fa-IR" : "en-GB", { dateStyle: "medium", timeStyle: "short" }).format(new Date(connection.lastSyncedAt))}
                  </p>}
                  {connection?.lastError && <p className="mt-2 flex items-start gap-1.5 text-[11px] text-warn"><AlertTriangle size={13} className="mt-0.5 shrink-0" />{t("همگام‌سازی اخیر ناموفق بود؛ دوباره تلاش کن یا اتصال را برقرار کن.", "The latest sync failed. Retry or reconnect the account.")}</p>}
                  <div className="mt-4 flex flex-wrap gap-2">
                    {!connection ? (
                      <Button type="button" variant="secondary" disabled={busy} onClick={() => connect.mutate(provider.id)}>
                        <Link2 size={14} /> {connect.isPending ? t("در حال اتصال…", "Connecting…") : t("اتصال", "Connect")}
                      </Button>
                    ) : connection.status !== "active" ? (
                      <Button type="button" variant="secondary" disabled={busy} onClick={() => connect.mutate(provider.id)}>
                        <Link2 size={14} /> {t("اتصال مجدد", "Reconnect")}
                      </Button>
                    ) : (
                      <Button type="button" variant="secondary" disabled={busy} onClick={() => sync.mutate({ id: connection.id })}>
                        <RefreshCw size={14} /> {sync.isPending ? t("در حال همگام‌سازی…", "Syncing…") : t("همگام‌سازی", "Sync now")}
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
        <p className="text-[11px] leading-5 text-muted">{t("برای جلوگیری از ثبت روی دادهٔ قدیمی، زمان‌بندی تا همگام‌سازی موفق تقویم متصل متوقف می‌شود.", "Scheduling pauses when a connected calendar is stale, rather than risk booking against outdated availability.")}</p>
      </div>
    </Card>
  );
}
