import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import type { Dashboard, Milestone } from "@/lib/api/types";

export const useDashboard = (workspaceId?: string) => useQuery({
  queryKey: ["dashboard", workspaceId ?? "unselected"],
  enabled: Boolean(workspaceId),
  queryFn: () => api.get<Dashboard>("/dashboard"),
});

/** The first unfinished milestone of the given goal (drives the hero card). */
export const useNextMilestone = (goalId: string | undefined) =>
  useQuery({
    queryKey: ["goals", goalId, "next-milestone"],
    enabled: Boolean(goalId),
    queryFn: async () => {
      const milestones = await api.get<Milestone[]>(`/goals/${goalId}/milestones`);
      return milestones.find((m) => m.status !== "done") ?? null;
    },
  });
