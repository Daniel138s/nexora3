export type TeamCapacityCandidate = {
  user: { id: string; name: string | null; email?: string | null };
  role: "owner" | "admin" | "member" | "guest";
  availableMinutesNext7Days: number;
  busyMinutesNext7Days: number;
  unplannedTaskMinutes: number;
  workloadPercent: number | null;
  availabilityStatus: "available" | "near_capacity" | "over_capacity" | "not_configured" | "not_shared";
};

export type UnassignedTeamTask = {
  id: string;
  title: string;
  priority: "low" | "medium" | "high" | "urgent";
  estimatedMinutes: number | null;
  dueAt: Date | null;
  projectId: string | null;
};

export function calculateCapacityHeadroom(member: TeamCapacityCandidate) {
  if (member.availabilityStatus === "not_shared" || member.availabilityStatus === "not_configured") return null;
  return Math.max(0, member.availableMinutesNext7Days - member.busyMinutesNext7Days - member.unplannedTaskMinutes);
}

/** Deterministic capacity-only allocation suggestions. It deliberately does not claim skill fit. */
export function recommendUnassignedTaskCandidates(
  tasks: UnassignedTeamTask[],
  members: TeamCapacityCandidate[],
) {
  const eligible = members
    .filter((member) => member.role !== "guest")
    .map((member) => ({ member, headroom: calculateCapacityHeadroom(member) }))
    .filter((entry): entry is { member: TeamCapacityCandidate; headroom: number } => entry.headroom !== null);

  const priorityWeight = { urgent: 4, high: 3, medium: 2, low: 1 } as const;
  const orderedTasks = [...tasks].sort((a, b) => {
    const priority = priorityWeight[b.priority] - priorityWeight[a.priority];
    if (priority) return priority;
    if (a.dueAt && b.dueAt) return a.dueAt.getTime() - b.dueAt.getTime();
    if (a.dueAt) return -1;
    if (b.dueAt) return 1;
    return a.id.localeCompare(b.id);
  });

  return orderedTasks.map((task) => {
    if (!task.estimatedMinutes || task.estimatedMinutes <= 0) {
      return { task, status: "needs_estimate" as const, candidates: [], reason: "Add a realistic estimate before comparing member capacity." };
    }
    const candidates = eligible
      .filter(({ headroom }) => headroom >= task.estimatedMinutes!)
      .map(({ member, headroom }) => {
        const capacity = Math.max(1, member.availableMinutesNext7Days);
        const remainingRatio = Math.max(0, Math.min(1, headroom / capacity));
        const score = Math.round(remainingRatio * 100);
        return {
          userId: member.user.id,
          name: member.user.name ?? member.user.email ?? "Team member",
          role: member.role,
          headroomMinutes: headroom,
          workloadPercent: member.workloadPercent,
          capacityFitScore: score,
          reasons: [
            `${headroom} minutes of estimated headroom remain this week`,
            member.workloadPercent === null ? "Workload percentage is unavailable" : `Current workload is ${member.workloadPercent}%`,
          ],
        };
      })
      .sort((a, b) => b.capacityFitScore - a.capacityFitScore || b.headroomMinutes - a.headroomMinutes)
      .slice(0, 3);

    return {
      task,
      status: candidates.length ? "candidates_found" as const : "no_capacity" as const,
      candidates,
      reason: candidates.length
        ? "Candidates are ranked by remaining declared capacity only; skills and task-specific fit are not modeled yet."
        : "No member with shared, configured capacity has enough estimated headroom for this task.",
    };
  });
}

export function summarizeTeamCapacity(members: TeamCapacityCandidate[], unassignedOpenTasks: number, unassignedEstimatedMinutes: number) {
  const measurable = members.filter((member) => member.workloadPercent !== null);
  const workloads = measurable.map((member) => member.workloadPercent!).sort((a, b) => a - b);
  const totalCapacityMinutes = measurable.reduce((sum, member) => sum + member.availableMinutesNext7Days, 0);
  const totalDemandMinutes = measurable.reduce((sum, member) => sum + member.busyMinutesNext7Days + member.unplannedTaskMinutes, 0);
  const utilizationPercent = totalCapacityMinutes > 0 ? Math.round((totalDemandMinutes / totalCapacityMinutes) * 100) : null;
  return {
    horizonDays: 7 as const,
    measurableMembers: measurable.length,
    unmeasuredMembers: members.length - measurable.length,
    totalCapacityMinutes,
    totalDemandMinutes,
    utilizationPercent,
    overCapacityMembers: members.filter((member) => member.availabilityStatus === "over_capacity").length,
    nearCapacityMembers: members.filter((member) => member.availabilityStatus === "near_capacity").length,
    notSharingOrConfiguredMembers: members.filter((member) => member.availabilityStatus === "not_shared" || member.availabilityStatus === "not_configured").length,
    workloadSpreadPercent: workloads.length > 1 ? workloads[workloads.length - 1]! - workloads[0]! : workloads.length === 1 ? 0 : null,
    unassignedOpenTasks,
    unassignedEstimatedMinutes,
    confidence: measurable.length === 0 ? "insufficient_data" as const : members.length - measurable.length > 0 ? "partial" as const : "based_on_shared_capacity" as const,
  };
}
