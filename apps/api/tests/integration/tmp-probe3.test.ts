import { describe, it } from "vitest";
import { prisma } from "../../src/infrastructure/prisma.js";
import { executeAiTool } from "../../src/modules/ai/tool-executor.js";
import { signUp, useCleanDatabase } from "../helpers.js";

useCleanDatabase();
describe("probe3", () => {
  it("calendar lists a standalone block", async () => {
    const { user } = await signUp();
    const workspace = await prisma.workspace.findFirstOrThrow({ where: { ownerId: user.id, type: "personal" } });
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
    await prisma.scheduleBlock.create({ data: { workspaceId: workspace.id, userId: user.id, title: "خواب", startsAt: tomorrow, endsAt: new Date(tomorrow.getTime() + 3600_000) } });
    const res = await executeAiTool({
      toolName: "get_my_work_calendar",
      input: { from: new Date(Date.now() - 7 * 86400_000).toISOString(), to: new Date(Date.now() + 24 * 86400_000).toISOString(), limit: 60 },
      context: { source: "chat", userId: user.id, workspaceId: workspace.id },
    });
    console.log("CAL", JSON.stringify(res).slice(0, 800));
  });
});
