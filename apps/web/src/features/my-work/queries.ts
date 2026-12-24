import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { toQuery } from "@/lib/api/query-string";
import type { AdaptiveScheduleOptions, AdaptiveScheduleScenarioId } from "@/lib/api/types";

export type MyWorkItem = {
  id: string;
  title: string;
  description?: string | null;
  status: "todo" | "in_progress" | "done" | "cancelled";
  completedAt?: string | null;
  priority: "low" | "medium" | "high" | "urgent";
  startAt?: string | null;
  dueAt: string | null;
  estimatedMinutes: number | null;
  source: "personal" | "team";
  workspaceId: string;
  workspace: {
    id: string;
    name: string;
    type: "personal" | "team";
    role: "owner" | "admin" | "member" | "guest";
  };
  project: { id: string; name: string; color: string | null } | null;
  assignee?: { id: string; name: string | null } | null;
  dependencyState?: "ready" | "blocked";
  scheduledState?: "scheduled" | "unscheduled";
  permissions?: { canView: boolean; canEdit: boolean; canComplete: boolean; canSchedule: boolean };
  upcomingBlocks?: Array<{ id: string; startsAt: string; endsAt: string; status: string }>;
};

export type MyWorkItemsResponse = {
  items: MyWorkItem[];
  meta?: { page: number; pageSize: number; total: number; totalPages: number };
};

export type MyWorkItemsFilters = {
  status?: "open" | "all" | "todo" | "in_progress" | "done" | "cancelled";
  source?: "personal" | "team";
  q?: string;
  overdue?: boolean;
  dueAfter?: string;
  dueBefore?: string;
  page?: number;
  pageSize?: number;
};

export type MyWorkOverview = {
  workspaces: { personal: number; team: number; total: number };
  tasks: {
    open: number;
    personalOpen: number;
    teamOpen: number;
    overdue: number;
    dueNext7Days: number;
    estimatedMinutes: number;
  };
};

type MyWorkScenarioBase = AdaptiveScheduleOptions["scenarios"][number];
type MyWorkBlock = MyWorkScenarioBase["proposal"]["blocks"][number] & { workspaceName?: string; projectName?: string };

export type MyWorkRescheduleTaskAction = {
  taskId: string;
  title: string;
  action: "reschedule" | "resolve_dependency" | "shorten_or_split" | "defer_for_capacity";
  explanation: string;
  missedBlockCount: number;
  deadlineState: "overdue" | "due_soon" | "upcoming" | "none";
  proposedBlockCount: number;
  proposedMinutes: number;
  unscheduledReason: string | null;
  alternatives: string[];
  confidence: "low" | "medium" | "high";
};

export type MyWorkReschedulingSummary = {
  generatedAt: string;
  horizonDays: number;
  reason: "too_busy" | "unexpected_work" | "low_energy" | "dependency" | "unclear" | "other" | null;
  notes: string | null;
  tasksReviewed: number;
  tasksWithMissedBlocks: number;
  missedBlocks: number;
  overdueTasks: number;
  tasksRecoverableInHorizon: number;
  tasksBlockedOrDeferred: number;
  noAutomaticBlockCreation: true;
  elapsedBlocksMarkedMissed: number;
  noTaskDeletion: true;
  noAutomaticDelegation: true;
  contextExplanation?: string;
  taskActions: MyWorkRescheduleTaskAction[];
};

export type MyWorkScenario = Omit<MyWorkScenarioBase, "proposal"> & {
  rescheduling?: MyWorkReschedulingSummary;
  proposal: Omit<MyWorkScenarioBase["proposal"], "blocks" | "unscheduled" | "taskDecisions"> & {
    blocks: MyWorkBlock[];
    unscheduled: Array<MyWorkScenarioBase["proposal"]["unscheduled"][number] & { workspaceName?: string; projectName?: string }>;
    taskDecisions: Array<MyWorkScenarioBase["proposal"]["taskDecisions"][number] & { workspaceName?: string; projectName?: string }>;
  };
};

export type MyWorkNextAction = {
  kind: "suggested_task" | "existing_commitment";
  taskId: string | null;
  title: string;
  startsAt: string;
  endsAt: string;
  minutes?: number;
  source?: "personal" | "team" | null;
  workspaceName?: string | null;
  priority?: "low" | "medium" | "high" | "urgent" | null;
  dueAt?: string | null;
  goal?: { id: string; title: string; status: string; deadline: string | null } | null;
  task?: { id: string; title: string; status: string; goalTitle: string | null } | null;
  estimateEvidence?: { source: string; confidence: string; sampleTasks: number } | null;
  estimateAdjusted?: boolean;
  estimateReason?: string | null;
};

export type MyWorkNextActions = {
  generatedAt: string;
  horizonDays: number;
  summary: {
    tasksConsidered: number;
    tasksScheduled: number;
    blocksCreated: number;
    unscheduledTasks: number;
    availableMinutes: number;
    committedMinutes: number;
    scheduledMinutes: number;
    remainingCapacityMinutes: number;
    utilizationPercent: number;
  };
  nextActions: MyWorkNextAction[];
  recommendedNextAction: MyWorkNextAction | null;
  unscheduled: Array<{ taskId: string; title: string; reason: string }>;
  calendarCommitments: Array<{
    kind: "schedule_block" | "external_event";
    id: string;
    title: string;
    startsAt: string;
    endsAt: string;
    status: string;
    task: { id: string; title: string; status: string; goalTitle: string | null } | null;
    isAllDay: boolean;
  }>;
  selectedScenario: { id: string; title: string; score: number; reason: string; tradeoffs: string[] };
  writesPerformed: false;
  proposalPersisted: false;
  limitations: string[];
};

