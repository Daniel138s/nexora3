"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { CheckCircle2, LockKeyhole } from "lucide-react";
import { readFormError, type FormError } from "@/components/layout/auth-form-helpers";
import { Button, Input } from "@/components/ui/primitives";
import { api } from "@/lib/api/client";
import { useLanguage } from "@/components/i18n/language-provider";

export default function ResetPasswordPage() {
  const { t } = useLanguage();
  const [token, setToken] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<FormError | null>(null);

  useEffect(() => {
    setToken(new URLSearchParams(window.location.search).get("token") ?? "");
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (password !== confirm) {
      setError({ message: t("تکرار رمز عبور با رمز جدید یکسان نیست.", "The passwords do not match."), fields: { confirm: t("رمزها یکسان نیستند.", "Passwords do not match.") } });
      return;
    }
    setPending(true);
    try {
      await api.post("/auth/password/reset", { token, newPassword: password }, { auth: false });
      setDone(true);
    } catch (e) {
      setError(readFormError(e));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-lg font-bold">{t("انتخاب رمز جدید", "Choose a new password")}</h1>
        <p className="mt-1 text-sm leading-7 text-muted">{t("برای امنیت حساب، رمز جدید باید حداقل ۱۰ نویسه داشته باشد.", "For account security, your new password must contain at least 10 characters.")}</p>
      </div>
      {done ? (
        <div className="space-y-4 rounded-2xl border border-ok/20 bg-ok-soft p-5 text-center">
          <CheckCircle2 size={27} className="mx-auto text-ok" />
          <p className="text-sm font-semibold">{t("رمز عبور با موفقیت تغییر کرد.", "Your password has been changed.")}</p>
          <p className="text-xs leading-6 text-muted">{t("برای ادامه، دوباره وارد حسابت شو. نشست‌های قبلی بسته شده‌اند.", "Sign in again to continue. Previous sessions have been revoked.")}</p>
          <Link href="/login" className="inline-flex"><Button>{t("رفتن به صفحه ورود", "Go to sign in")}</Button></Link>
        </div>
      ) : !token ? (
        <div className="rounded-xl border border-warn/25 bg-warn-soft p-4 text-sm leading-7 text-warn">{t("توکن بازیابی در لینک وجود ندارد. از صفحه بازیابی رمز، لینک جدیدی درخواست کن.", "The reset token is missing. Request a new reset link from the forgot-password page.")}</div>
      ) : (
        <form onSubmit={submit} className="space-y-4" noValidate>
          {error && <p role="alert" className="rounded-xl bg-bad-soft px-3.5 py-2.5 text-sm text-bad">{error.message}</p>}
          <Input label={t("رمز جدید", "New password")} name="password" type="password" autoComplete="new-password" minLength={10} required value={password} onChange={(event) => setPassword(event.target.value)} error={error?.fields.newPassword} />
          <Input label={t("تکرار رمز جدید", "Confirm new password")} name="confirm" type="password" autoComplete="new-password" required value={confirm} onChange={(event) => setConfirm(event.target.value)} error={error?.fields.confirm} />
          <Button type="submit" disabled={pending || password.length < 10 || !confirm} className="w-full"><LockKeyhole size={15}/>{pending ? t("در حال ذخیره…", "Saving…") : t("ذخیره رمز جدید", "Save new password")}</Button>
        </form>
      )}
      {!done && <p className="text-center text-sm text-muted"><Link href="/login" className="font-semibold text-brand-700">{t("بازگشت به ورود", "Back to sign in")}</Link></p>}
    </div>
  );
}
