"use client";

import { useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  api,
  publishLogout,
  publishSession,
  refreshSession,
  setAccessToken,
  setSessionExpiredHandler,
} from "@/lib/api/client";
import type { Session, User } from "@/lib/api/types";

type AuthState =
  | { status: "loading"; user: null }
  | { status: "anonymous"; user: null }
  | { status: "authenticated"; user: User };

export type RegistrationResult = Session | { user: User; verificationRequired: true };

type AuthContextValue = AuthState & {
  login: (input: { email: string; password: string }) => Promise<void>;
  register: (input: { email: string; password: string; name?: string; timezone?: string }) => Promise<RegistrationResult>;
  logout: () => Promise<void>;
  /** Replaces the cached user after the profile was edited. */
  updateUser: (user: User) => void;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<AuthState>({ status: "loading", user: null });

  const clearSession = useCallback(() => {
    setAccessToken(null);
    queryClient.clear();
    setState({ status: "anonymous", user: null });
  }, [queryClient]);

  // Restore the session from the HttpOnly refresh cookie when the app opens.
  useEffect(() => {
    let active = true;
    refreshSession()
      .then((session) => active && setState({ status: "authenticated", user: session.user }))
      .catch(() => active && setState({ status: "anonymous", user: null }));
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    setSessionExpiredHandler(clearSession);
    return () => setSessionExpiredHandler(null);
  }, [clearSession]);

  useEffect(() => {
    const onSessionUpdated = (event: Event) => {
      const session = (event as CustomEvent<Session>).detail;
      if (session?.user) setState({ status: "authenticated", user: session.user });
    };
    const onSessionEnded = () => clearSession();

    window.addEventListener("nexora:session-updated", onSessionUpdated);
    window.addEventListener("nexora:session-ended", onSessionEnded);
    return () => {
      window.removeEventListener("nexora:session-updated", onSessionUpdated);
      window.removeEventListener("nexora:session-ended", onSessionEnded);
    };
  }, [clearSession]);

  const start = useCallback((session: Session) => {
    publishSession(session);
    setState({ status: "authenticated", user: session.user });
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      ...state,
      login: async (input) => start(await api.post<Session>("/auth/login", input, { auth: false })),
      register: async (input) => {
        const result = await api.post<RegistrationResult>("/auth/register", input, { auth: false });
        if ("accessToken" in result) start(result);
        return result;
      },
      updateUser: (user) => setState({ status: "authenticated", user }),
      logout: async () => {
        try {
          await api.post("/auth/logout", undefined, { auth: false });
        } finally {
          publishLogout();
          clearSession();
        }
      },
    }),
    [state, start, clearSession],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used inside <AuthProvider>");
  return context;
}