export type MyWorkPlan = {
  id: string;
  status: "draft" | "applied" | "rejected" | "expired";
  snapshotHash: string;
  createdAt: string;
  expiresAt: string;
  proposal: Omit<AdaptiveScheduleOptions, "scenarios"> & {
    scenarios: MyWorkScenario[];
    scopeSummary?: { personal: number; team: number; total: number };
    taskSummary?: { personal: number; team: number; total: number; readOnlyTeamTasksExcluded?: boolean };
    rescheduling?: MyWorkReschedulingSummary;
  };
};

export function useMyWorkNextActions(horizonDays = 1) {
  return useQuery({
    queryKey: ["my-work", "next-actions", horizonDays],
    queryFn: () => api.get<MyWorkNextActions>(`/my-work/next-actions${toQuery({ horizonDays })}`),
    staleTime: 60_000,
  });
}

export function useMyWorkOverview() {
  return useQuery({
    queryKey: ["my-work", "overview"],
    queryFn: () => api.get<MyWorkOverview>("/my-work/overview"),
    staleTime: 30_000,
  });
}

export function useMyWorkItems(filters: MyWorkItemsFilters = {}) {
  return useQuery({
    queryKey: ["my-work", "items", filters],
    queryFn: async (): Promise<MyWorkItemsResponse> => {
      const query = toQuery({ ...filters, page: filters.page ?? 1, pageSize: filters.pageSize ?? 100, status: filters.status ?? "open", sort: "dueAt", order: "asc" });
      const result = await api.page<MyWorkItem[]>(`/my-work/items${query}`);
      return { items: result.data, meta: result.meta };
    },
    staleTime: 30_000,
  });
}

export function useProposeMyWorkPlan() {
  return useMutation({
    mutationFn: (input: { horizonDays: number }) => api.post<MyWorkPlan>("/my-work/plans/propose", input),
  });
}

export function useProposeMyWorkReschedule() {
  return useMutation({
    mutationFn: (input: { horizonDays: number; reason?: "too_busy" | "unexpected_work" | "low_energy" | "dependency" | "unclear" | "other"; notes?: string }) =>
      api.post<MyWorkPlan>("/my-work/reschedule/propose", input),
  });
}

export function useCommitMyWorkPlan() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, scenarioId, blockIndexes }: { id: string; scenarioId: AdaptiveScheduleScenarioId; blockIndexes?: number[] }) =>
      api.post(`/my-work/plans/${id}/commit`, { scenarioId, ...(blockIndexes ? { blockIndexes } : {}) }),
    onSuccess: async () => { await client.invalidateQueries(); },
  });
}

export type ScheduleReplanChangeSet = {
  id: string;
  status: "proposed" | "applied" | "undone" | "rejected" | "expired";
  automatic: boolean;
  createdAt: string;
  appliedAt: string | null;
  undoneAt: string | null;
  movedBlockCount: number;
  unscheduledTaskCount: number;
  totalTaskCount: number;
  changeSet: {
    added?: Array<{ taskId: string; title: string; startsAt: string; endsAt: string }>;
    moved?: Array<{ blockId: string; taskId: string; title: string; fromStart: string; toStart: string }>;
    removed?: Array<{ blockId: string; taskId: string; title: string; startsAt: string; endsAt: string }>;
    overflow?: Array<{ taskId: string; title: string; reason: string; reasonFa: string; options: { fa: string[]; en: string[] } }>;
    directApplyBlockedReason?: string;
  };
};

export type ScheduleReplanMetrics = {
  periodDays: number;
  replans: number;
  automaticallyApplied: number;
  averageMovedBlocks: number;
  tasksWithoutSlotPercent: number;
};

export function useScheduleReplanMetrics() {
  return useQuery({
    queryKey: ["my-work", "schedule-replan-metrics"],
    queryFn: () => api.get<ScheduleReplanMetrics>("/my-work/schedule-replan-metrics"),
    staleTime: 60_000,
  });
}

export function useScheduleReplans() {
  return useQuery({
    queryKey: ["my-work", "schedule-replans"],
    queryFn: () => api.get<ScheduleReplanChangeSet[]>("/my-work/schedule-replans"),
    staleTime: 10_000,
    refetchInterval: 30_000,
  });
}

export function useRequestScheduleReplan() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.post("/my-work/schedule-replans", {}),
    onSuccess: async () => { await client.invalidateQueries({ queryKey: ["my-work", "schedule-replans"] }); },
  });
}

export function useApplyScheduleReplan() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post(`/my-work/schedule-replans/${id}/apply`, {}),
    onSuccess: async () => { await client.invalidateQueries(); },
  });
}

export function useRejectScheduleReplan() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post(`/my-work/schedule-replans/${id}/reject`, {}),
    onSuccess: async () => { await client.invalidateQueries({ queryKey: ["my-work", "schedule-replans"] }); },
  });
}

export function useUndoScheduleReplan() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post(`/my-work/schedule-replans/${id}/undo`, {}),
    onSuccess: async () => { await client.invalidateQueries(); },
  });
}

export function useRejectMyWorkPlan() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post(`/my-work/plans/${id}/reject`, {}),
    onSuccess: async () => { await client.invalidateQueries({ queryKey: ["my-work"] }); },
  });
}
