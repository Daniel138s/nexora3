import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import type { DeviceSession, Preferences, User } from "@/lib/api/types";

export const usePreferences = () => useQuery({ queryKey: ["preferences"], queryFn: () => api.get<Preferences>("/users/me/preferences"), staleTime: 5 * 60_000 });

export function useUpdatePreferences() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (patch: Partial<Preferences>) => api.patch<Preferences>("/users/me/preferences", patch),
    onSuccess: async (data) => {
      queryClient.setQueryData(["preferences"], data);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["team-capacity"] }),
        queryClient.invalidateQueries({ queryKey: ["analytics-capacity"] }),
      ]);
    },
  });
}

export const updateProfileRequest = (patch: { name?: string | null; timezone?: string }) => api.patch<User>("/users/me", patch);


export const useDeviceSessions = () => useQuery({
  queryKey: ["auth", "sessions"],
  queryFn: () => api.get<DeviceSession[]>("/auth/sessions"),
  staleTime: 30_000,
});

export function useRevokeDeviceSession() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (familyId: string) => api.delete(`/auth/sessions/${encodeURIComponent(familyId)}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["auth", "sessions"] }),
  });
}
