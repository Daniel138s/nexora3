"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { CheckCircle2, LoaderCircle, MailX } from "lucide-react";
import { Button } from "@/components/ui/primitives";
import { api } from "@/lib/api/client";
import { useLanguage } from "@/components/i18n/language-provider";

export default function VerifyEmailPage() {
  const { t } = useLanguage();
  const [state, setState] = useState<"loading" | "success" | "error">("loading");
  const [message, setMessage] = useState("");
  const verificationRequest = useRef<Promise<void> | null>(null);

  useEffect(() => {
    let active = true;
    const token = new URLSearchParams(window.location.search).get("token");
    if (!token) {
      setMessage(t("توکن تأیید در لینک وجود ندارد.", "The verification token is missing."));
      setState("error");
      return () => { active = false; };
    }
    // React Strict Mode may re-run effects in development. Reuse one request
    // promise so a single-use verification token is never submitted twice.
    verificationRequest.current ??= api.post("/auth/email/verify", { token }, { auth: false }).then(() => undefined);
    verificationRequest.current
      .then(() => { if (active) setState("success"); })
      .catch((error: unknown) => {
        if (!active) return;
        setMessage(error instanceof Error ? error.message : t("لینک تأیید معتبر نیست یا منقضی شده است.", "This verification link is invalid or expired."));
        setState("error");
      });
    return () => { active = false; };
  }, [t]);

  return (
    <div className="space-y-5 text-center">
      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-surface-soft text-brand-700">
        {state === "loading" ? <LoaderCircle size={25} className="animate-spin"/> : state === "success" ? <CheckCircle2 size={27} className="text-ok"/> : <MailX size={25} className="text-warn"/>}
      </div>
      <div>
        <h1 className="text-lg font-bold">{state === "loading" ? t("در حال تأیید ایمیل…", "Verifying your email…") : state === "success" ? t("ایمیل تأیید شد", "Email verified") : t("تأیید انجام نشد", "Verification failed")}</h1>
        <p className="mt-2 text-sm leading-7 text-muted">{state === "loading" ? t("در حال بررسی امن لینک تأیید هستیم.", "We are securely checking your verification link.") : state === "success" ? t("حسابت آماده استفاده است. حالا می‌توانی وارد NEXORA شوی.", "Your account is ready. You can now sign in to NEXORA.") : message}</p>
      </div>
      <Link href="/login" className="inline-flex"><Button disabled={state === "loading"}>{t("رفتن به ورود", "Continue to sign in")}</Button></Link>
    </div>
  );
}
