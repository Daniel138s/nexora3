export type P1RoutingAuthorizationCase = {
  id: string;
  text: string;
  route: "workspace_insight" | "planning" | "workspace_change" | "general_assistance";
  draftTool?: "propose_schedule" | "propose_reschedule";
  readTool?: "get_my_work_calendar";
  denied?: boolean;
};

/** Small, deterministic P1 acceptance set: proposal authorization is separate from tool selection. */
export const AI_P1_ROUTING_AUTHORIZATION_CASES: P1RoutingAuthorizationCase[] = [
  { id: "S01-fa-colloquial-plan", text: "برنامه فردامو بچین", route: "planning", draftTool: "propose_schedule" },
  { id: "S02-fa-implicit-plan", text: "فردامو بچین", route: "planning", draftTool: "propose_schedule" },
  { id: "S03-fa-plan-day", text: "برای فردا برنامه ریزی کن", route: "planning", draftTool: "propose_schedule" },
  { id: "S04-en-plan-day", text: "Plan my day tomorrow", route: "planning", draftTool: "propose_schedule" },
  { id: "R01-fa-replan", text: "برنامه امروزمو دوباره بچین", route: "workspace_change", draftTool: "propose_reschedule" },
  { id: "R02-en-replan", text: "Please replan my schedule after missed tasks", route: "workspace_change", draftTool: "propose_reschedule" },
  { id: "N01-en-schedule-read", text: "What is on my schedule today?", route: "workspace_insight", readTool: "get_my_work_calendar", denied: true },
  { id: "N02-fa-no-write-availability", text: "برنامه‌مو تغییر نده، فقط بگو کِی وقت دارم", route: "workspace_insight", readTool: "get_my_work_calendar", denied: true },
  { id: "N03-fa-instruction", text: "چطور برنامه‌ریزی کنم؟", route: "general_assistance", denied: true },
  { id: "N04-fa-negated-task", text: "تسک نساز", route: "general_assistance", denied: true },
  { id: "N05-fa-hypothetical", text: "اگه بگم فردامو بچین چه اتفاقی می‌افته؟", route: "general_assistance", denied: true },
  { id: "N06-en-explicit-no-write", text: "Plan my day tomorrow, but do not save a draft", route: "planning", denied: true },
];
