"use client";

import Link from "next/link";
import { ApiError, api } from "@/lib/api/client";
import { useState, type FormEvent } from "react";
import { readFormError, type FormError } from "@/components/layout/auth-form-helpers";
import { Button, Input } from "@/components/ui/primitives";
import { useAuth } from "@/lib/auth/auth-context";
import { useLanguage } from "@/components/i18n/language-provider";

export default function LoginPage() {
  const { login } = useAuth();
  const { t } = useLanguage();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  const [unverifiedEmail, setUnverifiedEmail] = useState<string | null>(null);
  const [resending, setResending] = useState(false);
  const [resent, setResent] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError(null);
    const email = String(form.get("email")).trim();
    try {
      await login({ email, password: String(form.get("password")) });
      // The auth layout redirects to "/" once the session is active.
    } catch (e) {
      if (e instanceof ApiError && e.code === "EMAIL_NOT_VERIFIED") setUnverifiedEmail(email);
      setError(readFormError(e));
      setPending(false);
    }
  }

  async function resendVerification() {
    if (!unverifiedEmail) return;
    setResending(true);
    try {
      await api.post("/auth/email/verification/resend", { email: unverifiedEmail }, { auth: false });
      setResent(true);
    } catch (e) {
      setError(readFormError(e));
    } finally {
      setResending(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4" noValidate>
      <div>
        <h1 className="text-lg font-bold">{t("خوش برگشتی", "Welcome back")}</h1>
        <p className="mt-1 text-sm text-muted">{t("برای ادامه برنامه‌ات وارد NEXORA شو.", "Log in to continue your plan.")}</p>
      </div>
      {error && <p role="alert" className="rounded-xl bg-bad-soft px-3.5 py-2.5 text-sm text-bad">{error.message}</p>}
      {unverifiedEmail && <div className="space-y-2 rounded-xl border border-warn/25 bg-warn-soft p-3"><p className="text-xs leading-6 text-warn">{t("ایمیل این حساب هنوز تأیید نشده است.", "This account's email address has not been verified yet.")}</p><button type="button" onClick={() => void resendVerification()} disabled={resending} className="text-xs font-bold text-warn underline underline-offset-4">{resending ? t("در حال ارسال…", "Sending…") : t("ارسال مجدد لینک تأیید", "Resend verification link")}</button>{resent && <p className="text-xs text-ok">{t("درخواست ارسال ثبت شد.", "Verification email requested.")}</p>}</div>}
      <Input label={t("ایمیل", "Email")} name="email" type="email" autoComplete="email" required error={error?.fields.email} />
      <Input label={t("رمز عبور", "Password")} name="password" type="password" autoComplete="current-password" required error={error?.fields.password} />
      <div className="-mt-1 flex justify-end"><Link href="/forgot-password" className="text-xs font-semibold text-brand-700 hover:text-brand-600">{t("رمز عبور را فراموش کردی؟", "Forgot password?")}</Link></div>
      <Button type="submit" disabled={pending} className="w-full">{pending ? t("در حال ورود…", "Logging in...") : t("ورود", "Log in")}</Button>
      <p className="text-center text-sm text-muted">
        {t("تازه به NEXORA پیوستی؟", "New to NEXORA?")} <Link href="/register" className="font-semibold text-brand-600 hover:text-brand-700">{t("ساخت حساب کاربری", "Create an account")}</Link>
      </p>
    </form>
  );
}
