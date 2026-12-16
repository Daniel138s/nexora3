import { useMutation, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { useRefreshAll } from "@/features/tasks/queries";
import type { FocusMode, FocusSession, Reminder } from "@/lib/api/types";

export type CreateReminderInput = { title: string; message?: string | null; dueAt: string; taskId?: string | null };
export type CreateFocusSessionInput = { title: string; mode: FocusMode; plannedMinutes: number; taskId?: string | null };

export const useReminders = (limit = 50) => useQuery({
  queryKey: ["reminders", limit],
  queryFn: () => api.get<Reminder[]>(`/reminders?limit=${limit}`),
});

export const useDueReminders = () => useQuery({
  queryKey: ["reminders", "due"],
  queryFn: () => api.get<Reminder[]>("/reminders/due"),
  refetchInterval: 30_000,
  staleTime: 0,
});

export function useCreateReminder() {
  const refresh = useRefreshAll();
  return useMutation({ mutationFn: (input: CreateReminderInput) => api.post<Reminder>("/reminders", input), onSuccess: refresh });
}

export function useUpdateReminder() {
  const refresh = useRefreshAll();
  return useMutation({
    mutationFn: ({ id, ...action }: { id: string } & ({ action: "sent" | "dismiss" } | { action: "snooze"; minutes: number } | { action: "reschedule"; dueAt: string })) =>
      api.patch<Reminder>(`/reminders/${id}`, action),
    onSuccess: refresh,
  });
}

export function useCancelReminder() {
  const refresh = useRefreshAll();
  return useMutation({ mutationFn: (id: string) => api.delete(`/reminders/${id}`), onSuccess: refresh });
}

export const useFocusSessions = (limit = 30, refetchInterval?: number) => useQuery({
  queryKey: ["focus", "sessions", limit],
  queryFn: () => api.get<FocusSession[]>(`/focus/sessions?limit=${limit}`),
  ...(refetchInterval ? { refetchInterval, staleTime: 0 } : {}),
});

export function useStartFocusSession() {
  const refresh = useRefreshAll();
  return useMutation({ mutationFn: (input: CreateFocusSessionInput) => api.post<FocusSession>("/focus/sessions", input), onSuccess: refresh });
}

export function useUpdateFocusSession() {
  const refresh = useRefreshAll();
  return useMutation({
    mutationFn: ({ id, ...input }: { id: string; action: "pause" | "resume" | "complete" | "abandon" | "timer_elapsed" } | { id: string; action: "rate"; rating: number; distractionCount?: number }) =>
      api.patch<FocusSession>(`/focus/sessions/${id}`, input),
    onSuccess: refresh,
  });
}
