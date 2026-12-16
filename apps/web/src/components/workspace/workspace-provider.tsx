"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";

export type WorkspaceSummary = {
  id: string;
  name: string;
  slug: string;
  type: "personal" | "team";
  timezone: string;
  ownerId: string;
  role: "owner" | "admin" | "member" | "guest";
  joinedAt: string;
  _count: { members: number; projects: number; tasks: number };
};

type WorkspaceContextValue = {
  workspaces: WorkspaceSummary[];
  activeWorkspace: WorkspaceSummary | null;
  selectedWorkspaceId: string | null;
  isLoading: boolean;
  selectWorkspace: (id: string) => void;
};

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);
const STORAGE_KEY = "nexora-workspace-id";

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ["workspaces"], queryFn: () => api.get<WorkspaceSummary[]>("/workspaces"), staleTime: 60_000 });
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const previousId = useRef<string | null>(null);

  useEffect(() => {
    try { setSelectedWorkspaceId(localStorage.getItem(STORAGE_KEY)); } catch { setSelectedWorkspaceId(null); }
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated || !query.data?.length) return;
    const exists = selectedWorkspaceId && query.data.some((workspace) => workspace.id === selectedWorkspaceId);
    if (!exists) {
      const fallback = query.data.find((workspace) => workspace.type === "personal") ?? query.data[0]!;
      setSelectedWorkspaceId(fallback.id);
      try { localStorage.setItem(STORAGE_KEY, fallback.id); } catch { /* Storage is optional. */ }
      if ((selectedWorkspaceId && selectedWorkspaceId !== fallback.id) || (previousId.current && previousId.current !== fallback.id)) void queryClient.invalidateQueries();
      previousId.current = fallback.id;
      return;
    }
    if (previousId.current && previousId.current !== selectedWorkspaceId) void queryClient.invalidateQueries();
    previousId.current = selectedWorkspaceId;
  }, [hydrated, query.data, selectedWorkspaceId, queryClient]);

  const selectWorkspace = useCallback((id: string) => {
    if (id === selectedWorkspaceId) return;
    setSelectedWorkspaceId(id);
    previousId.current = id;
    try { localStorage.setItem(STORAGE_KEY, id); } catch { /* Storage is optional. */ }
    void queryClient.invalidateQueries();
  }, [queryClient, selectedWorkspaceId]);

  const activeWorkspace = query.data?.find((workspace) => workspace.id === selectedWorkspaceId) ?? query.data?.find((workspace) => workspace.type === "personal") ?? query.data?.[0] ?? null;
  const value = useMemo<WorkspaceContextValue>(() => ({
    workspaces: query.data ?? [],
    activeWorkspace,
    selectedWorkspaceId: activeWorkspace?.id ?? null,
    isLoading: query.isPending,
    selectWorkspace,
  }), [query.data, activeWorkspace, query.isPending, selectWorkspace]);

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace() {
  const value = useContext(WorkspaceContext);
  if (!value) throw new Error("useWorkspace must be used inside WorkspaceProvider");
  return value;
}
