import { detectCalendarMutationKind } from "./src/modules/ai/chat-action-planner.js";
const ctx = "برای فردا ساعت ۹ شب تا ۱۰ یک تسک با موضوع خواب بزار\nاز تقویم حذفش کن بزارش برای پس فردا";
console.log("kind(context):", detectCalendarMutationKind(ctx));
console.log("kind(last):", detectCalendarMutationKind("از تقویم حذفش کن بزارش برای پس فردا"));
