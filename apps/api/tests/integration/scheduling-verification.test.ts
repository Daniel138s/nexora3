import { describe, expect, it } from "vitest";
import { z } from "zod";
import { getTool } from "../../src/modules/ai/ai.tools.js";
import { localDate } from "../../src/common/utils/time.js";
import { prisma } from "../../src/infrastructure/prisma.js";
import { proposeMyWorkSchedule, previewMyWorkSchedule } from "../../src/modules/my-work/scheduling.service.js";
import { applyScheduleChangeSetProposal, processScheduleReplanBatch, rejectScheduleChangeSet } from "../../src/modules/schedule/schedule-replan.service.js";
import { proposeSchedule } from "../../src/modules/schedule/schedule.service.js";
import { signUp, useCleanDatabase } from "../helpers.js";

useCleanDatabase();

const fixedNow = new Date("2026-12-19T08:30:00.000Z"); // 12:00 Asia/Tehran
const fullAvailability = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: "08:00", end: "18:00" }));
const personalDay = (value: Date) => {
  const date = localDate(value, "Asia/Tehran");
  return `${date.year}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`;
};

async function setupPlannerUser(input: { timezone?: string; capacity?: number; availability?: typeof fullAvailability } = {}) {
  const account = await signUp({ timezone: input.timezone ?? "Asia/Tehran" });
  const workspace = await prisma.workspace.findFirstOrThrow({ where: { ownerId: account.user.id, type: "personal" } });
  await prisma.userPreference.update({
    where: { userId: account.user.id },
    data: {
      availability: input.availability ?? fullAvailability,
      maxDailyWorkMinutes: input.capacity ?? 360,
      bufferMinutes: 0,
      automationLevel: "suggest",
    },
  });
  return { ...account, workspace };
}

async function createTask(userId: string, workspaceId: string, title: string, estimatedMinutes: number, dueAt: Date) {
  return prisma.task.create({
    data: { userId, workspaceId, title, estimatedMinutes, dueAt, deadlineType: "hard", priority: "high", status: "todo" },
  });
}

