import { logger } from "../../infrastructure/logger.js";
import { prisma } from "../../infrastructure/prisma.js";
import { expireScheduleReplanProposals, processScheduleReplanBatch } from "./schedule-replan.service.js";
import { sweepMissed } from "./schedule.service.js";

export function startScheduleReplanWorker(pollMs = 5_000, sweepMs = 180_000) {
  let stopped = false;
  let processing = false;
  let sweeping = false;

  const processTick = async () => {
    if (stopped || processing) return;
    processing = true;
    try {
      const result = await processScheduleReplanBatch(10);
      if (result.processed > 0 || result.proposed > 0 || result.applied > 0) {
        logger.info(result, "Schedule replan trigger batch completed");
      }
    } catch (error) {
      logger.error({ err: error }, "Schedule replan worker tick failed");
    } finally {
      processing = false;
    }
  };

  const sweepTick = async () => {
    if (stopped || sweeping) return;
    sweeping = true;
    try {
      const now = new Date();
      const expiredProposals = await expireScheduleReplanProposals(now);
      if (expiredProposals > 0) logger.info({ expiredProposals }, "Expired schedule replan proposals");
      const dueUsers = await prisma.scheduleBlock.findMany({
        where: { status: "planned", endsAt: { lt: now } },
        distinct: ["userId"],
        orderBy: [{ endsAt: "asc" }, { userId: "asc" }],
        take: 200,
        select: { userId: true },
      });
      let missed = 0;
      for (const { userId } of dueUsers) {
        const workspace = await prisma.workspace.findFirst({ where: { ownerId: userId, type: "personal" }, select: { id: true } })
          ?? await prisma.workspaceMember.findFirst({ where: { userId }, orderBy: { joinedAt: "asc" }, select: { workspaceId: true } });
        if (!workspace) continue;
        const result = await sweepMissed(userId, "id" in workspace ? workspace.id : workspace.workspaceId, now);
        missed += result.missedCount;
      }
      if (missed > 0) logger.info({ users: dueUsers.length, missed }, "Expired schedule blocks marked missed and replan triggers queued");
    } catch (error) {
      logger.error({ err: error }, "Schedule missed-block sweep failed");
    } finally {
      sweeping = false;
    }
  };

  void processTick();
  void sweepTick();
  const processTimer = setInterval(() => void processTick(), pollMs);
  const sweepTimer = setInterval(() => void sweepTick(), sweepMs);
  processTimer.unref();
  sweepTimer.unref();

  return async () => {
    stopped = true;
    clearInterval(processTimer);
    clearInterval(sweepTimer);
    while (processing || sweeping) await new Promise((resolve) => setTimeout(resolve, 25));
  };
}
