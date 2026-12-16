"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { CheckCircle2, LoaderCircle, ShieldAlert } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { useWorkspace } from "@/components/workspace/workspace-provider";
import { useLanguage } from "@/components/i18n/language-provider";

export default function AcceptWorkspaceInvitePage() {
  return <Suspense fallback={<div className="product-panel p-8 text-center text-xs product-muted">Checking invitation…</div>}><AcceptWorkspaceInvite /></Suspense>;
}

function AcceptWorkspaceInvite() {
  const params = useSearchParams();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { t } = useLanguage();
  const { selectWorkspace } = useWorkspace();
  const token = params.get("token");
  const [state, setState] = useState<"loading" | "success" | "error">("loading");
  const [message, setMessage] = useState(t("در حال بررسی دعوت‌نامه…", "Checking your invitation…"));
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    let active = true;
    if (!token) {
      setState("error");
      setMessage(t("لینک دعوت‌نامه معتبر نیست یا توکن آن وجود ندارد.", "This invitation link is missing its token."));
      return;
    }
    api.post<{ workspace: { id: string; name: string }; role: string }>("/workspaces/invitations/accept", { token })
      .then(async (result) => {
        if (!active) return;
        selectWorkspace(result.workspace.id);
        await queryClient.invalidateQueries();
        setState("success");
        setMessage(t(`با موفقیت به ${result.workspace.name} پیوستی.`, `You’ve joined ${result.workspace.name}.`));
        window.setTimeout(() => router.replace("/team"), 1200);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setState("error");
        setMessage(error instanceof Error ? error.message : t("پذیرش دعوت‌نامه ناموفق بود.", "Could not accept this invitation."));
      });
    return () => { active = false; };
  }, [token, queryClient, router, selectWorkspace, t]);

  return <div className="product-page invite-accept-page"><section className="product-panel invite-accept-card"><span className={`invite-accept-icon ${state}`}>{state === "loading" ? <LoaderCircle size={22} /> : state === "success" ? <CheckCircle2 size={22} /> : <ShieldAlert size={22} />}</span><h1>{state === "success" ? t("به فضای کاری خوش آمدی", "Welcome to the workspace") : state === "error" ? t("دعوت‌نامه قابل پذیرش نیست", "Invitation unavailable") : t("در حال پذیرش دعوت‌نامه", "Accepting invitation")}</h1><p>{message}</p>{state === "error" && <button className="product-btn" onClick={() => router.replace("/team")}>{t("بازگشت به فضای کاری", "Back to workspace")}</button>}</section></div>;
}
