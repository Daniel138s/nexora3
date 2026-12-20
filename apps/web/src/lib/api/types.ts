/** Shapes of the NEXORA API v1 responses used by the web app. Dates arrive as ISO strings. */

export type PageMeta = { page: number; pageSize: number; total: number; totalPages: number };

export type User = {
  id: string;
  email: string;
  name: string | null;
  timezone: string;
  role: "user" | "support" | "admin";
  emailVerified: boolean;
  emailVerifiedAt: string | null;
  createdAt: string;
};

export type Session = { user: User; accessToken: string };

export type DeviceSession = { id: string; userAgent: string | null; createdAt: string; lastRefreshedAt: string; expiresAt: string; isCurrent: boolean };

export type GoalHealth = "completed" | "on_track" | "at_risk" | "overdue" | "no_deadline";

export type GoalProgress = {
  percent: number;
  tasksTotal: number;
  tasksDone: number;
  overdueTasks: number;
  milestonesTotal: number;
  milestonesDone: number;
  keyResultsTotal: number;
  keyResultsAchieved: number;
  health: GoalHealth;
};

export type ScheduleBlock = {
  id: string;
  workspaceId: string;
  taskId: string | null;
  title: string;
  startsAt: string;
  endsAt: string;
  status: "planned" | "completed" | "missed" | "cancelled";
};

export type DashboardCalendarEntry = {
  id: string;
  title: string;
  startsAt: string;
  endsAt: string;
  status: string;
  kind: "schedule_block" | "external_event";
  source: string;
  taskId?: string | null;
  isAllDay?: boolean;
  location?: string | null;
  htmlLink?: string | null;
};

export type Dashboard = {
  timezone: string;
  workspaceTimezone: string;
  tasks: {
    todo: number;
    in_progress: number;
    done: number;
    cancelled: number;
    overdue: number;
    dueToday: number;
    doneThisWeek: number;
  };
  today: { date: string; blocks: DashboardCalendarEntry[] };
  upcomingBlocks: DashboardCalendarEntry[];
  goals: { id: string; title: string; deadline: string | null; progress?: GoalProgress }[];
};

export type TeamCapacityStatus = "available" | "near_capacity" | "over_capacity" | "not_configured" | "not_shared";
export type TeamCapacityMember = {
  user: Pick<User, "id" | "name" | "email" | "timezone">;
  role: "owner" | "admin" | "member" | "guest";
  openTasks: number;
  estimatedMinutes: number;
  unplannedTaskMinutes: number;
  focusSeconds: number;
  scheduledMinutesNext7Days: number;
  calendarBusyMinutesNext7Days: number;
  externalCalendarEventsNext7Days: number;
  availableMinutesNext7Days: number;
  busyMinutesNext7Days: number;
  workloadPercent: number | null;
  availabilityStatus: TeamCapacityStatus;
};
export type TeamCapacity = {
  members: TeamCapacityMember[];
  unassigned: { openTasks: number; estimatedMinutes: number };
};
export type TeamIntelligence = TeamCapacity & {
  forecast: {
    horizonDays: 7;
    measurableMembers: number;
    unmeasuredMembers: number;
    totalCapacityMinutes: number;
    totalDemandMinutes: number;
    utilizationPercent: number | null;
    overCapacityMembers: number;
    nearCapacityMembers: number;
    notSharingOrConfiguredMembers: number;
    workloadSpreadPercent: number | null;
    unassignedOpenTasks: number;
    unassignedEstimatedMinutes: number;
    confidence: "insufficient_data" | "partial" | "based_on_shared_capacity";
  };
  deliverySignals: Array<{ userId: string; name: string; completedTasksLast30Days: number; openTasks: number }>;
  recommendations: Array<{
    task: { id: string; title: string; priority: TaskPriority; estimatedMinutes: number | null; dueAt: string | null; projectId: string | null };
    status: "needs_estimate" | "no_capacity" | "candidates_found";
    reason: string;
    candidates: Array<{ userId: string; name: string; role: string; headroomMinutes: number; workloadPercent: number | null; capacityFitScore: number; reasons: string[] }>;
  }>;
  canViewAllocationRecommendations: boolean;
  generatedAt: string;
  limitations: string[];
};

