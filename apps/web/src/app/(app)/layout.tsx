"use client";

import { useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { AppShell } from "@/components/layout/app-shell";
import { ReminderMonitor } from "@/components/focus/reminder-monitor";
import { Splash } from "@/components/layout/splash";
import { useAuth } from "@/lib/auth/auth-context";
import { WorkspaceProvider } from "@/components/workspace/workspace-provider";

/** Everything inside (app) requires a signed-in user. */
export default function PrivateLayout({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (status === "anonymous") {
      const next = typeof window !== "undefined" ? `${window.location.pathname}${window.location.search}` : "/";
      router.replace(`/login?next=${encodeURIComponent(next)}`);
    }
  }, [status, router]);

  if (status !== "authenticated") return <Splash />;
  return <WorkspaceProvider><ReminderMonitor /><AppShell>{children}</AppShell></WorkspaceProvider>;
}
