import { analyzeUserUtterance } from "./src/modules/ai/user-utterance.js";
for (const t of ["تسک من را تکمیل کن: Review release checklist", "تسک من را تکمیل کن", "این تسک را کامل کن Review release checklist", "mark Review release checklist as done"]) {
  const u = analyzeUserUtterance(t);
  console.log(JSON.stringify(t), "| mode:", u.mode, "| actionable:", JSON.stringify(u.actionableText), "| forbidden:", JSON.stringify(u.forbiddenEffects), "| asks:", u.asksPersonalData);
}
