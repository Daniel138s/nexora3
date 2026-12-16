"use client";

import { CircleAlert, CircleCheck, X } from "lucide-react";
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { ApiError } from "@/lib/api/client";
import { cn } from "@/lib/cn";

type Toast = { id: number; tone: "ok" | "error"; message: string };
type ToastApi = { success: (message: string) => void; error: (error: unknown) => void; failure: (message: string) => void };

const ToastContext = createContext<ToastApi | null>(null);
let nextId = 1;

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  return "Could not reach the server. Check your connection and try again.";
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);

  const push = useCallback((tone: Toast["tone"], message: string) => {
    const id = nextId++;
    setToasts((current) => [...current.slice(-3), { id, tone, message }]);
    setTimeout(() => setToasts((current) => current.filter((t) => t.id !== id)), tone === "error" ? 7000 : 3500);
  }, []);

  const api = useMemo<ToastApi>(
    () => ({ success: (message) => push("ok", message), error: (error) => push("error", errorMessage(error)), failure: (message) => push("error", message) }),
    [push],
  );

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-20 z-[60] flex flex-col items-center gap-2 px-4 lg:bottom-6" aria-live="polite">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            role={toast.tone === "error" ? "alert" : "status"}
            className={cn(
              "pointer-events-auto flex max-w-md items-start gap-2.5 rounded-xl border bg-white px-4 py-3 text-sm shadow-xl",
              toast.tone === "error" ? "border-bad/30" : "border-ok/30",
            )}
          >
            {toast.tone === "error" ? <CircleAlert size={18} className="mt-0.5 shrink-0 text-bad" /> : <CircleCheck size={18} className="mt-0.5 shrink-0 text-ok" />}
            <p className="flex-1">{toast.message}</p>
            <button aria-label="Dismiss" onClick={() => setToasts((c) => c.filter((t) => t.id !== toast.id))} className="text-faint hover:text-ink">
              <X size={14} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const context = useContext(ToastContext);
  if (!context) throw new Error("useToast must be used inside <ToastProvider>");
  return context;
}