export type Project = {
  id: string;
  name: string;
  description: string | null;
  status: "active" | "archived";
  createdAt: string;
  updatedAt: string;
  _count: { tasks: number };
};

export type Milestone = {
  id: string;
  goalId: string;
  title: string;
  description: string | null;
  dueDate: string | null;
  position: number;
  status: "pending" | "in_progress" | "done";
};

export type TaskStatus = "todo" | "in_progress" | "done" | "cancelled";
export type TaskPriority = "low" | "medium" | "high" | "urgent";
export type TaskDemandLevel = "low" | "medium" | "high";

export type TaskDependency = { taskId: string; dependsOnId: string; dependsOn: { id: string; title: string; status: TaskStatus } };

export type Task = {
  id: string;
  projectId: string | null;
  goalId: string | null;
  milestoneId: string | null;
  assigneeId?: string | null;
  assignee?: { id: string; name: string | null; email: string } | null;
  project?: { id: string; name: string; color?: string | null } | null;
  title: string;
  description: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  dueAt: string | null;
  estimatedMinutes: number | null;
  energyRequirement: TaskDemandLevel;
  focusRequirement: TaskDemandLevel;
  splitAllowed: boolean;
  dependencies?: TaskDependency[];
  parentTaskId?: string | null;
  parentTask?: { id: string; title: string } | null;
  subtasks?: Array<{ id: string; title: string; status: TaskStatus; priority: TaskPriority; dueAt: string | null; position: number }>;
  labels?: Array<{ label: { id: string; name: string; color: string } }>;
  recurrenceDefinition?: { id: string; isActive: boolean; frequency: "daily" | "weekly" | "monthly"; interval: number; nextRunAt: string; localTime: string; timezone: string; generatedCount: number } | null;
  _count?: { comments: number; subtasks: number };
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type GoalStatus = "active" | "paused" | "completed" | "abandoned";

export type GoalLevel = "personal" | "team" | "organization";
export type GoalPeriod = "weekly" | "monthly" | "quarterly" | "yearly" | "custom";
export type KeyResultDirection = "increase" | "decrease" | "maintain";
export type KeyResultHistory = { id: string; value: number; progressPercent: number; note: string | null; createdAt: string };
export type KeyResult = {
  id: string;
  goalId: string;
  title: string;
  description: string | null;
  unit: string;
  direction: KeyResultDirection;
  startValue: number;
  currentValue: number;
  targetValue: number;
  weight: number;
  dueDate: string | null;
  position: number;
  progressPercent: number;
  history?: KeyResultHistory[];
};

export type Goal = {
  id: string;
  workspaceId: string;
  ownerId: string | null;
  parentGoalId: string | null;
  level: GoalLevel;
  period: GoalPeriod;
  startDate: string | null;
  title: string;
  description: string | null;
  successCriteria: string | null;
  blockers: string | null;
  deadline: string | null;
  status: GoalStatus;
  completedAt: string | null;
  createdAt: string;
  progress?: GoalProgress;
};

export type GoalProgressHistoryEntry = { id: string; progressPercent: number; source: string; note: string | null; createdAt: string };
export type GoalDetail = Goal & {
  milestones: Milestone[];
  progressHistory: GoalProgressHistoryEntry[];
  permissions: { canEdit: boolean };
  keyResults: KeyResult[];
  projectLinks: Array<{ project: { id: string; name: string; status: string; dueAt: string | null } }>;
  children: Array<{ id: string; title: string; status: GoalStatus; deadline: string | null; level: GoalLevel; period: GoalPeriod }>;
};

export type AvailabilityWindow = { weekday: number; start: string; end: string };

export type RoutineFrequency = "daily" | "weekly" | "monthly";
export type RoutineOccurrenceStatus = "planned" | "completed" | "skipped" | "missed";

export type RoutineStats = {
  currentStreak: number;
  longestStreak: number;
  completedLast30Days: number;
  dueLast30Days: number;
  completionRateLast30Days: number;
};

export type RoutineOccurrence = {
  id: string;
  routineId: string;
  occurrenceDate: string;
  startsAt: string | null;
  endsAt: string | null;
  status: RoutineOccurrenceStatus;
  completedAt: string | null;
  skippedAt: string | null;
  note: string | null;
  calendarConflict?: boolean;
  scheduleBlock?: { id: string; status?: ScheduleBlock["status"] } | null;
  routine?: { id: string; title: string; frequency: RoutineFrequency; timeOfDay: string | null; durationMinutes: number; isActive: boolean };
};

export type Routine = {
  id: string;
  title: string;
  description: string | null;
  frequency: RoutineFrequency;
  interval: number;
  weekdays: number[];
  dayOfMonth: number | null;
  startDate: string;
  endDate: string | null;
  timeOfDay: string | null;
  durationMinutes: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  stats: RoutineStats;
  upcomingOccurrences: RoutineOccurrence[];
};

export type Preferences = {
  locale: "fa" | "en";
  weekStartsOn: number;
  remindersEnabled: boolean;
  morningBriefingEnabled: boolean;
  morningBriefingTime: string;
  eveningReviewEnabled: boolean;
  eveningReviewTime: string;
  maxDailyWorkMinutes: number;
  bufferMinutes: number;
  autoScheduleNewTasks: boolean;
  automationLevel: "manual" | "suggest" | "auto_schedule" | "auto_reschedule";
  shareAvailabilityWithWorkspace: boolean;
  availability: AvailabilityWindow[];
};

export type ProposedBlock = { taskId: string; title: string; startsAt: string; endsAt: string };
export type PlannerDaySummary = {
  date: string;
  freeWindowMinutes: number;
  availableMinutes: number;
  maxDailyMinutes: number;
  committedMinutes: number;
  scheduledMinutes: number;
  remainingCapacityMinutes: number;
  utilizationPercent: number;
};
export type PlannerSummary = {
  tasksConsidered: number;
  tasksScheduled: number;
  blocksCreated: number;
  unscheduledTasks: number;
  freeWindowMinutes: number;
  availableMinutes: number;
  maxCapacityMinutes: number;
  committedMinutes: number;
  scheduledMinutes: number;
  remainingCapacityMinutes: number;
  utilizationPercent: number;
};
export type AdaptiveFocusWindow = {
  id: "morning" | "midday" | "afternoon" | "evening";
  label: string;
  startHour: number;
  endHour: number;
  averageRating: number | null;
  averageDistractions: number | null;
  score: number | null;
  sampleCount: number;
};
export type AdaptiveDurationCalibration = {
  energyRequirement: TaskDemandLevel;
  focusRequirement: TaskDemandLevel;
  sampleTasks: number;
  averageActualToEstimateRatio: number;
  correctionFactor: number;
  direction: "increase" | "decrease" | "stable";
};
export type AdaptiveProfile = {
  confidence: "low" | "learning" | "high";
  observationDays: number;
  completedFocusSessions: number;
  ratedFocusSessions: number;
  completedTasksWithTimeData: number;
  bestFocusWindow: AdaptiveFocusWindow["id"] | null;
  focusWindows: AdaptiveFocusWindow[];
  durationCalibrations: AdaptiveDurationCalibration[];
  recommendations: string[];
};
export type PlannerTaskDecision = {
  taskId: string;
  title: string;
  originalEstimateMinutes: number | null;
  planningEstimateMinutes: number;
  estimateAdjusted: boolean;
  estimateAdjustmentFactor: number;
  estimateReason: string | null;
  estimateEvidence: {
    source: "user_estimate" | "personal_calibration" | "system_default";
    confidence: "low" | "medium" | "high";
    sampleTasks: number;
  };
  blockedBy: string[];
};
export type ScheduleProposal = {
  blocks: ProposedBlock[];
  taskDecisions: PlannerTaskDecision[];
  adaptive: { profile: AdaptiveProfile; adjustedTaskCount: number };
  unscheduled: { taskId: string; title: string; reason: string }[];
  warnings: string[];
  summary: PlannerSummary;
  days: PlannerDaySummary[];
};

export type AdaptiveScheduleScenarioId = "balanced" | "lighter_load" | "longer_focus";
export type AdaptiveScheduleScenario = {
  id: AdaptiveScheduleScenarioId;
  title: string;
  description: string;
  tradeoffs: string[];
  score: number;
  metrics: {
    tasksScheduled: number;
    tasksConsidered: number;
    blocksCreated: number;
    unscheduledTasks: number;
    scheduledMinutes: number;
    remainingCapacityMinutes: number;
    utilizationPercent: number;
  };
  proposal: Omit<ScheduleProposal, "adaptive">;
};
export type AdaptiveScheduleOptions = {
  version: 1;
  generatedAt: string;
  horizonDays: number;
  recommendedScenarioId: AdaptiveScheduleScenarioId;
  recommendationReason: string;
  scenarios: AdaptiveScheduleScenario[];
  adaptive: { profile: AdaptiveProfile; adjustedTaskCount: number };
  safeguards: {
    scoresAreComparativeHeuristics: true;
    noAutomaticWrites: true;
    respectsConfiguredDailyLimit: true;
    usesOneSharedPlanningSnapshot: true;
  };
  personalization: {
    usedBehaviorData: boolean;
    confidence: "low" | "learning" | "high" | "unavailable";
    explanation: string;
  };
  limitations: string[];
};

// ---------- AI ----------

export type PlanTask = {
  title: string;
  description?: string;
  estimatedMinutes: number;
  priority: TaskPriority;
  dueDate?: string;
};
export type PlanMilestone = { title: string; description?: string; dueDate: string; tasks: PlanTask[] };
export type PlanKeyResult = {
  title: string;
  description?: string;
  unit: string;
  direction: "increase" | "decrease" | "maintain";
  startValue: number;
  currentValue: number;
  targetValue: number;
  weight: number;
};
export type GoalPlan = {
  title: string;
  successCriteria: string;
  deadline: string;
  assumptions: string[];
  uncertainties: string[];
  keyResults?: PlanKeyResult[];
  milestones: PlanMilestone[];
};
export type Replan = {
  summary: string;
  assumptions: string[];
  adjustments: { taskId: string; newDueDate: string; reason: string }[];
};

export type Draft = {
  id: string;
  kind: "goal_plan" | "replan";
  status: "draft" | "applied" | "rejected";
  input: Record<string, unknown>;
  plan: GoalPlan | Replan;
  warnings: string[];
  goalId: string | null;
  createdAt: string;
  appliedAt: string | null;
};

export type ClarifyQuestion = { id: string; question: string; why: string };

export type PendingActionPreview = {
  kind: "my_work_schedule";
  available: boolean;
  status?: string;
  proposalExpiresAt?: string;
  scenarioId: string;
  scenarioTitle?: string;
  taskSummary?: { personal?: number; team?: number; total?: number } | null;
  metrics?: Record<string, unknown> | null;
  tradeoffs?: unknown[];
  totalBlocks?: number;
  blocks?: Array<{ taskId: string | null; title: string; startsAt: string | null; endsAt: string | null; source: string | null; workspaceName: string | null; projectName: string | null }>;
  totalUnscheduled?: number;
  unscheduled?: Array<{ title: string; reason: string }>;
  warnings?: unknown[];
  rescheduling?: {
    tasksReviewed?: number;
    missedBlocks?: number;
    overdueTasks?: number;
    tasksRecoverableInHorizon?: number;
    elapsedBlocksMarkedMissed?: number;
    taskActions?: Array<{ title: string; action: string; explanation: string }>;
  } | null;
};

export type PendingAction = {
  id: string;
  tool: string;
  summary: string;
  args?: unknown;
  status: "pending" | "executing" | "executed" | "rejected" | "failed";
  result: unknown;
  expiresAt: string;
  createdAt: string;
  resolvedAt?: string | null;
  agentRunId?: string | null;
  preview?: PendingActionPreview;
};

export type AgentRunStatus = "queued" | "running" | "waiting_approval" | "waiting_input" | "completed" | "failed" | "cancelled";

export type AgentRunStep = {
  id: string;
  sequence: number;
  kind: string;
  status: string;
  title: string;
  detail: string | null;
  payload: unknown;
  createdAt: string;
  completedAt: string | null;
};

export type AgentRun = {
  id: string;
  objective: string;
  status: AgentRunStatus;
  summary: string | null;
  error: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  stepsCount: number;
  actionsCount: number;
  steps?: AgentRunStep[];
  actions?: PendingAction[];
};

export type AiConversationRecord = {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
};

export type AiConversation = AiConversationRecord & {
  messageCount: number;
  preview: string | null;
  lastMessageAt: string;
};

export type SemanticIntentView = {
  version: 1;
  route: "workspace_change" | "workspace_insight" | "planning" | "general_assistance";
  domain: "task" | "calendar" | "goal" | "project" | "team" | "document" | "routine" | "focus" | "mixed" | "general";
  domains: string[];
  action: "create" | "update" | "delete" | "complete" | "assign" | "schedule" | "reschedule" | "plan" | "analyze" | "inspect" | "explain" | "unknown";
  actions: string[];
  operation: "read" | "write" | "planning" | "mixed" | "unknown";
  confidence: number;
  explicitMutation: boolean;
  instructional: boolean;
  hasTemporalReference: boolean;
  requiresClarification: boolean;
  evidence: string[];
};

export type StoredChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
  toolsUsed: string[];
  semanticIntent?: SemanticIntentView;
  actions: PendingAction[];
};

