// Run provider-independent token-optimization units without the suite's Prisma generation hook.
import { defineConfig } from "vitest/config";

export default defineConfig({
  root: process.cwd(),
  test: {
    environment: "node",
    include: ["tests/unit/ai-prompts.test.ts", "tests/unit/chat-context-budget.test.ts", "tests/unit/chat-context-router.test.ts", "tests/unit/chat-action-planner.test.ts", "tests/unit/chat-calendar-schedule.test.ts", "tests/unit/chat-tool-history.test.ts"],
    maxWorkers: 1,
    fileParallelism: false,
  },
});
