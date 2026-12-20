import { selectChatToolNames, hasExplicitTaskTitle } from "./src/modules/ai/chat-context-router.js";
import { classifySemanticIntent } from "./src/modules/ai/semantic-intent.js";
import { isTaskCreationCommand, extractTaskTitle } from "./src/modules/ai/chat-action-planner.js";
for (const t of ["تسک من را تکمیل کن: Review release checklist", "همین طور برای پس فردا همین ساعت بزار خواب", "Create a task called Prepare release checklist"]) {
  const i = classifySemanticIntent(t);
  console.log(JSON.stringify(t));
  console.log("  intent:", i.route, i.action, JSON.stringify(i.domains), i.operation);
  console.log("  tools:", JSON.stringify(selectChatToolNames(i.route === "workspace_change" ? "workspace_change" : i.route === "planning" ? "planning" : "workspace_insight", t)));
  console.log("  isCreate:", isTaskCreationCommand(t), "| title:", JSON.stringify(extractTaskTitle(t)));
}