export type ChatReply = { reply: string; toolsUsed: string[]; pendingActions: PendingAction[]; semanticIntent?: SemanticIntentView; conversationId?: string };

export type ApplyResult =
  | { kind: "goal_plan"; goalId: string; keyResults: number; milestones: number; tasks: number }
  | { kind: "replan"; goalId: string | null; updatedTasks: number };


export type AssistantInsight = {
  id: string;
  tone: "positive" | "warning" | "info";
  title: string;
  description: string;
  href: string;
};

export type AssistantOverview = {
  date: string;
  timezone: string;
  greetingName: string | null;
  summary: string;
  stats: {
    openTasks: number;
    overdueTasks: number;
    dueTodayTasks: number;
    completedToday: number;
    plannedMinutes: number;
    completedMinutes: number;
    workloadMinutes: number;
    focusMinutes: number;
    routinesDue: number;
    routinesCompleted: number;
    routinesPending: number;
    maxDailyWorkMinutes: number;
  };
  priorities: Pick<Task, "id" | "title" | "priority" | "status" | "dueAt" | "estimatedMinutes">[];
  dueToday: Pick<Task, "id" | "title" | "priority" | "dueAt" | "estimatedMinutes">[];
  blocks: Pick<ScheduleBlock, "id" | "title" | "startsAt" | "endsAt" | "status" | "taskId">[];
  routines: { id: string; title: string; timeOfDay: string | null; durationMinutes: number; status: RoutineOccurrenceStatus }[];
  goals: { id: string; title: string; deadline: string | null }[];
  insights: AssistantInsight[];
};

export type AssistantBriefing = {
  id: string;
  kind: "morning" | "evening";
  localDate: string;
  title: string;
  body: string;
  payload: unknown;
  readAt: string | null;
  pushedAt: string | null;
  createdAt: string;
};

// ---------- Focus & reminders ----------

export type ReminderStatus = "scheduled" | "sent" | "dismissed" | "cancelled";
export type Reminder = {
  id: string;
  title: string;
  message: string | null;
  dueAt: string;
  status: ReminderStatus;
  sentAt: string | null;
  taskId: string | null;
  task?: { id: string; title: string; status: TaskStatus } | null;
  createdAt: string;
  updatedAt: string;
};

export type FocusMode = "focus" | "short_break" | "long_break";
export type FocusSessionStatus = "running" | "paused" | "completed" | "abandoned";
export type FocusSession = {
  id: string;
  title: string;
  mode: FocusMode;
  status: FocusSessionStatus;
  plannedMinutes: number;
  elapsedSeconds: number;
  startedAt: string;
  lastResumedAt: string | null;
  endedAt: string | null;
  taskId: string | null;
  task?: { id: string; title: string; status: TaskStatus } | null;
  qualityRating: number | null;
  distractionCount: number;
  createdAt: string;
  updatedAt: string;
};
