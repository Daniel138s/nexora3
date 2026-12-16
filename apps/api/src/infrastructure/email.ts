import { env } from "../config/env.js";

export type AuthEmailKind = "verify_email" | "reset_password" | "workspace_invitation";

function escapeHtml(value: string): string {
  const replacements: Record<string, string> = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  };
  return value.replace(/[&<>"']/g, (character) => replacements[character] ?? character);
}

/** Returns false when transactional email is intentionally disabled (local development). */
export function isTransactionalEmailConfigured(): boolean {
  return env.EMAIL_PROVIDER === "resend" && Boolean(env.RESEND_API_KEY && env.EMAIL_FROM);
}

/** Sends an authentication message through Resend without logging secrets or token URLs. */
export async function sendAuthActionEmail(input: {
  to: string;
  name?: string | null;
  kind: AuthEmailKind;
  token: string;
  workspaceName?: string | null;
}): Promise<string | null> {
  if (!isTransactionalEmailConfigured()) return null;

  const isVerification = input.kind === "verify_email";
  const isInvitation = input.kind === "workspace_invitation";
  const path = isVerification ? "/verify-email" : isInvitation ? "/invite" : "/reset-password";
  const actionUrl = `${env.PUBLIC_APP_URL.replace(/\/+$/, "")}${path}?token=${encodeURIComponent(input.token)}`;
  const greeting = input.name ? `سلام ${escapeHtml(input.name)}` : "سلام";
  const action = isVerification ? "تأیید ایمیل" : isInvitation ? "پیوستن به فضای کاری" : "تنظیم رمز عبور جدید";
  const safeWorkspaceName = input.workspaceName?.replace(/[\r\n\u0000-\u001f]/g, " ").slice(0, 100) ?? "";
  const workspaceName = safeWorkspaceName ? ` «${safeWorkspaceName}»` : "";
  const description = isVerification
    ? "برای تأیید آدرس ایمیل حساب NEXORA خود، دکمه زیر را انتخاب کنید."
    : isInvitation
      ? `شما به فضای کاری${workspaceName} دعوت شده‌اید. برای پذیرش دعوت، با همان آدرس ایمیل وارد شوید و دکمه زیر را انتخاب کنید.`
      : "برای تنظیم رمز عبور جدید حساب NEXORA، دکمه زیر را انتخاب کنید. اگر این درخواست را ثبت نکرده‌اید، این ایمیل را نادیده بگیرید.";
  const minutes = isVerification ? env.EMAIL_VERIFICATION_TTL_MINUTES : isInvitation ? 7 * 24 * 60 : env.PASSWORD_RESET_TTL_MINUTES;
  const text = `${greeting}\n\n${description}\n\n${action}: ${actionUrl}\n\nاین پیوند تا ${minutes} دقیقه معتبر است و فقط یک بار قابل استفاده است.`;
  const html = `<!doctype html><html lang="fa" dir="rtl"><body style="font-family:Arial,sans-serif;line-height:1.9;color:#172033"><p>${greeting}</p><p>${escapeHtml(description)}</p><p><a href="${escapeHtml(actionUrl)}" style="display:inline-block;padding:12px 20px;background:#172033;color:#fff;text-decoration:none;border-radius:8px">${action}</a></p><p>این پیوند تا ${minutes} دقیقه معتبر است و فقط یک بار قابل استفاده است.</p><p style="color:#687386;font-size:12px">اگر این درخواست را ثبت نکرده‌اید، این پیام را نادیده بگیرید.</p></body></html>`;

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: env.EMAIL_FROM,
      to: [input.to],
      subject: isVerification ? "تأیید آدرس ایمیل NEXORA" : isInvitation ? `دعوت به فضای کاری ${safeWorkspaceName || "NEXORA"}` : "بازیابی رمز عبور NEXORA",
      text,
      html,
    }),
    signal: AbortSignal.timeout(10_000),
  });

  if (!response.ok) {
    // Do not include the provider response body: it can contain recipient metadata.
    await response.body?.cancel();
    throw new Error(`Transactional email delivery failed with HTTP ${response.status}`);
  }

  const payload = await response.json().catch(() => null) as { id?: unknown } | null;
  return payload && typeof payload.id === "string" ? payload.id.slice(0, 180) : null;
}
