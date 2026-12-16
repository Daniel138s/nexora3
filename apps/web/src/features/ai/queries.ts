import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { toQuery } from "@/lib/api/query-string";
import type { AgentRun, AgentRunStatus, AiConversation, AiConversationRecord, ApplyResult, ChatReply, ClarifyQuestion, Draft, GoalPlan, PendingAction, Replan, StoredChatMessage } from "@/lib/api/types";
import { useRefreshAll } from "@/features/tasks/queries";
import { useWorkspace } from "@/components/workspace/workspace-provider";

export type PlanRequest = {
  goal: string;
  deadline: string;
  currentLevel?: string;
  constraints?: string;
  weeklyHours?: number;
  period?: "weekly" | "monthly" | "quarterly" | "yearly" | "custom";
  answers?: { question: string; answer: string }[];
};

export const useClarify = () =>
  useMutation({ mutationFn: (input: { goal: string; deadline?: string }) => api.post<{ questions: ClarifyQuestion[] }>("/ai/goals/clarify", input) });

export const useCreatePlan = () => useMutation({ mutationFn: (input: PlanRequest) => api.post<Draft>("/ai/goals/plan", input) });

export const useReplan = () =>
  useMutation({ mutationFn: ({ goalId, reason }: { goalId: string; reason?: string }) => api.post<Draft>(`/ai/goals/${goalId}/replan`, reason ? { reason } : {}) });

export const useDraft = (id: string | null) =>
  useQuery({ queryKey: ["ai", "draft", id], enabled: Boolean(id), queryFn: () => api.get<Draft>(`/ai/drafts/${id}`) });

export const useOpenDrafts = () =>
  useQuery({
    queryKey: ["ai", "drafts", "open"],
    queryFn: async () => (await api.page<Draft[]>(`/ai/drafts${toQuery({ status: "draft", pageSize: 10 })}`)).data,
  });

export const useSaveDraft = () =>
  useMutation({ mutationFn: ({ id, plan }: { id: string; plan: GoalPlan | Replan }) => api.patch<Draft>(`/ai/drafts/${id}`, { plan }) });

export function useApplyDraft() {
  const refresh = useRefreshAll();
  return useMutation({ mutationFn: (id: string) => api.post<ApplyResult>(`/ai/drafts/${id}/apply`), onSuccess: refresh });
}

export function useRejectDraft() {
  const refresh = useRefreshAll();
  return useMutation({ mutationFn: (id: string) => api.post<Draft>(`/ai/drafts/${id}/reject`), onSuccess: refresh });
}

export function useConversations() {
  const { activeWorkspace } = useWorkspace();
  return useQuery({
    queryKey: ["ai", "conversations", activeWorkspace?.id],
    enabled: Boolean(activeWorkspace?.id),
    queryFn: async () => (await api.page<AiConversation[]>(`/ai/conversations${toQuery({ page: 1, pageSize: 50 })}`)).data,
  });
}

export function useConversationMessages(id: string | null) {
  return useQuery({
    queryKey: ["ai", "conversation-messages", id],
    enabled: Boolean(id),
    queryFn: async () => (await api.page<StoredChatMessage[]>(`/ai/conversations/${id}/messages${toQuery({ page: 1, pageSize: 100 })}`)).data,
  });
}

export function useCreateConversation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (title?: string) => api.post<AiConversationRecord>("/ai/conversations", title ? { title } : {}),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["ai", "conversations"] }),
  });
}

export function useDeleteConversation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/ai/conversations/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["ai", "conversations"] });
      queryClient.invalidateQueries({ queryKey: ["ai", "conversation-messages"] });
    },
  });
}

export function useRenameConversation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, title }: { id: string; title: string }) => api.patch<AiConversationRecord>(`/ai/conversations/${id}`, { title }),
    onSuccess: (_result, variables) => {
      queryClient.invalidateQueries({ queryKey: ["ai", "conversations"] });
      queryClient.invalidateQueries({ queryKey: ["ai", "conversation-messages", variables.id] });
    },
  });
}

