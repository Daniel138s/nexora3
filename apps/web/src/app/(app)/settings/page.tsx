"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { ShieldCheck } from "lucide-react";
import { readFormError, type FormError } from "@/components/layout/auth-form-helpers";
import { AvailabilityEditor } from "@/components/settings/availability-editor";
import { PushNotificationSettings } from "@/components/settings/push-notification-settings";
import { AiMemorySettings } from "@/components/settings/ai-memory-settings";
import { CalendarConnectionsSettings } from "@/components/settings/calendar-connections-settings";
import { Dialog } from "@/components/ui/dialog";
import { ErrorState, LoadingBlock, PageHeader } from "@/components/ui/feedback";
import { Select, Switch } from "@/components/ui/form";
import { Button, Card, Input } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/toast";
import { updateProfileRequest, useDeviceSessions, usePreferences, useRevokeDeviceSession, useUpdatePreferences } from "@/features/settings/queries";
import { api, publishSession } from "@/lib/api/client";
import { useAuth } from "@/lib/auth/auth-context";
import type { Session } from "@/lib/api/types";
import { listTimezones } from "@/lib/tz";
import { useLanguage } from "@/components/i18n/language-provider";

function Section({ title, description, children, tone }: { title: string; description: string; children: React.ReactNode; tone?: "danger" }) {
  return (
    <Card className={tone === "danger" ? "border-bad/30" : ""}>
      <div className="border-b border-line px-5 py-4">
        <h2 className={tone === "danger" ? "text-sm font-semibold text-bad" : "text-sm font-semibold"}>{title}</h2>
        <p className="mt-0.5 text-xs text-muted">{description}</p>
      </div>
      <div className="p-5">{children}</div>
    </Card>
  );
}

