import { selectChatToolNames } from "./src/modules/ai/chat-context-router.js";
import { classifySemanticIntent } from "./src/modules/ai/semantic-intent.js";
const ctx = "برای فردا ساعت ۹ شب تا ۱۰ یک تسک با موضوع خواب بزار\nاز تقویم حذفش کن بزارش برای پس فردا";
const last = "از تقویم حذفش کن بزارش برای پس فردا";
for (const t of [last, ctx]) {
  const i = classifySemanticIntent(t);
  console.log(JSON.stringify(t.slice(0, 60)), "|", i.route, i.action, JSON.stringify(i.domains), i.operation, "| tools:", JSON.stringify(selectChatToolNames(i.route as any, t)));
}
const ctx2 = "یک بلوک تقویم برای دیپ لرنینگ بساز\nاولا فردا شنبه هست دوما بزارش توي برنامم";
const i2 = classifySemanticIntent(ctx2);
console.log("1763 ctx |", i2.route, i2.action, JSON.stringify(i2.domains), i2.operation, "| tools:", JSON.stringify(selectChatToolNames(i2.route as any, ctx2)));
