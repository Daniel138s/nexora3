"use client";

import { useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { Logo } from "@/components/layout/logo";
import { Splash } from "@/components/layout/splash";
import { ThemeSwitch } from "@/components/theme/theme-switch";
import { useAuth } from "@/lib/auth/auth-context";

/** Sign-in screens: one centered card, nothing else competing for attention. */
export default function AuthLayout({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (status === "authenticated") {
      const next = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("next") : null;
      router.replace(next && next.startsWith("/") && !next.startsWith("//") ? next : "/");
    }
  }, [status, router]);

  if (status !== "anonymous") return <Splash />;

  return (
    <div className="auth-shell relative flex min-h-dvh flex-col items-center justify-center px-5 py-10">
      <div className="absolute end-5 top-5 sm:end-8 sm:top-8"><ThemeSwitch /></div>
      <div className="mb-10"><Logo /></div>
      <div className="auth-form-card w-full max-w-[400px] rounded-2xl border p-7 sm:p-9">{children}</div>
    </div>
  );
}