export default function SettingsPage() {
  const { user, updateUser, logout } = useAuth();
  const { setLocale, locale, t } = useLanguage();
  const toast = useToast();
  const prefs = usePreferences();
  const updatePrefs = useUpdatePreferences();
  const deviceSessions = useDeviceSessions();
  const revokeSession = useRevokeDeviceSession();

  const savePrefs = (patch: Parameters<typeof updatePrefs.mutate>[0], message = t("تنظیمات ذخیره شدند", "Preferences saved")) =>
    updatePrefs.mutate(patch, { onSuccess: () => toast.success(message), onError: (e) => toast.error(e) });

  const zones = useMemo(() => {
    const all = listTimezones();
    return user && !all.includes(user.timezone) ? [user.timezone, ...all] : all;
  }, [user]);

  // ----- profile -----
  const [name, setName] = useState(user?.name ?? "");
  const [timezone, setTimezone] = useState(user?.timezone ?? "UTC");
  const [profileError, setProfileError] = useState<FormError | null>(null);
  const [profilePending, setProfilePending] = useState(false);

  async function saveProfile(event: FormEvent) {
    event.preventDefault();
    setProfileError(null);
    setProfilePending(true);
    try {
      updateUser(await updateProfileRequest({ name: name.trim() === "" ? null : name.trim(), timezone }));
      toast.success(t("پروفایل ذخیره شد", "Profile saved"));
    } catch (e) {
      setProfileError(readFormError(e));
    } finally {
      setProfilePending(false);
    }
  }

  // ----- password -----
  const [pw, setPw] = useState({ currentPassword: "", newPassword: "" });
  const [pwError, setPwError] = useState<FormError | null>(null);
  const [pwPending, setPwPending] = useState(false);

  async function changePassword(event: FormEvent) {
    event.preventDefault();
    setPwError(null);
    setPwPending(true);
    try {
      const session = await api.post<Session>("/auth/change-password", pw);
      publishSession(session);
      updateUser(session.user);
      setPw({ currentPassword: "", newPassword: "" });
      toast.success(t("رمز عبور تغییر کرد و دستگاه‌های دیگر از حساب خارج شدند.", "Password changed. Other devices were signed out."));
    } catch (e) {
      setPwError(readFormError(e));
    } finally {
      setPwPending(false);
    }
  }

  // ----- delete account -----
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deletePassword, setDeletePassword] = useState("");
  const [deleteError, setDeleteError] = useState<FormError | null>(null);
  const [deletePending, setDeletePending] = useState(false);

  // ----- planning limits -----
  const [maxDailyWorkMinutes, setMaxDailyWorkMinutes] = useState(360);
  const [bufferMinutes, setBufferMinutes] = useState(10);
  useEffect(() => {
    if (prefs.data) {
      setMaxDailyWorkMinutes(prefs.data.maxDailyWorkMinutes);
      setBufferMinutes(prefs.data.bufferMinutes);
    }
  }, [prefs.data]);

  function savePlanningLimits(event: FormEvent) {
    event.preventDefault();
    if (!Number.isInteger(maxDailyWorkMinutes) || maxDailyWorkMinutes < 60 || maxDailyWorkMinutes > 960) {
      toast.error(t("ظرفیت کار روزانه باید بین ۱ تا ۱۶ ساعت باشد.", "Daily work capacity must be between 1 and 16 hours."));
      return;
    }
    if (!Number.isInteger(bufferMinutes) || bufferMinutes < 0 || bufferMinutes > 120) {
      toast.error(t("زمان استراحت باید بین ۰ تا ۱۲۰ دقیقه باشد.", "Buffer time must be between 0 and 120 minutes."));
      return;
    }
    savePrefs({ maxDailyWorkMinutes, bufferMinutes }, t("قواعد برنامه‌ریزی ذخیره شدند", "Planning rules saved"));
  }
  useEffect(() => {
    if (!deleteOpen) {
      setDeletePassword("");
      setDeleteError(null);
    }
  }, [deleteOpen]);

  async function deleteAccount() {
    setDeletePending(true);
    setDeleteError(null);
    try {
      await api.post("/auth/delete-account", { password: deletePassword });
      await logout();
    } catch (e) {
      setDeleteError(readFormError(e));
      setDeletePending(false);
    }
  }

  async function logoutEverywhere() {
    try {
      await api.post("/auth/logout-all");
      await logout();
    } catch (e) {
      toast.error(e);
    }
  }

  async function revokeDevice(familyId: string, isCurrent: boolean) {
    try {
      await revokeSession.mutateAsync(familyId);
      if (isCurrent) {
        await logout();
        return;
      }
      toast.success(t("نشست دستگاه لغو شد.", "Device session revoked."));
    } catch (e) {
      toast.error(e);
    }
  }

  return (
    <div className="settings-v18-page mx-auto max-w-3xl space-y-6">
      <PageHeader title={t("تنظیمات", "Settings")} description={t("پروفایل، برنامه و حساب کاربری شما.", "Your profile, schedule and account.")} />

      <Section title={t("پروفایل", "Profile")} description={t("منطقهٔ زمانی تعیین می‌کند امروز و موعد هر کار بر چه اساسی محاسبه شوند.", "Your timezone decides what “today” and every deadline mean.")}>
        <form onSubmit={saveProfile} className="space-y-4" noValidate>
          {profileError && <p role="alert" className="rounded-xl bg-bad-soft px-3.5 py-2.5 text-sm text-bad">{profileError.message}</p>}
          <Input label={t("ایمیل", "Email")} value={user?.email ?? ""} readOnly disabled />
          <div className="-mt-2 flex flex-wrap items-center justify-between gap-2">{user?.emailVerified ? <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-ok"><ShieldCheck size={13}/>{t("ایمیل تأیید شده", "Email verified")}</span> : <span className="text-[11px] text-warn">{t("ایمیل هنوز تأیید نشده است.", "Email is not verified yet.")}</span>}{user && !user.emailVerified && <Button type="button" variant="secondary" className="min-h-8 px-3 py-1.5 text-[11px]" onClick={() => void api.post("/auth/email/verification/resend", { email: user.email }, { auth: false }).then(() => toast.success(t("درخواست ارسال لینک تأیید ثبت شد.", "Verification email requested."))).catch((error) => toast.error(error))}>{t("ارسال لینک تأیید", "Send verification link")}</Button>}</div>
          <Input label={t("نام", "Name")} name="name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} error={profileError?.fields.name} />
          <Select label={t("منطقهٔ زمانی", "Timezone")} name="timezone" value={timezone} onChange={(e) => setTimezone(e.target.value)} error={profileError?.fields.timezone}>
            {zones.map((z) => <option key={z} value={z}>{z}</option>)}
          </Select>
          <div className="flex justify-end"><Button type="submit" disabled={profilePending}>{profilePending ? t("در حال ذخیره…", "Saving...") : t("ذخیرهٔ پروفایل", "Save profile")}</Button></div>
        </form>
      </Section>

      <Section title={t("ترجیحات", "Preferences")} description={t("زبان پاسخ‌های هوش مصنوعی، چیدمان تقویم و یادآورها را تنظیم کن.", "Language of AI replies, calendar layout and reminders.")}>
        {prefs.isPending ? (
          <LoadingBlock />
        ) : prefs.isError ? (
          <ErrorState error={prefs.error} onRetry={() => void prefs.refetch()} />
        ) : (
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Select label={t("زبان کل برنامه و دستیار هوشمند", "App and AI assistant language")} value={locale} onChange={(e) => { const locale = e.target.value as "fa" | "en"; setLocale(locale); savePrefs({ locale }, locale === "fa" ? "زبان فارسی فعال شد" : "English language enabled"); }}>
                <option value="fa">فارسی</option>
                <option value="en">English</option>
              </Select>
              <Select label={t("شروع هفته", "Week starts on")} value={prefs.data.weekStartsOn} onChange={(e) => savePrefs({ weekStartsOn: Number(e.target.value) })}>
                <option value={6}>{t("شنبه", "Saturday")}</option>
                <option value={0}>{t("یکشنبه", "Sunday")}</option>
                <option value={1}>{t("دوشنبه", "Monday")}</option>
              </Select>
            </div>
            <Switch checked={prefs.data.remindersEnabled} onChange={(on) => savePrefs({ remindersEnabled: on })} label={t("یادآورها", "Reminders")} description={t("کلید اصلی یادآورهای زمان‌بندی‌شده، هشدارهای تمرکز و گزارش‌های صبح و عصر. ارسال در پس‌زمینه به دستگاه متصل نیاز دارد.", "Master switch for scheduled reminders, focus alerts and timed morning/evening briefings. Background delivery requires a connected push device.")} />
          </div>
        )}
      </Section>

      <CalendarConnectionsSettings />

      <Section title={t("دستیار روزانه", "Daily assistant")} description={t("زمان تهیهٔ برنامهٔ صبحگاهی و مرور عصرگاهی را در منطقهٔ زمانی خودت مشخص کن.", "Choose when NEXORA should prepare a personal morning plan and an evening review in your timezone.")}>
        {prefs.isPending ? (
          <LoadingBlock />
        ) : prefs.isError ? (
          <ErrorState error={prefs.error} onRetry={() => void prefs.refetch()} />
        ) : (
          <div className="space-y-5">
            <div className="space-y-3">
              <Switch checked={prefs.data.morningBriefingEnabled} onChange={(on) => savePrefs({ morningBriefingEnabled: on }, on ? t("گزارش صبحگاهی فعال شد", "Morning briefing enabled") : t("گزارش صبحگاهی غیرفعال شد", "Morning briefing disabled"))} label={t("گزارش صبحگاهی", "Morning briefing")} description={t("خلاصه‌ای از حجم کار، اولویت‌ها و تداخل‌های احتمالی امروز.", "A short overview of today's workload, priorities and possible conflicts.")} />
              <div className="max-w-xs"><Input label={t("زمان تهیهٔ گزارش صبحگاهی", "Prepare morning briefing at")} type="time" value={prefs.data.morningBriefingTime} disabled={!prefs.data.morningBriefingEnabled} onChange={(e) => savePrefs({ morningBriefingTime: e.target.value }, t("زمان گزارش صبحگاهی ذخیره شد", "Morning briefing time saved"))} /></div>
            </div>
            <div className="border-t border-line pt-4">
              <div className="space-y-3">
                <Switch checked={prefs.data.eveningReviewEnabled} onChange={(on) => savePrefs({ eveningReviewEnabled: on }, on ? t("مرور عصرگاهی فعال شد", "Evening review enabled") : t("مرور عصرگاهی غیرفعال شد", "Evening review disabled"))} label={t("مرور عصرگاهی", "Evening review")} description={t("مروری بر کارهای تکمیل‌شده، زمان تمرکز و تصمیم‌هایی که برای فردا لازم‌اند.", "A recap of completed work, focus time and tasks that need a decision tomorrow.")} />
                <div className="max-w-xs"><Input label={t("زمان تهیهٔ مرور عصرگاهی", "Prepare evening review at")} type="time" value={prefs.data.eveningReviewTime} disabled={!prefs.data.eveningReviewEnabled} onChange={(e) => savePrefs({ eveningReviewTime: e.target.value }, t("زمان مرور عصرگاهی ذخیره شد", "Evening review time saved"))} /></div>
              </div>
            </div>
            <p className="text-[11px] leading-5 text-muted">{t("گزارش‌ها از وظایف، تقویم، روتین‌ها و نشست‌های تمرکز ذخیره‌شده ساخته می‌شوند و برای شخص ثالثی ارسال نمی‌شوند. منطقهٔ زمانی پروفایل را درست تنظیم کن.", "Briefings are generated from your saved tasks, calendar, routines and focus sessions. They are not sent to third parties. Make sure your profile timezone is correct.")}</p>
          </div>
        )}
      </Section>

      <Section title={t("حافظه بلندمدت هوش مصنوعی", "AI long-term memory")} description={t("اطلاعاتی را مدیریت کن که NEXORA می‌تواند در گفتگوهای بعدی به خاطر داشته باشد.", "Manage the information NEXORA can remember across future conversations.")}>
        <AiMemorySettings />
      </Section>

      <Section title={t("اعلان‌های دستگاه", "Device notifications")} description={t("این مرورگر را متصل کن تا حتی با بسته بودن زبانهٔ NEXORA یادآور دریافت کنی.", "Connect this browser to receive reminders even when the NEXORA tab is closed.")}>
        <PushNotificationSettings />
      </Section>

      <Section title={t("قواعد برنامه‌ریزی", "Planning rules")} description={t("حجم کاری روزانه و زمان استراحت میان بازه‌های برنامه‌ریزی‌شده را تعیین کن.", "Set a realistic daily workload and the recovery time between scheduled blocks.")}>
        {prefs.isPending ? (
          <LoadingBlock />
        ) : prefs.isError ? (
          <ErrorState error={prefs.error} onRetry={() => void prefs.refetch()} />
        ) : (
          <>
            <form onSubmit={savePlanningLimits} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <Input
                  label={t("حداکثر کار روزانه (ساعت)", "Maximum work per day (hours)")}
                  name="maxDailyWorkMinutes"
                  type="number"
                  min={1}
                  max={16}
                  step="any"
                  value={maxDailyWorkMinutes / 60}
                  onChange={(e) => setMaxDailyWorkMinutes(Math.round(Number(e.target.value) * 60))}
                  aria-describedby="daily-capacity-help"
                />
                <Input
                  label={t("فاصلهٔ استراحت بین بازه‌ها (دقیقه)", "Buffer between blocks (minutes)")}
                  name="bufferMinutes"
                  type="number"
                  min={0}
                  max={120}
                  step={1}
                  value={bufferMinutes}
                  onChange={(e) => setBufferMinutes(Number(e.target.value))}
                  aria-describedby="buffer-help"
                />
              </div>
              <div className="grid gap-2 text-xs text-muted sm:grid-cols-2">
                <p id="daily-capacity-help">{Math.floor(maxDailyWorkMinutes / 60)}h {maxDailyWorkMinutes % 60}m {t("مجموع ظرفیت کار روزانه است. تعهدهای موجود نیز در این محدودیت محاسبه می‌شوند.", "of total work per day. Existing commitments count toward this limit.")}</p>
                <p id="buffer-help">{t(`بین بازه‌های تمرکز و تعهدهای تقویم ${bufferMinutes} دقیقه فاصله در نظر بگیر.`, `Leave ${bufferMinutes} minutes between focus blocks and around existing calendar commitments.`)}</p>
              </div>
              <div className="flex justify-end">
                <Button type="submit" disabled={updatePrefs.isPending}>
                  {updatePrefs.isPending ? t("در حال ذخیره…", "Saving...") : t("ذخیرهٔ قواعد برنامه‌ریزی", "Save planning rules")}
                </Button>
              </div>
            </form>
            <div className="mt-5 space-y-4 rounded-xl border border-line p-4">
              <div className="space-y-2">
                <label htmlFor="schedule-automation-level" className="text-sm font-medium text-foreground">
                  {t("بازچینی پس از تغییرات برنامه", "Replan after schedule changes")}
                </label>
                <select
                  id="schedule-automation-level"
                  name="automationLevel"
                  value={prefs.data.automationLevel}
                  onChange={(event) => {
                    const automationLevel = event.target.value as "manual" | "suggest" | "auto_reschedule";
                    savePrefs(
                      { automationLevel },
                      automationLevel === "auto_reschedule"
                        ? t("اعمال خودکار بازچینی فعال شد", "Automatic re-scheduling enabled")
                        : t("بازچینی خودکار خاموش شد", "Automatic re-scheduling is off"),
                    );
                  }}
                  className="h-10 w-full rounded-md border border-line bg-surface px-3 text-sm text-foreground sm:max-w-sm"
                  aria-describedby="schedule-automation-help"
                >
                  <option value="manual">{t("فقط دستی", "Manual only")}</option>
                  <option value="suggest">{t("پیشنهاد بازچینی", "Suggest changes")}</option>
                  <option value="auto_reschedule">{t("اعمال خودکارِ محدود و ایمن", "Apply safe changes automatically")}</option>
                </select>
                <p id="schedule-automation-help" className="max-w-3xl text-xs text-muted">
                  {t(
                    "حالت پیش‌فرض فقط پیشنهاد می‌دهد. اعمال خودکار فقط با انتخاب صریح این گزینه فعال می‌شود و اگر سرریز، تغییر بیش از ۳ بلوک، جابه‌جایی بلوک دستی/قفل‌شده، تغییر بیش از یک روز، نقض موعد یا هر ابهامی وجود داشته باشد، فقط پیشنهاد می‌سازد.",
                    "Suggestions are the default. Automatic changes require this explicit opt-in and fall back to a proposal if there is overflow, more than 3 changed blocks, a pinned/manual block, a shift beyond the same or following day, a deadline violation, or any uncertainty.",
                  )}
                </p>
              </div>
              <div className="border-t border-line pt-4">
              <Switch
                checked={prefs.data.autoScheduleNewTasks}
                onChange={(autoScheduleNewTasks) => savePrefs(
                  { autoScheduleNewTasks },
                  autoScheduleNewTasks
                    ? t("زمان‌بندی خودکار وظایف جدید فعال شد", "Automatic scheduling for new tasks enabled")
                    : t("زمان‌بندی خودکار وظایف جدید غیرفعال شد", "Automatic scheduling for new tasks disabled"),
                )}
                label={t("زمان‌بندی خودکار وظایف جدید", "Automatically schedule new tasks")}
                description={t(
                  "وقتی فعال باشد، NEXORA وظایف جدید را با رعایت ساعات دسترسی، ظرفیت روزانه، وابستگی‌ها و تعهدهای تقویم در یک بازهٔ امن قرار می‌دهد. برنامه‌های موجود جابه‌جا نمی‌شوند؛ اگر زمان مناسبی پیدا نشود، وظیفه بدون زمان باقی می‌ماند و اعلان می‌گیری.",
                  "When enabled, NEXORA places newly created tasks into a safe available slot using your working hours, daily capacity, dependencies and calendar commitments. Existing blocks are never moved. If no safe slot is found, the task stays unscheduled and you receive a notification.",
                )}
              />
              </div>
            </div>
          </>
        )}
      </Section>

      <Section title={t("زمان‌های در دسترس هفتگی", "Weekly availability")} description={t("بازه‌هایی که امکان کار داری. زمان‌بندی خودکار وظایف را فقط در این محدوده‌ها قرار می‌دهد.", "When you can work. Auto-schedule only places tasks inside these windows.")}>
        {prefs.isPending ? (
          <LoadingBlock />
        ) : prefs.isError ? (
          <ErrorState error={prefs.error} onRetry={() => void prefs.refetch()} />
        ) : (
          <div className="space-y-5">
            <div className="rounded-xl border border-line p-4">
              <Switch
                checked={prefs.data.shareAvailabilityWithWorkspace}
                onChange={(shareAvailabilityWithWorkspace) => savePrefs(
                  { shareAvailabilityWithWorkspace },
                  shareAvailabilityWithWorkspace
                    ? t("اشتراک دسترس‌پذیری برای فضای کاری فعال شد", "Workspace availability sharing enabled")
                    : t("اشتراک دسترس‌پذیری غیرفعال شد", "Workspace availability sharing disabled"),
                )}
                label={t("اشتراک ظرفیت با فضای کاری", "Share availability with workspaces")}
                description={t("در صورت فعال‌سازی، فقط مجموع زمان‌های مشغول و ظرفیت آزاد برای تحلیل تیمی استفاده می‌شود؛ عنوان، توضیح و مکان رویدادهای شخصی هرگز نمایش داده نمی‌شوند. این گزینه به‌صورت پیش‌فرض خاموش است.", "When enabled, workspaces may use aggregate busy time and available capacity for team planning. Personal event titles, descriptions and locations are never shared. Off by default.")}
              />
            </div>
            <AvailabilityEditor key={JSON.stringify(prefs.data.availability)} value={prefs.data.availability} saving={updatePrefs.isPending} onSave={(availability) => savePrefs({ availability }, t("زمان‌های دسترسی ذخیره شدند", "Availability saved"))} />
          </div>
        )}
      </Section>

      <Section title={t("امنیت", "Security")} description={t("رمز عبور را تغییر بده یا از همهٔ دستگاه‌ها خارج شو.", "Change your password or sign out everywhere.")}>
        <form onSubmit={changePassword} className="space-y-4" noValidate>
          {pwError && <p role="alert" className="rounded-xl bg-bad-soft px-3.5 py-2.5 text-sm text-bad">{pwError.message}</p>}
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label={t("رمز عبور فعلی", "Current password")} name="currentPassword" type="password" autoComplete="current-password" value={pw.currentPassword} onChange={(e) => setPw((p) => ({ ...p, currentPassword: e.target.value }))} error={pwError?.fields.currentPassword} />
            <Input label={t("رمز عبور جدید (حداقل ۱۰ نویسه)", "New password (10+ characters)")} name="newPassword" type="password" autoComplete="new-password" value={pw.newPassword} onChange={(e) => setPw((p) => ({ ...p, newPassword: e.target.value }))} error={pwError?.fields.newPassword} />
          </div>
          <div className="flex flex-wrap justify-between gap-2">
            <Button type="button" variant="secondary" onClick={() => void logoutEverywhere()}>{t("خروج از همهٔ دستگاه‌ها", "Sign out of all devices")}</Button>
            <Button type="submit" disabled={pwPending || !pw.currentPassword || !pw.newPassword}>{pwPending ? t("در حال تغییر…", "Changing...") : t("تغییر رمز عبور", "Change password")}</Button>
          </div>
        </form>
        <div className="mt-6 border-t border-line pt-5">
          <div className="mb-3 flex flex-wrap items-end justify-between gap-2"><div><h3 className="text-sm font-semibold">{t("دستگاه‌های متصل", "Signed-in devices")}</h3><p className="mt-1 text-xs text-muted">{t("نشست‌های فعال حساب را ببین و دسترسی هر دستگاه را جداگانه لغو کن.", "Review active sessions and revoke access for an individual device.")}</p></div><Button variant="secondary" className="min-h-8 px-3 py-1.5 text-[11px]" onClick={() => void deviceSessions.refetch()} disabled={deviceSessions.isFetching}>{t("به‌روزرسانی", "Refresh")}</Button></div>
          {deviceSessions.isPending ? <LoadingBlock label={t("در حال دریافت نشست‌ها…", "Loading sessions…")} /> : deviceSessions.isError ? <ErrorState error={deviceSessions.error} onRetry={() => void deviceSessions.refetch()} /> : deviceSessions.data.length === 0 ? <p className="rounded-xl bg-surface-soft px-4 py-5 text-xs text-muted">{t("نشست فعالی پیدا نشد.", "No active sessions found.")}</p> : <div className="divide-y divide-line rounded-xl border border-line">{deviceSessions.data.map((session) => <div key={session.id} className="flex flex-wrap items-center gap-3 p-3.5"><div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-surface-soft text-muted"><ShieldCheck size={17} /></div><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><p className="text-xs font-semibold">{session.userAgent?.slice(0, 110) || t("مرورگر یا دستگاه ناشناس", "Unknown browser or device")}</p>{session.isCurrent && <span className="rounded-full bg-ok-soft px-2 py-1 text-[10px] font-bold text-ok">{t("این دستگاه", "This device")}</span>}</div><p className="mt-1 text-[10px] text-muted">{t("آخرین تمدید:", "Last refreshed:")} {new Intl.DateTimeFormat(locale === "fa" ? "fa-IR-u-ca-persian" : "en-US", { dateStyle: "medium", timeStyle: "short" }).format(new Date(session.lastRefreshedAt))}</p></div><Button variant={session.isCurrent ? "danger" : "secondary"} className="min-h-8 px-3 py-1.5 text-[11px]" disabled={revokeSession.isPending} onClick={() => void revokeDevice(session.id, session.isCurrent)}>{session.isCurrent ? t("خروج از این دستگاه", "Sign out this device") : t("لغو دسترسی", "Revoke access")}</Button></div>)}</div>}
        </div>
      </Section>

      <Section tone="danger" title={t("حذف حساب", "Delete account")} description={t("حساب کاربری و تمام هدف‌ها، وظایف و برنامه‌ها برای همیشه حذف می‌شوند. این کار برگشت‌پذیر نیست.", "Permanently removes your account and every goal, task and plan. This cannot be undone.")}>
        <Button variant="danger" onClick={() => setDeleteOpen(true)}>{t("حذف حساب من", "Delete my account")}</Button>
      </Section>

      <Dialog
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title={t("حساب کاربری حذف شود؟", "Delete your account?")}
        description={t("برای تأیید رمز عبور را وارد کن. تمام داده‌های تو بلافاصله حذف خواهند شد.", "Enter your password to confirm. All your data will be deleted immediately.")}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeleteOpen(false)}>{t("انصراف", "Cancel")}</Button>
            <Button variant="danger" onClick={() => void deleteAccount()} disabled={deletePending || !deletePassword}>{deletePending ? t("در حال حذف…", "Deleting...") : t("حذف همه‌چیز", "Delete everything")}</Button>
          </>
        }
      >
        {deleteError && <p role="alert" className="mb-3 rounded-xl bg-bad-soft px-3.5 py-2.5 text-sm text-bad">{deleteError.message}</p>}
        <Input label={t("رمز عبور", "Password")} name="deletePassword" type="password" autoComplete="current-password" value={deletePassword} onChange={(e) => setDeletePassword(e.target.value)} error={deleteError?.fields.password} />
      </Dialog>
    </div>
  );
}