describe("backend scheduling verification: database-backed adapters and approval", () => {
  it("preserves seven local calendar dates and reports exact demand at full and reduced capacity", async () => {
    const { user, workspace } = await setupPlannerUser({ capacity: 60, availability: fullAvailability.map((item) => ({ ...item, end: "09:00" })) });
    const dueAt = new Date("2026-12-26T20:29:59.999Z"); // 23:59:59.999 Asia/Tehran
    const tasks = await Promise.all(Array.from({ length: 7 }, (_, index) =>
      createTask(user.id, workspace.id, `Local-date workload item ${index + 1}`, 60, dueAt),
    ));
    const taskIds = tasks.map((task) => task.id);

    const full = await proposeMyWorkSchedule(user.id, { horizonDays: 7, taskIds }, fixedNow);
    const fullPlan = full.proposal.scenarios.find((scenario) => scenario.id === "balanced")?.proposal;
    expect(full.status).toBe("draft");
    expect(fullPlan).toBeDefined();
    expect(fullPlan!.blocks).toHaveLength(7);
    expect(fullPlan!.summary.scheduledMinutes).toBe(420);
    expect(fullPlan!.unscheduled).toHaveLength(0);
    expect(new Set(fullPlan!.blocks.map((block) => personalDay(block.startsAt)))).toEqual(
      new Set(["2026-12-20", "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26"]),
    );
    const storedFull = await prisma.schedulePlanProposal.findUniqueOrThrow({ where: { id: full.id } });
    expect(storedFull.status).toBe("draft");
    expect(await prisma.scheduleBlock.count({ where: { userId: user.id, taskId: { in: taskIds } } })).toBe(0);

    await prisma.userPreference.update({
      where: { userId: user.id },
      data: { availability: fullAvailability.filter((item) => item.weekday <= 3).map((item) => ({ ...item, end: "09:00" })) },
    });
    const constrained = await proposeMyWorkSchedule(user.id, { horizonDays: 7, taskIds }, fixedNow);
    const constrainedPlan = constrained.proposal.scenarios.find((scenario) => scenario.id === "balanced")?.proposal;
    expect(constrainedPlan).toBeDefined();
    expect(constrainedPlan!.blocks).toHaveLength(4);
    expect(constrainedPlan!.summary.scheduledMinutes).toBe(240);
    expect(constrainedPlan!.unscheduled).toHaveLength(3);
    expect(constrainedPlan!.unscheduled.reduce((sum, item) => sum + (tasks.find((task) => task.id === item.taskId)?.estimatedMinutes ?? 0), 0)).toBe(180);
    expect(constrainedPlan!.blocks.every((block) => personalDay(block.startsAt) >= "2026-12-20" && personalDay(block.startsAt) <= "2026-12-26")).toBe(true);
  });

  it("keeps schedule-service, My Work preview and AI proposal task demand in parity while preserving a locked commitment", async () => {
    const { user, workspace } = await setupPlannerUser({ capacity: 360 });
    const dueAt = new Date("2026-12-26T20:29:59.999Z");
    const prerequisite = await createTask(user.id, workspace.id, "Adapter parity prerequisite", 30, dueAt);
    const task = await createTask(user.id, workspace.id, "Adapter parity dependent task", 60, dueAt);
    await prisma.taskDependency.create({ data: { workspaceId: workspace.id, taskId: task.id, dependsOnId: prerequisite.id } });
    const expectedTaskIds = [prerequisite.id, task.id].sort();
    const fixedBlock = await prisma.scheduleBlock.create({
      data: {
        userId: user.id,
        workspaceId: workspace.id,
        taskId: null,
        title: "Protected personal commitment",
        startsAt: new Date("2026-12-21T04:30:00.000Z"),
        endsAt: new Date("2026-12-21T05:30:00.000Z"),
        lockedByUser: true,
        createdByAI: false,
      },
    });

    const servicePlan = await proposeSchedule(user.id, { horizonDays: 7, taskIds: expectedTaskIds, includeScheduled: false }, fixedNow, workspace.id);
    const myWorkPreview = await previewMyWorkSchedule(user.id, { horizonDays: 7, taskIds: expectedTaskIds }, fixedNow);
    const previewPlan = myWorkPreview.proposal.scenarios.find((scenario) => scenario.id === myWorkPreview.proposal.recommendedScenarioId)?.proposal;
    const proposalTool = getTool("propose_schedule");
    if (!proposalTool) throw new Error("propose_schedule tool is not registered");
    const aiProposal = await proposalTool.execute(user.id, { horizonDays: 7, taskIds: expectedTaskIds }, workspace.id);
    const aiProposalId = typeof aiProposal === "object" && aiProposal !== null && "proposalId" in aiProposal
      ? aiProposal.proposalId
      : undefined;

    expect(servicePlan.taskDecisions.map((item) => item.taskId).sort()).toEqual(expectedTaskIds);
    expect(previewPlan?.taskDecisions.map((item) => item.taskId).sort()).toEqual(expectedTaskIds);
    expect(previewPlan?.taskDecisions.map((item) => ({ taskId: item.taskId, minutes: item.planningEstimateMinutes })).sort((left, right) => left.taskId.localeCompare(right.taskId)))
      .toEqual(servicePlan.taskDecisions.map((item) => ({ taskId: item.taskId, minutes: item.planningEstimateMinutes })).sort((left, right) => left.taskId.localeCompare(right.taskId)));
    const prerequisiteBlock = previewPlan?.blocks.find((block) => block.taskId === prerequisite.id);
    const dependentBlock = previewPlan?.blocks.find((block) => block.taskId === task.id);
    expect(prerequisiteBlock).toBeDefined();
    expect(dependentBlock).toBeDefined();
    expect(dependentBlock!.startsAt.getTime()).toBeGreaterThanOrEqual(prerequisiteBlock!.endsAt.getTime());
    expect(previewPlan?.unscheduled.map((item) => [item.taskId, item.reason])).toEqual(servicePlan.unscheduled.map((item) => [item.taskId, item.reason]));
    expect(servicePlan.blocks.every((block) => block.endsAt <= fixedBlock.startsAt || block.startsAt >= fixedBlock.endsAt)).toBe(true);
    expect(previewPlan?.blocks.every((block) => block.endsAt <= fixedBlock.startsAt || block.startsAt >= fixedBlock.endsAt)).toBe(true);
    expect(myWorkPreview.writesPerformed).toBe(false);
    expect(myWorkPreview.proposalPersisted).toBe(false);
    expect(aiProposalId).toEqual(expect.any(String));
    expect(await prisma.schedulePlanProposal.count({ where: { userId: user.id, status: "draft" } })).toBe(1);
    expect(await prisma.scheduleBlock.count({ where: { userId: user.id } })).toBe(1);
  });

  it("accounts a protected 60-minute commitment once against a 120-minute task during real trigger replanning", async () => {
    const { user, workspace } = await setupPlannerUser({ capacity: 360 });
    await prisma.userPreference.update({ where: { userId: user.id }, data: { automationLevel: "suggest" } });
    const task = await createTask(user.id, workspace.id, "Two-hour task with protected work", 120, new Date(Date.now() + 8 * 86_400_000));
    const locked = await prisma.scheduleBlock.create({
      data: {
        userId: user.id,
        workspaceId: workspace.id,
        taskId: task.id,
        title: task.title,
        startsAt: new Date(Date.now() + 4 * 60 * 60_000),
        endsAt: new Date(Date.now() + 5 * 60 * 60_000),
        lockedByUser: true,
        createdByAI: false,
      },
    });
    await prisma.scheduleTrigger.create({
      data: { userId: user.id, workspaceId: workspace.id, type: "task_updated", payload: { taskId: task.id } },
    });

    const batchTime = new Date(Date.now() + 60_000);
    const batch = await processScheduleReplanBatch(10, batchTime);
    expect(batch).toMatchObject({ processed: 1, proposed: 1 });
    const changeset = await prisma.scheduleChangeSet.findFirstOrThrow({ where: { userId: user.id, status: "proposed" } });
    const changeSet = z.object({ added: z.array(z.object({ taskId: z.string(), startsAt: z.string(), endsAt: z.string() })) }).parse(changeset.changeSet);
    const added = changeSet.added.filter((item) => item.taskId === task.id);
    expect(added.reduce((minutes, item) => minutes + (Date.parse(item.endsAt) - Date.parse(item.startsAt)) / 60_000, 0)).toBe(60);
    expect(added.every((item) => Date.parse(item.startsAt) >= locked.endsAt.getTime())).toBe(true);
    expect(await prisma.scheduleBlock.findUniqueOrThrow({ where: { id: locked.id } })).toMatchObject({ lockedByUser: true, createdByAI: false, status: "planned" });

    const applied = await applyScheduleChangeSetProposal(user.id, changeset.id, batchTime);
    expect(applied.status).toBe("applied");
    const persisted = await prisma.scheduleBlock.findMany({ where: { userId: user.id, taskId: task.id, status: "planned" }, orderBy: { startsAt: "asc" } });
    expect(persisted).toHaveLength(2);
    expect(persisted.reduce((minutes, block) => minutes + (block.endsAt.getTime() - block.startsAt.getTime()) / 60_000, 0)).toBe(120);
    expect(persisted.find((block) => block.id === locked.id)?.id).toBe(locked.id);
    const repeated = await processScheduleReplanBatch(10, new Date(batchTime.getTime() + 60_000));
    expect(repeated.processed).toBe(0);
    expect(await prisma.scheduleBlock.count({ where: { userId: user.id, taskId: task.id, status: "planned" } })).toBe(2);
  });

  it("applies a pending proposal at most once under duplicate and concurrent approvals", async () => {
    const { user, workspace } = await setupPlannerUser({ capacity: 360 });
    const task = await createTask(user.id, workspace.id, "Concurrent approval task", 30, new Date(Date.now() + 7 * 86_400_000));
    await prisma.scheduleTrigger.create({ data: { userId: user.id, workspaceId: workspace.id, type: "task_created", payload: { taskId: task.id } } });
    const batchTime = new Date(Date.now() + 60_000);
    expect(await processScheduleReplanBatch(10, batchTime)).toMatchObject({ processed: 1, proposed: 1 });
    const pending = await prisma.scheduleChangeSet.findFirstOrThrow({ where: { userId: user.id, status: "proposed" } });
    expect(await prisma.scheduleBlock.count({ where: { userId: user.id, taskId: task.id, status: "planned" } })).toBe(0);

    const outcomes = await Promise.allSettled([
      applyScheduleChangeSetProposal(user.id, pending.id, batchTime),
      applyScheduleChangeSetProposal(user.id, pending.id, batchTime),
    ]);
    expect(outcomes.filter((item) => item.status === "fulfilled")).toHaveLength(1);
    expect(outcomes.filter((item) => item.status === "rejected")).toHaveLength(1);
    expect(await prisma.scheduleChangeSet.findUniqueOrThrow({ where: { id: pending.id } })).toMatchObject({ status: "applied" });
    expect(await prisma.scheduleBlock.count({ where: { userId: user.id, taskId: task.id, status: "planned" } })).toBeGreaterThan(0);
    expect(await applyScheduleChangeSetProposal(user.id, pending.id, batchTime).catch((error: unknown) => error)).toMatchObject({ code: "SCHEDULE_REPLAN_NOT_PROPOSED" });
  });

  it("invalidates a preview when a new calendar commitment conflicts before approval", async () => {
    const { user, workspace } = await setupPlannerUser({ capacity: 360 });
    const task = await createTask(user.id, workspace.id, "Stale due to new commitment", 30, new Date(Date.now() + 7 * 86_400_000));
    await prisma.scheduleTrigger.create({ data: { userId: user.id, workspaceId: workspace.id, type: "task_created", payload: { taskId: task.id } } });
    const batchTime = new Date(Date.now() + 60_000);
    await processScheduleReplanBatch(10, batchTime);
    const pending = await prisma.scheduleChangeSet.findFirstOrThrow({ where: { userId: user.id, status: "proposed" } });
    const proposal = z.object({ added: z.array(z.object({ taskId: z.string(), startsAt: z.string(), endsAt: z.string() })) }).parse(pending.changeSet);
    const block = proposal.added.find((item) => item.taskId === task.id);
    expect(block).toBeDefined();
    await prisma.scheduleBlock.create({
      data: {
        userId: user.id,
        workspaceId: workspace.id,
        title: "New user calendar commitment",
        startsAt: new Date(block!.startsAt),
        endsAt: new Date(block!.endsAt),
        lockedByUser: true,
        createdByAI: false,
      },
    });
    await expect(applyScheduleChangeSetProposal(user.id, pending.id, batchTime)).rejects.toMatchObject({ code: "SCHEDULE_CONFLICT" });
    expect(await prisma.scheduleBlock.count({ where: { userId: user.id, taskId: task.id, status: "planned" } })).toBe(0);
    expect(await prisma.scheduleChangeSet.findUniqueOrThrow({ where: { id: pending.id } })).toMatchObject({ status: "proposed" });
  });

  it("rejects expired, cancelled, wrong-owner and stale proposals without writing a block", async () => {
    const { user, workspace } = await setupPlannerUser({ capacity: 360 });
    const second = await signUp({ timezone: "Asia/Tehran" });
    const task = await createTask(user.id, workspace.id, "Reject stale proposal", 30, new Date(Date.now() + 7 * 86_400_000));
    await prisma.scheduleTrigger.create({ data: { userId: user.id, workspaceId: workspace.id, type: "task_created", payload: { taskId: task.id } } });
    const batchTime = new Date(Date.now() + 60_000);
    await processScheduleReplanBatch(10, batchTime);
    const pending = await prisma.scheduleChangeSet.findFirstOrThrow({ where: { userId: user.id, status: "proposed" } });
    await expect(applyScheduleChangeSetProposal(second.user.id, pending.id, batchTime)).rejects.toMatchObject({ statusCode: 404 });
    await expect(applyScheduleChangeSetProposal(user.id, pending.id, new Date(batchTime.getTime() + 8 * 86_400_000))).rejects.toMatchObject({ code: "SCHEDULE_REPLAN_EXPIRED" });
    expect(await prisma.scheduleBlock.count({ where: { userId: user.id, taskId: task.id, status: "planned" } })).toBe(0);

    const refreshed = await prisma.scheduleChangeSet.findUniqueOrThrow({ where: { id: pending.id } });
    await prisma.scheduleChangeSet.update({ where: { id: pending.id }, data: { expiresAt: new Date(batchTime.getTime() + 30 * 60_000) } });
    await rejectScheduleChangeSet(user.id, pending.id);
    await expect(applyScheduleChangeSetProposal(user.id, pending.id, batchTime)).rejects.toMatchObject({ code: "SCHEDULE_REPLAN_NOT_PROPOSED" });
    expect(refreshed.status).toBe("proposed");

    const taskId = task.id;
    await prisma.scheduleChangeSet.update({ where: { id: pending.id }, data: { status: "proposed", expiresAt: new Date(batchTime.getTime() + 30 * 60_000) } });
    await prisma.task.update({ where: { id: taskId }, data: { estimatedMinutes: 45, version: { increment: 1 } } });
    await expect(applyScheduleChangeSetProposal(user.id, pending.id, batchTime)).rejects.toMatchObject({ code: "SCHEDULE_REPLAN_STALE" });
    expect(await prisma.scheduleBlock.count({ where: { userId: user.id, taskId: task.id, status: "planned" } })).toBe(0);
  });

});