export const useChat = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ onDelta, signal, ...input }: ({ conversationId?: string; message: string } | { conversationId: string; regenerate: true; message?: string }) & { onDelta?: (text: string) => void; signal?: AbortSignal }) =>
      api.stream<ChatReply>("/ai/chat/stream", input, onDelta, signal),
    onSuccess: (result) => Promise.all([
      queryClient.invalidateQueries({ queryKey: ["ai", "conversations"] }),
      ...(result.conversationId ? [queryClient.invalidateQueries({ queryKey: ["ai", "conversation-messages", result.conversationId] })] : []),
      queryClient.invalidateQueries({ queryKey: ["ai", "actions"] }),
    ]),
    onError: (_error, input) => Promise.all([
      queryClient.invalidateQueries({ queryKey: ["ai", "conversations"] }),
      ...(input.conversationId ? [queryClient.invalidateQueries({ queryKey: ["ai", "conversation-messages", input.conversationId] })] : []),
    ]),
  });
};

export function usePendingActions() {
  const { activeWorkspace } = useWorkspace();
  return useQuery({
    queryKey: ["ai", "actions", "pending", activeWorkspace?.id],
    enabled: Boolean(activeWorkspace?.id),
    queryFn: async () => {
      const [pending, executing] = await Promise.all([
        api.page<PendingAction[]>(`/ai/actions${toQuery({ status: "pending", pageSize: 100 })}`),
        api.page<PendingAction[]>(`/ai/actions${toQuery({ status: "executing", pageSize: 100 })}`),
      ]);
      return [...pending.data, ...executing.data].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    },
    // While an action is executing, periodically check whether its final status arrived.
    refetchInterval: (query) => query.state.data?.some((action) => action.status === "executing") ? 5_000 : false,
  });
}

export function useApproveAction() {
  const refresh = useRefreshAll();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post<PendingAction>(`/ai/actions/${id}/approve`),
    onSuccess: refresh,
    // A domain conflict can still resolve the pending action as failed. Refresh
    // the action list on errors too, otherwise the UI keeps a stale approval
    // card and lets the user submit the same already-closed action repeatedly.
    onError: () => queryClient.invalidateQueries({ queryKey: ["ai", "actions"] }),
  });
}

export function useRejectAction() {
  const refresh = useRefreshAll();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post<PendingAction>(`/ai/actions/${id}/reject`),
    onSuccess: refresh,
    onError: () => queryClient.invalidateQueries({ queryKey: ["ai", "actions"] }),
  });
}


export function useAgentRuns(status?: AgentRunStatus) {
  const { activeWorkspace } = useWorkspace();
  return useQuery({
    queryKey: ["ai", "runs", activeWorkspace?.id, status ?? "all"],
    enabled: Boolean(activeWorkspace?.id),
    queryFn: async () => (await api.page<AgentRun[]>(`/ai/runs${toQuery({ pageSize: 30, ...(status ? { status } : {}) })}`)).data,
    refetchInterval: (query) => query.state.data?.some((run) => run.status === "queued" || run.status === "running" || run.status === "waiting_approval") ? 2_000 : false,
  });
}

export function useAgentRun(id: string | null) {
  const { activeWorkspace } = useWorkspace();
  return useQuery({
    queryKey: ["ai", "run", activeWorkspace?.id, id],
    enabled: Boolean(id && activeWorkspace?.id),
    queryFn: () => api.get<AgentRun>(`/ai/runs/${id}`),
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status === "queued" || status === "running" || status === "waiting_approval" ? 1_500 : false;
    },
  });
}

export function useCreateAgentRun() {
  const refresh = useRefreshAll();
  return useMutation({
    mutationFn: (objective: string) => api.post<AgentRun>("/ai/runs", { objective }),
    onSuccess: refresh,
  });
}

export function useReplyAgentRun() {
  const refresh = useRefreshAll();
  return useMutation({
    mutationFn: ({ id, message }: { id: string; message: string }) => api.post<AgentRun>(`/ai/runs/${id}/reply`, { message }),
    onSuccess: refresh,
  });
}

export function useCancelAgentRun() {
  const refresh = useRefreshAll();
  return useMutation({
    mutationFn: (id: string) => api.post<AgentRun>(`/ai/runs/${id}/cancel`),
    onSuccess: refresh,
  });
}
