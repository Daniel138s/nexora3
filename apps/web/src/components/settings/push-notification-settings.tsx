"use client";

import { BellRing, CheckCircle2, LoaderCircle, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/primitives";
import { useLanguage } from "@/components/i18n/language-provider";
import { api } from "@/lib/api/client";

type PushConfig = { configured: boolean; publicKey: string | null; subscriptionCount: number };

function decodeVapidKey(value: string) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padding = "=".repeat((4 - (normalized.length % 4)) % 4);
  const binary = window.atob(normalized + padding);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes.buffer;
}

export function PushNotificationSettings() {
  const { t } = useLanguage();
  const [config, setConfig] = useState<PushConfig | null>(null);
  const [currentDeviceEnabled, setCurrentDeviceEnabled] = useState(false);
  const [permission, setPermission] = useState<NotificationPermission | "unsupported">("default");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function loadState() {
    try {
      const next = await api.get<PushConfig>("/push/config");
      setConfig(next);
      if (typeof window !== "undefined" && "Notification" in window) setPermission(Notification.permission);
      if ("serviceWorker" in navigator) {
        const registration = await navigator.serviceWorker.getRegistration("/");
        const subscription = await registration?.pushManager.getSubscription();
        setCurrentDeviceEnabled(Boolean(subscription));
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("بارگذاری تنظیمات اعلان ممکن نشد.", "Could not load notification settings."));
    }
  }

  useEffect(() => { void loadState(); }, []);

  function notifyMonitorsChanged() {
    window.dispatchEvent(new Event("nexora-push-subscription-changed"));
  }

  async function enable() {
    setPending(true);
    setError(null);
    setMessage(null);
    try {
      if (!window.isSecureContext) throw new Error(t("اعلان‌های فوری به HTTPS یا localhost نیاز دارند.", "Push notifications require HTTPS or localhost."));
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
        throw new Error(t("این مرورگر از اعلان‌های فوری وب پشتیبانی نمی‌کند.", "This browser does not support Web Push notifications."));
      }
      const serverConfig = config ?? await api.get<PushConfig>("/push/config");
      setConfig(serverConfig);
      if (!serverConfig.configured || !serverConfig.publicKey) {
        throw new Error(t("کلیدهای Web Push هنوز روی سرور NEXORA تنظیم نشده‌اند.", "Web Push keys are not configured on the NEXORA server yet."));
      }
      const allowed = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
      setPermission(allowed);
      if (allowed !== "granted") throw new Error(t("مجوز اعلان مرورگر داده نشد.", "Browser notification permission was not granted."));

      const registration = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      await navigator.serviceWorker.ready;
      let subscription = await registration.pushManager.getSubscription();
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: decodeVapidKey(serverConfig.publicKey),
        });
      }
      const json = subscription.toJSON();
      if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth) {
        throw new Error(t("اطلاعات اشتراک اعلان مرورگر کامل نیست.", "The browser returned an incomplete push subscription."));
      }
      const saved = await api.post<PushConfig>("/push/subscriptions", {
        endpoint: json.endpoint,
        keys: json.keys,
        expirationTime: subscription.expirationTime,
      });
      setConfig(saved);
      setCurrentDeviceEnabled(true);
      setMessage(t("این دستگاه متصل شد. اکنون حتی هنگام بسته بودن NEXORA اعلان دریافت می‌کنی.", "This device is connected. You can now receive notifications when NEXORA is closed."));
      notifyMonitorsChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("فعال‌سازی اعلان‌های فوری ممکن نشد.", "Could not enable push notifications."));
    } finally {
      setPending(false);
    }
  }

  async function disable() {
    setPending(true);
    setError(null);
    setMessage(null);
    try {
      const registration = await navigator.serviceWorker.getRegistration("/");
      const subscription = await registration?.pushManager.getSubscription();
      if (subscription) {
        await api.post("/push/unsubscribe", { endpoint: subscription.endpoint });
        await subscription.unsubscribe();
      }
      await loadState();
      setCurrentDeviceEnabled(false);
      notifyMonitorsChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("غیرفعال‌سازی اعلان‌های فوری ممکن نشد.", "Could not disable push notifications."));
    } finally {
      setPending(false);
    }
  }

  async function sendTest() {
    setPending(true);
    setError(null);
    try {
      const result = await api.post<{ sent: number; total: number }>("/push/test", {});
      if (result.sent === 0) throw new Error(t("سرویس اعلان، پیام آزمایشی را نپذیرفت.", "The push service did not accept the test notification."));
      setMessage(t(`پیام آزمایشی به ${result.sent} دستگاه از ${result.total} دستگاه پذیرفته شد.`, `Test notification accepted by ${result.sent} of ${result.total} device(s).`));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("ارسال پیام آزمایشی ناموفق بود.", "Test notification failed."));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="rounded-xl border border-line bg-canvas/50 p-4">
      <div className="flex items-start gap-3">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600"><BellRing size={20} /></div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold">{t("اعلان‌های فوری در پس‌زمینه", "Background push notifications")}</h3>
            {currentDeviceEnabled && <span className="inline-flex items-center gap-1 rounded-full bg-ok-soft px-2 py-0.5 text-[10px] font-semibold text-ok"><CheckCircle2 size={12} /> {t("این دستگاه متصل است", "This device is connected")}</span>}
          </div>
          <p className="mt-1 text-xs leading-5 text-muted">{t("حتی هنگام بسته بودن NEXORA یادآورها و گزارش‌های روزانه را دریافت کن. اعلان‌ها فقط پس از تأیید مجوز مرورگر ارسال می‌شوند.", "Receive reminders and your daily briefings even when NEXORA is closed. Notifications are sent only after you grant browser permission.")}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {currentDeviceEnabled ? (
              <>
                <Button type="button" variant="secondary" disabled={pending} onClick={() => void sendTest()}>{pending ? <LoaderCircle size={15} className="animate-spin" /> : <BellRing size={15} />} {t("ارسال اعلان آزمایشی", "Send test notification")}</Button>
                <Button type="button" variant="ghost" disabled={pending} onClick={() => void disable()}>{t("قطع اتصال این دستگاه", "Disconnect this device")}</Button>
              </>
            ) : (
              <Button type="button" disabled={pending || !config?.configured} onClick={() => void enable()}>
                {pending ? <LoaderCircle size={15} className="animate-spin" /> : <BellRing size={15} />} {t("فعال‌سازی روی این دستگاه", "Enable on this device")}
              </Button>
            )}
          </div>
          {config && <p className="mt-3 text-[11px] text-muted">{config.configured ? t(`${config.subscriptionCount} دستگاه به این حساب متصل هستند.`, `${config.subscriptionCount} device subscription(s) connected to this account.`) : t("برای فعال‌سازی اعلان‌ها، کلیدهای VAPID را روی سرور تنظیم کن.", "Server setup required: configure VAPID keys to activate Web Push.")} {permission === "denied" ? t("مجوز اعلان مسدود شده است؛ آن را از تنظیمات سایت تغییر بده.", "Browser permission is blocked; change it in site settings.") : ""}</p>}
          {message && <p role="status" className="mt-3 rounded-lg bg-ok-soft px-3 py-2 text-xs text-ok">{message}</p>}
          {error && <p role="alert" className="mt-3 rounded-lg bg-bad-soft px-3 py-2 text-xs text-bad">{error}</p>}
          <div className="mt-3 flex items-center gap-2 text-[11px] text-muted"><ShieldCheck size={13} /> {t("فقط همین حساب می‌تواند دستگاه‌های ثبت‌شده را مدیریت کند. هر زمان خواستی اتصال دستگاه را قطع کن.", "Only this account can manage its registered devices. Disconnect a device at any time.")}</div>
        </div>
      </div>
    </div>
  );
}
