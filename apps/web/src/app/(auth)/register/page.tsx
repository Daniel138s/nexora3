"use client";

import Link from "next/link";
import { CheckCircle2, Mail, RefreshCw } from "lucide-react";
import { useState, type FormEvent } from "react";
import { readFormError, type FormError } from "@/components/layout/auth-form-helpers";
import { Button, Input } from "@/components/ui/primitives";
import { useAuth } from "@/lib/auth/auth-context";
import { api } from "@/lib/api/client";
import { useLanguage } from "@/components/i18n/language-provider";

export default function RegisterPage() {
  const { register } = useAuth();
  const { t } = useLanguage();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  const [verificationEmail, setVerificationEmail] = useState<string | null>(null);
  const [resending, setResending] = useState(false);
  const [resent, setResent] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const name = String(form.get("name")).trim();
    setPending(true);
    setError(null);
    try {
      const result = await register({
        email: String(form.get("email")),
        password: String(form.get("password")),
        ...(name ? { name } : {}),
        // Times are stored in UTC; the user's zone is used to show and schedule them.
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      });
      if ("verificationRequired" in result && result.verificationRequired) setVerificationEmail(result.user.email);
    } catch (e) {
      setError(readFormError(e));
      setPending(false);
    }
  }

  async function resendVerification() {
    if (!verificationEmail) return;
    setResending(true);
    try {
      await api.post("/auth/email/verification/resend", { email: verificationEmail }, { auth: false });
      setResent(true);
    } catch (e) {
      setError(readFormError(e));
    } finally {
      setResending(false);
    }
  }

  if (verificationEmail) {
    return (
      <div className="space-y-5 text-center">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-ok-soft text-ok"><Mail size={25} /></div>
        <div>
          <h1 className="text-lg font-bold">{t("ایمیلت را تأیید کن", "Verify your email")}</h1>
          <p className="mt-2 text-sm leading-7 text-muted">{t("حساب ساخته شد. برای فعال‌کردن ورود، لینک تأیید را از ایمیل زیر باز کن.", "Your account is created. Open the verification link sent to this email to activate sign-in.")}</p>
          <p className="mt-3 break-all rounded-xl border border-line bg-surface-soft px-3 py-2 text-sm font-semibold">{verificationEmail}</p>
        </div>
        {error && <p role="alert" className="rounded-xl bg-bad-soft px-3.5 py-2.5 text-sm text-bad">{error.message}</p>}
        {resent && <p role="status" className="flex items-center justify-center gap-2 text-xs text-ok"><CheckCircle2 size={15}/>{t("درخواست ارسال مجدد ثبت شد.", "A new verification email has been requested.")}</p>}
        <Button type="button" onClick={() => void resendVerification()} disabled={resending} className="w-full">{resending ? <RefreshCw size={15} className="animate-spin"/> : <Mail size={15}/>} {t("ارسال دوباره لینک تأیید", "Resend verification link")}</Button>
        <Link href="/login" className="inline-block text-sm font-semibold text-brand-700">{t("بازگشت به ورود", "Back to sign in")}</Link>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4" noValidate>
      <div>
        <h1 className="text-lg font-bold">{t("حساب کاربری بساز", "Create your account")}</h1>
        <p className="mt-1 text-sm text-muted">{t("قدم‌های کوچک، پیشرفت واقعی.", "Small steps, real progress.")}</p>
      </div>
      {error && <p role="alert" className="rounded-xl bg-bad-soft px-3.5 py-2.5 text-sm text-bad">{error.message}</p>}
      <Input label={t("نام (اختیاری)", "Name (optional)")} name="name" autoComplete="name" maxLength={80} error={error?.fields.name} />
      <Input label={t("ایمیل", "Email")} name="email" type="email" autoComplete="email" required error={error?.fields.email} />
      <Input label={t("رمز عبور (حداقل ۱۰ نویسه)", "Password (at least 10 characters)")} name="password" type="password" autoComplete="new-password" minLength={10} required error={error?.fields.password} />
      <Button type="submit" disabled={pending} className="w-full">{pending ? t("در حال ساخت حساب…", "Creating account...") : t("ساخت حساب", "Create account")}</Button>
      <p className="text-center text-sm text-muted">
        {t("از قبل حساب داری؟", "Already have an account?")} <Link href="/login" className="font-semibold text-brand-600 hover:text-brand-700">{t("وارد شو", "Log in")}</Link>
      </p>
    </form>
  );
}
