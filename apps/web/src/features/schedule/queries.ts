import { useMutation, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { toQuery } from "@/lib/api/query-string";
import type { AdaptiveProfile, AdaptiveScheduleOptions, AdaptiveScheduleScenarioId, ScheduleBlock, ScheduleProposal } from "@/lib/api/types";
import { useRefreshAll } from "@/features/tasks/queries";

export const useAdaptiveProfile = () => useQuery({
  queryKey: ["schedule", "adaptive-profile"],
  queryFn: () => api.get<AdaptiveProfile>("/schedule/adaptive-profile"),
  staleTime: 60_000,
});

export const useBlocks = (from: string, to: string) =>
  useQuery({
    queryKey: ["schedule", "blocks", from, to],
    queryFn: () => api.get<ScheduleBlock[]>(`/schedule/blocks${toQuery({ from, to })}`),
  });

export type BlockInput = { taskId?: string; title?: string; startsAt: string; endsAt: string };

export function useCreateBlocks() {
  const refresh = useRefreshAll();
  return useMutation({
    mutationFn: (blocks: BlockInput[]) => api.post<ScheduleBlock[]>("/schedule/commit", { blocks }),
    onSuccess: refresh,
  });
}

export function useUpdateBlock() {
  const refresh = useRefreshAll();
  return useMutation({
    mutationFn: ({ id, ...patch }: { id: string; title?: string; startsAt?: string; endsAt?: string; status?: ScheduleBlock["status"] }) =>
      api.patch<ScheduleBlock>(`/schedule/blocks/${id}`, patch),
    onSuccess: refresh,
  });
}

export function useDeleteBlock() {
  const refresh = useRefreshAll();
  return useMutation({ mutationFn: (id: string) => api.delete(`/schedule/blocks/${id}`), onSuccess: refresh });
}

/** @deprecated The primary calendar planner uses useProposeMyWorkPlan for cross-workspace planning. */
export function useProposeSchedule() {
  return useMutation({
    mutationFn: (input: { horizonDays: number; includeScheduled?: boolean }) => api.post<ScheduleProposal>("/schedule/propose", input),
  });
}

/** @deprecated The primary calendar planner uses useProposeMyWorkPlan for cross-workspace planning. */
export function useProposeAdaptiveSchedule() {
  return useMutation({
    mutationFn: (input: { horizonDays: number; includeScheduled?: boolean }) => api.post<AdaptiveScheduleOptions>("/schedule/adaptive-propose", input),
  });
}

/** @deprecated Kept for older workspace-scoped API clients; use useCommitMyWorkPlan in the product UI. */
export function useCommitAdaptiveSchedule() {
  const refresh = useRefreshAll();
  return useMutation({
    mutationFn: (input: { scenarioId: AdaptiveScheduleScenarioId; blocks: BlockInput[] }) =>
      api.post<ScheduleBlock[]>("/schedule/adaptive-commit", input),
    onSuccess: refresh,
  });
}

export function useSweepMissed() {
  const refresh = useRefreshAll();
  return useMutation({
    mutationFn: () => api.post<{ missedCount: number; taskIds: string[] }>("/schedule/sweep-missed"),
    onSuccess: (result) => {
      if (result.missedCount > 0) void refresh();
    },
  });
}

export type BehaviorFeedbackInput = {
  eventType: "proposal_rejected" | "proposal_edited";
  subjectType?: "proposal";
  idempotencyKey: string;
  metadata?: { reason?: "too_busy" | "wrong_time" | "wrong_priority" | "not_relevant" | "other"; editedFields?: Array<"start" | "end" | "task_order" | "task_selection" | "duration"> };
};

export function useRecordBehaviorEvent() {
  return useMutation({
    mutationFn: (input: BehaviorFeedbackInput) => api.post("/schedule/behavior-events", input),
  });
}
