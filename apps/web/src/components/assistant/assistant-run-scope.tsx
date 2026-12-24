"use client";

import { useEffect } from "react";
import { useAuth } from "@/lib/auth/auth-context";
import { useWorkspace } from "@/components/workspace/workspace-provider";
import { resetChatRuns, setChatRunIdentity } from "@/features/assistant/chat-run-manager";

/**
 * Keeps the assistant run registry tied to the real session, outside any page.
 *
 * - a remount, a re-render or a transient "loading" state never resets a run;
 * - only a real identity change (other user, other workspace) aborts the old
 *   requests and drops their text;
 * - signing out purges everything, so the next user cannot see the previous one.
 */
export function AssistantRunScope() {
  const { status, user } = useAuth();
  const { activeWorkspace } = useWorkspace();

  useEffect(() => {
    if (status === "anonymous") {
      resetChatRuns();
      return;
    }
    // "loading" means "not known yet", not "logged out": keep the run intact.
    if (status !== "authenticated" || !user) return;
    setChatRunIdentity(`${user.id}:${activeWorkspace?.id ?? "none"}`);
  }, [status, user, activeWorkspace]);

  return null;
}
