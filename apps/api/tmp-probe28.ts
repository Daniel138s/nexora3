import { buildDialogueFrame } from "./src/modules/ai/dialogue-intelligence.js";
import { buildIntentContextText } from "./src/modules/ai/chat-context-router.js";
const h1814 = [
  { role: "user" as const, content: "برای فردا ساعت ۹ شب تا ۱۰ یک تسک با موضوع خواب بزار" },
  { role: "assistant" as const, content: "رویداد خواب را پیدا کردم؛ منظورت همین رویداد است؟" },
  { role: "user" as const, content: "از تقویم حذفش کن بزارش برای پس فردا" },
];
const f = buildDialogueFrame(h1814);
console.log("frame:", JSON.stringify({ ref: f.referencesPreviousContext, kind: f.turnKind, hint: f.intentHint, asked: f.assistantAskedQuestion }));
console.log("context:", JSON.stringify(buildIntentContextText(h1814, f)));
const h1763 = [
  { role: "user" as const, content: "یک بلوک تقویم برای دیپ لرنینگ بساز" },
  { role: "assistant" as const, content: "عنوان را متوجه شدم؛ چه بازه‌ای؟" },
  { role: "user" as const, content: "دیپ لرنینگ رو بزار دیگه" },
  { role: "assistant" as const, content: "ساعت شروع و پایان را بگو." },
  { role: "user" as const, content: "9 تا 10.30 شب" },
  { role: "assistant" as const, content: "برای چه روزی؟" },
  { role: "user" as const, content: "برای فردا بزارش" },
  { role: "assistant" as const, content: "فردا شنبه ۱۹ دسامبر است؛ در تقویمت بگذارم؟" },
  { role: "user" as const, content: "اولا فردا شنبه هست دوما بزارش توي برنامم" },
];
const f2 = buildDialogueFrame(h1763);
console.log("frame2:", JSON.stringify({ ref: f2.referencesPreviousContext, kind: f2.turnKind, hint: f2.intentHint, asked: f2.assistantAskedQuestion }));
console.log("context2:", JSON.stringify(buildIntentContextText(h1763, f2)));
