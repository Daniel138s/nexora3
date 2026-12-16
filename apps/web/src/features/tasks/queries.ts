import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { toQuery } from "@/lib/api/query-string";
import type { PageMeta, Task, TaskDemandLevel, TaskPriority, TaskStatus } from "@/lib/api/types";

export type TaskFilters = {
  status?: TaskStatus;
  priority?: TaskPriority;
  projectId?: string;
  goalId?: string;
  milestoneId?: string;
  q?: string;
  overdue?: boolean;
  dueAfter?: string;
  dueBefore?: string;
  assigneeId?: string;
  sort?: "createdAt" | "updatedAt" | "dueAt" | "priority";
  order?: "asc" | "desc";
  page?: number;
  pageSize?: number;
};

export type TaskInput = {
  title?: string;
  description?: string | null;
  status?: TaskStatus;
  priority?: TaskPriority;
  dueAt?: string | null;
  estimatedMinutes?: number | null;
  energyRequirement?: TaskDemandLevel;
  focusRequirement?: TaskDemandLevel;
  splitAllowed?: boolean;
  dependencyIds?: string[];
  projectId?: string | null;
  assigneeId?: string | null;
  goalId?: string | null;
  milestoneId?: string | null;
};

export const useTasks = (filters: TaskFilters) =>
  useQuery({
    queryKey: ["tasks", filters],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const { data, meta } = await api.page<Task[]>(`/tasks${toQuery({ pageSize: 20, ...filters })}`);
      return { items: data, meta: meta as PageMeta };
    },
  });

/** Any change to tasks also changes dashboard numbers, goal progress and project counts. */
export function useRefreshAll() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries();
}

export function useCreateTask() {
  const refresh = useRefreshAll();
  return useMutation({ mutationFn: (input: TaskInput & { title: string }) => api.post<Task>("/tasks", input), onSuccess: refresh });
}

export function useUpdateTask() {
  const refresh = useRefreshAll();
  return useMutation({
    mutationFn: ({ id, ...patch }: TaskInput & { id: string }) => api.patch<Task>(`/tasks/${id}`, patch),
    onSuccess: refresh,
  });
}

export function useDeleteTask() {
  const refresh = useRefreshAll();
  return useMutation({ mutationFn: (id: string) => api.delete(`/tasks/${id}`), onSuccess: refresh });
}
