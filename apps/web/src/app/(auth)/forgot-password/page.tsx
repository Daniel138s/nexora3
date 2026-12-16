"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { CheckCircle2, Mail } from "lucide-react";
import { readFormError, type FormError } from "@/components/layout/auth-form-helpers";
import { Button, Input } from "@/components/ui/primitives";
import { api } from "@/lib/api/client";
import { useLanguage } from "@/components/i18n/language-provider";

export default function ForgotPasswordPage() {
  const { t } = useLanguage();
  const [pending, setPending] = useState(false);
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<FormError | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      await api.post("/auth/password/forgot", { email: email.trim() }, { auth: false });
      setSent(true);
    } catch (e) {
      setError(readFormError(e));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-lg font-bold">{t("بازیابی رمز عبور", "Reset your password")}</h1>
        <p className="mt-1 text-sm leading-7 text-muted">{t("ایمیلت را وارد کن تا در صورت وجود حساب، لینک امن بازیابی برایت ارسال شود.", "Enter your email and we will send a secure reset link if an account matches it.")}</p>
      </div>
      {sent ? (
        <div className="space-y-4 rounded-2xl border border-ok/20 bg-ok-soft p-5 text-center">
          <CheckCircle2 size={26} className="mx-auto text-ok" />
          <p className="text-sm font-semibold text-ink">{t("درخواست بازیابی ثبت شد", "Reset request received")}</p>
          <p className="text-xs leading-6 text-muted">{t("اگر حسابی با این ایمیل وجود داشته باشد، راهنمای بازیابی ارسال می‌شود. صندوق هرزنامه را هم بررسی کن.", "If an account exists for this email, reset instructions will arrive shortly. Check your spam folder too.")}</p>
          <Button variant="secondary" className="w-full" onClick={() => setSent(false)}>{t("ارسال به ایمیل دیگر", "Use another email")}</Button>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4" noValidate>
          {error && <p role="alert" className="rounded-xl bg-bad-soft px-3.5 py-2.5 text-sm text-bad">{error.message}</p>}
          <Input label={t("ایمیل حساب", "Account email")} name="email" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} error={error?.fields.email} />
          <Button type="submit" disabled={pending || !email.trim()} className="w-full"><Mail size={15}/>{pending ? t("در حال ارسال…", "Sending…") : t("ارسال لینک بازیابی", "Send reset link")}</Button>
        </form>
      )}
      <p className="text-center text-sm text-muted"><Link href="/login" className="font-semibold text-brand-700">{t("بازگشت به ورود", "Back to sign in")}</Link></p>
    </div>
  );
}
