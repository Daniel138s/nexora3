import { useMutation, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { toQuery } from "@/lib/api/query-string";
import type { Goal, GoalDetail, GoalStatus, KeyResult, Milestone } from "@/lib/api/types";
import { useRefreshAll } from "@/features/tasks/queries";

export type GoalListFilters = { level?: "personal" | "team" | "organization"; period?: "weekly" | "monthly" | "quarterly" | "yearly" | "custom"; parentGoalId?: string | null };

export const useGoals = (status?: GoalStatus, filters: GoalListFilters = {}) =>
  useQuery({
    queryKey: ["goals", "list", status ?? "all", filters],
    queryFn: async () => (await api.page<Goal[]>(`/goals${toQuery({ status, ...filters, pageSize: 100 })}`)).data,
  });

export const useGoal = (id: string) => useQuery({ queryKey: ["goals", "detail", id], queryFn: () => api.get<GoalDetail>(`/goals/${id}`) });

export const useGoalMilestones = (goalId: string | null | undefined) =>
  useQuery({
    queryKey: ["goals", "milestones", goalId],
    enabled: Boolean(goalId),
    queryFn: () => api.get<Milestone[]>(`/goals/${goalId}/milestones`),
  });

export type GoalInput = {
  title?: string;
  description?: string | null;
  successCriteria?: string | null;
  blockers?: string | null;
  deadline?: string | null;
  startDate?: string | null;
  level?: "personal" | "team" | "organization";
  period?: "weekly" | "monthly" | "quarterly" | "yearly" | "custom";
  parentGoalId?: string | null;
  ownerId?: string;
  projectIds?: string[];
  status?: GoalStatus;
};

export function useCreateGoal() {
  const refresh = useRefreshAll();
  return useMutation({
    mutationFn: (input: { title: string; description?: string; successCriteria?: string; blockers?: string; deadline?: string; startDate?: string; level?: "personal" | "team" | "organization"; period?: "weekly" | "monthly" | "quarterly" | "yearly" | "custom"; parentGoalId?: string; ownerId?: string; projectIds?: string[] }) =>
      api.post<GoalDetail>("/goals", input),
    onSuccess: refresh,
  });
}

export function useUpdateGoal() {
  const refresh = useRefreshAll();
  return useMutation({
    mutationFn: ({ id, ...patch }: GoalInput & { id: string }) => api.patch<GoalDetail>(`/goals/${id}`, patch),
    onSuccess: refresh,
  });
}

export function useDeleteGoal() {
  const refresh = useRefreshAll();
  return useMutation({ mutationFn: (id: string) => api.delete(`/goals/${id}`), onSuccess: refresh });
}

export function useCreateMilestone(goalId: string) {
  const refresh = useRefreshAll();
  return useMutation({
    mutationFn: (input: { title: string; description?: string; dueDate?: string }) => api.post<Milestone>(`/goals/${goalId}/milestones`, input),
    onSuccess: refresh,
  });
}

export function useUpdateMilestone(goalId: string) {
  const refresh = useRefreshAll();
  return useMutation({
    mutationFn: ({ id, ...patch }: { id: string; title?: string; description?: string | null; dueDate?: string | null; status?: Milestone["status"] }) =>
      api.patch<Milestone>(`/goals/${goalId}/milestones/${id}`, patch),
    onSuccess: refresh,
  });
}

export function useDeleteMilestone(goalId: string) {
  const refresh = useRefreshAll();
  return useMutation({ mutationFn: (id: string) => api.delete(`/goals/${goalId}/milestones/${id}`), onSuccess: refresh });
}


export type KeyResultInput = {
  title: string;
  description?: string | null;
  unit: string;
  direction: "increase" | "decrease" | "maintain";
  startValue: number;
  currentValue?: number;
  targetValue: number;
  weight: number;
  dueDate?: string | null;
};

export function useCreateKeyResult(goalId: string) {
  const refresh = useRefreshAll();
  return useMutation({
    mutationFn: (input: KeyResultInput) => api.post<KeyResult>(`/goals/${goalId}/key-results`, input),
    onSuccess: refresh,
  });
}

export function useUpdateKeyResult(goalId: string) {
  const refresh = useRefreshAll();
  return useMutation({
    mutationFn: ({ id, ...patch }: Partial<KeyResultInput> & { id: string; position?: number; note?: string }) => api.patch<KeyResult>(`/goals/${goalId}/key-results/${id}`, patch),
    onSuccess: refresh,
  });
}

export function useUpdateKeyResultValue(goalId: string) {
  const refresh = useRefreshAll();
  return useMutation({
    mutationFn: ({ id, currentValue, note }: { id: string; currentValue: number; note?: string }) => api.patch<KeyResult>(`/goals/${goalId}/key-results/${id}/progress`, { currentValue, ...(note ? { note } : {}) }),
    onSuccess: refresh,
  });
}

export function useDeleteKeyResult(goalId: string) {
  const refresh = useRefreshAll();
  return useMutation({ mutationFn: (id: string) => api.delete(`/goals/${goalId}/key-results/${id}`), onSuccess: refresh });
}
