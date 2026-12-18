import request from "supertest";
import { describe, expect, it } from "vitest";
import { prisma } from "../../src/infrastructure/prisma.js";
import { getTool } from "../../src/modules/ai/ai.tools.js";
import { buildPersonalSituation } from "../../src/modules/ai/situation-awareness.js";
import { getPendingActionPreview, resolvePendingActionExpiry } from "../../src/modules/ai/action-preview.service.js";
import { expireStaleSchedulePlanProposals } from "../../src/modules/my-work/scheduling.service.js";
import { processWorkspaceEventBatch } from "../../src/modules/workflows/workflow.worker.js";
import { API, app, bearer, signUp, useCleanDatabase } from "../helpers.js";

useCleanDatabase();

const everyDay = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: "00:00", end: "23:59" }));

async function setup() {
  const me = await signUp();
  await request(app).patch(`${API}/users/me/preferences`).set(bearer(me.token)).send({
    availability: everyDay,
    maxDailyWorkMinutes: 600,
    bufferMinutes: 5,
  });
  const personal = await prisma.workspaceMember.findFirstOrThrow({
    where: { userId: me.user.id, workspace: { type: "personal", ownerId: me.user.id } },
    select: { workspaceId: true },
  });
  const teamResponse = await request(app)
    .post(`${API}/workspaces`)
    .set(bearer(me.token))
    .send({ name: `Team ${me.user.id.slice(0, 6)}` });
  expect(teamResponse.status).toBe(201);
  return { ...me, personalWorkspaceId: personal.workspaceId, teamWorkspaceId: teamResponse.body.data.id as string };
}

async function createTask(token: string, title: string, workspaceId: string, assigneeId?: string) {
  const response = await request(app)
    .post(`${API}/tasks`)
    .set(bearer(token))
    .set("x-workspace-id", workspaceId)
    .send({ title, estimatedMinutes: 45, ...(assigneeId ? { assigneeId } : {}) });
  expect(response.status).toBe(201);
  return response.body.data as { id: string; title: string; workspaceId: string };
}

async function processTaskCreatedEvent(taskId: string) {
  const event = await prisma.workspaceEvent.findFirstOrThrow({
    where: { eventType: "task.created", entityId: taskId },
    select: { id: true },
  });
  await prisma.workspaceEvent.updateMany({
    where: { id: { not: event.id } },
    data: { status: "processed", processedAt: new Date(), lockedAt: null },
  });
  await processWorkspaceEventBatch();
  return event.id;
}

describe("opt-in automatic scheduling for new tasks", () => {
  it("schedules a new personal task only after the user enables the preference", async () => {
    const user = await setup();
    const defaultPreferences = await request(app).get(`${API}/users/me/preferences`).set(bearer(user.token));
    expect(defaultPreferences.body.data.autoScheduleNewTasks).toBe(false);

    await request(app).patch(`${API}/users/me/preferences`).set(bearer(user.token)).send({ autoScheduleNewTasks: true });
    const task = await createTask(user.token, "Automatically scheduled study", user.personalWorkspaceId);
    const eventId = await processTaskCreatedEvent(task.id);

    const blocks = await prisma.scheduleBlock.findMany({ where: { userId: user.user.id, taskId: task.id, status: "planned" } });
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.startsAt.getTime()).toBeGreaterThanOrEqual(Date.now() - 60_000);
    expect(await prisma.workspaceNotification.count({ where: { recipientId: user.user.id, type: "auto_schedule", dedupeKey: `auto-schedule:${eventId}` } })).toBe(1);
    expect(await prisma.behaviorEvent.count({ where: { userId: user.user.id, eventType: "proposal_auto_applied" } })).toBe(1);
    expect(await prisma.behaviorEvent.count({ where: { userId: user.user.id, eventType: "proposal_accepted" } })).toBe(0);

    // Simulate a worker replay after the schedule commit. Idempotency must keep
    // both the calendar block and the notification unique.
    await prisma.workspaceEvent.update({ where: { id: eventId }, data: { status: "pending", availableAt: new Date(0), lockedAt: null } });
    await processWorkspaceEventBatch();
    expect(await prisma.scheduleBlock.count({ where: { userId: user.user.id, taskId: task.id, status: "planned" } })).toBe(1);
    expect(await prisma.workspaceNotification.count({ where: { recipientId: user.user.id, type: "auto_schedule", dedupeKey: `auto-schedule:${eventId}` } })).toBe(1);
  });

  it("leaves new tasks untouched when automatic scheduling is disabled", async () => {
    const user = await setup();
    const task = await createTask(user.token, "Manual planner task", user.personalWorkspaceId);
    await processTaskCreatedEvent(task.id);
    expect(await prisma.scheduleBlock.count({ where: { userId: user.user.id, taskId: task.id } })).toBe(0);
    expect(await prisma.workspaceNotification.count({ where: { recipientId: user.user.id, type: "auto_schedule" } })).toBe(0);
  });

  it("uses the assigned team member's preference rather than the task creator's preference", async () => {
    const owner = await setup();
    const member = await signUp();
    await prisma.user.update({ where: { id: member.user.id }, data: { emailVerifiedAt: new Date() } });
    await request(app).patch(`${API}/users/me/preferences`).set(bearer(owner.token)).send({ autoScheduleNewTasks: true });
    await request(app).patch(`${API}/users/me/preferences`).set(bearer(member.token)).send({ availability: everyDay, maxDailyWorkMinutes: 600 });

    const invitation = await request(app)
      .post(`${API}/workspaces/${owner.teamWorkspaceId}/invitations`)
      .set(bearer(owner.token))
      .send({ email: member.user.email, role: "member" });
    expect(invitation.status).toBe(201);
    await request(app).post(`${API}/workspaces/invitations/accept`).set(bearer(member.token)).send({ token: invitation.body.data.token }).expect(200);

    const first = await createTask(owner.token, "Assigned while member auto scheduling is off", owner.teamWorkspaceId, member.user.id);
    await processTaskCreatedEvent(first.id);
    expect(await prisma.scheduleBlock.count({ where: { userId: member.user.id, taskId: first.id } })).toBe(0);
    expect(await prisma.scheduleBlock.count({ where: { userId: owner.user.id, taskId: first.id } })).toBe(0);

    await request(app).patch(`${API}/users/me/preferences`).set(bearer(member.token)).send({ autoScheduleNewTasks: true });
    const second = await createTask(owner.token, "Assigned after member opts in", owner.teamWorkspaceId, member.user.id);
    await processTaskCreatedEvent(second.id);
    expect(await prisma.scheduleBlock.count({ where: { userId: member.user.id, taskId: second.id, status: "planned" } })).toBe(1);
    expect(await prisma.scheduleBlock.count({ where: { userId: owner.user.id, taskId: second.id } })).toBe(0);
    expect(await prisma.workspaceNotification.count({ where: { recipientId: member.user.id, type: "auto_schedule" } })).toBe(1);
  });

  it("notifies the user and leaves the task unscheduled when no availability exists", async () => {
    const user = await setup();
    await request(app).patch(`${API}/users/me/preferences`).set(bearer(user.token)).send({ autoScheduleNewTasks: true, availability: [] });
    const task = await createTask(user.token, "Task without a free slot", user.personalWorkspaceId);
    await processTaskCreatedEvent(task.id);

    expect(await prisma.scheduleBlock.count({ where: { userId: user.user.id, taskId: task.id } })).toBe(0);
    const notification = await prisma.workspaceNotification.findFirstOrThrow({ where: { recipientId: user.user.id, type: "auto_schedule" } });
    expect(notification.title).toContain("زمان خالی");
    expect(notification.body).toContain("ثبت نشد");
  });
});

describe("unified My Work scheduling", () => {
  it("plans personal and assigned team tasks together and commits blocks to each task's source workspace", async () => {
    const user = await setup();
    const personalTask = await createTask(user.token, "Personal planning", user.personalWorkspaceId);
    const teamTask = await createTask(user.token, "Team delivery", user.teamWorkspaceId, user.user.id);

    const proposalResponse = await request(app)
      .post(`${API}/my-work/plans/propose`)
      .set(bearer(user.token))
      .send({ horizonDays: 7 });

    expect(proposalResponse.status).toBe(200);
    const plan = proposalResponse.body.data;
    expect(plan.proposal.taskSummary).toMatchObject({ personal: 1, team: 1, total: 2 });
    const balanced = plan.proposal.scenarios.find((scenario: { id: string }) => scenario.id === "balanced");
    expect(balanced.proposal.blocks.map((block: { taskId: string }) => block.taskId)).toEqual(expect.arrayContaining([personalTask.id, teamTask.id]));

    const commit = await request(app)
      .post(`${API}/my-work/plans/${plan.id}/commit`)
      .set(bearer(user.token))
      .send({ scenarioId: "balanced" });

    expect(commit.status).toBe(201);
    const created = await prisma.scheduleBlock.findMany({ where: { userId: user.user.id } });
    expect(created.some((block) => block.taskId === personalTask.id && block.workspaceId === user.personalWorkspaceId)).toBe(true);
    expect(created.some((block) => block.taskId === teamTask.id && block.workspaceId === user.teamWorkspaceId)).toBe(true);

    const duplicateCommit = await request(app)
      .post(`${API}/my-work/plans/${plan.id}/commit`)
      .set(bearer(user.token))
      .send({ scenarioId: "balanced" });
    expect(duplicateCommit.status).toBe(201);
    expect(duplicateCommit.body.data.blocks).toHaveLength(commit.body.data.blocks.length);
    expect(await prisma.scheduleBlock.count({ where: { userId: user.user.id } })).toBe(created.length);
  });

  it("exposes task-level estimate evidence from the user's tracked completion history", async () => {
    const user = await setup();
    const completedTasks = await Promise.all(
      [0, 1, 2].map((index) => createTask(user.token, `Completed calibration task ${index + 1}`, user.personalWorkspaceId)),
    );

    for (const [index, task] of completedTasks.entries()) {
      const completedAt = new Date(Date.now() - (2 * 60 * 60_000) + index * 1_000);
      const startedAt = new Date(completedAt.getTime() - 60 * 60_000);
      await prisma.task.update({
        where: { id: task.id },
        data: { status: "done", completedAt },
      });
      await prisma.focusSession.create({
        data: {
          userId: user.user.id,
          workspaceId: user.personalWorkspaceId,
          taskId: task.id,
          title: task.title,
          mode: "focus",
          status: "completed",
          plannedMinutes: 45,
          elapsedSeconds: 60 * 60,
          startedAt,
          endedAt: completedAt,
          qualityRating: 4,
          distractionCount: 0,
        },
      });
    }

    const openTask = await createTask(user.token, "New task to calibrate", user.personalWorkspaceId);
    const response = await request(app)
      .post(`${API}/my-work/plans/propose`)
      .set(bearer(user.token))
      .send({ horizonDays: 7 });

    expect(response.status, JSON.stringify(response.body)).toBe(200);
    const balanced = response.body.data.proposal.scenarios.find((scenario: { id: string }) => scenario.id === "balanced");
    const decision = balanced.proposal.taskDecisions.find((item: { taskId: string }) => item.taskId === openTask.id);
    expect(decision.estimateEvidence).toMatchObject({
      source: "personal_calibration",
      confidence: "low",
      sampleTasks: 3,
    });
    expect(decision.estimateAdjustmentFactor).toBeGreaterThan(1);
  });

  it("builds AI situational awareness from personal and assigned team work", async () => {
    const user = await setup();
    const personalTask = await createTask(user.token, "Overdue personal task", user.personalWorkspaceId);
    const teamTask = await createTask(user.token, "Overdue assigned task", user.teamWorkspaceId, user.user.id);
    const overdueAt = new Date(Date.now() - 60 * 60_000);
    await prisma.task.updateMany({
      where: { id: { in: [personalTask.id, teamTask.id] } },
      data: { dueAt: overdueAt },
    });

    const situation = await buildPersonalSituation(user.user.id, "Asia/Tehran", 360);
    expect(situation.metrics.overdueTasks).toBe(2);
  });

  it("routes AI schedule proposals and commits through the unified My Work engine", async () => {
    const user = await setup();
    const personalTask = await createTask(user.token, "Personal focus work", user.personalWorkspaceId);
    const teamTask = await createTask(user.token, "Assigned team delivery", user.teamWorkspaceId, user.user.id);

    const listTool = getTool("list_my_work_tasks");
    expect(listTool).toBeDefined();
    const listed = await listTool!.execute(user.user.id, { status: "open", limit: 20 });
    expect(listed).toMatchObject({ total: 2 });
    expect((listed as { items: Array<{ id: string; source: string }> }).items).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: personalTask.id, source: "personal" }),
      expect.objectContaining({ id: teamTask.id, source: "team" }),
    ]));

    const proposeTool = getTool("propose_schedule");
    expect(proposeTool).toBeDefined();
    const proposal = await proposeTool!.execute(user.user.id, { horizonDays: 7 }) as {
      proposalId: string;
      taskSummary: { personal: number; team: number; total: number };
      recommendedScenarioId: "balanced" | "lighter_load" | "longer_focus";
      blocks: Array<{ taskId: string }>;
    };
    expect(proposal.taskSummary).toMatchObject({ personal: 1, team: 1, total: 2 });
    expect(proposal.blocks.map((block) => block.taskId)).toEqual(expect.arrayContaining([personalTask.id, teamTask.id]));

    const commitTool = getTool("commit_schedule");
    expect(commitTool).toBeDefined();
    const committed = await commitTool!.execute(user.user.id, {
      proposalId: proposal.proposalId,
      scenarioId: proposal.recommendedScenarioId,
    }, user.teamWorkspaceId) as { count: number; blocks: Array<{ taskId: string; workspaceId: string }> };
    expect(committed.count).toBeGreaterThan(0);
    expect(committed.blocks).toEqual(expect.arrayContaining([
      expect.objectContaining({ taskId: personalTask.id, workspaceId: user.personalWorkspaceId }),
      expect.objectContaining({ taskId: teamTask.id, workspaceId: user.teamWorkspaceId }),
    ]));

    const calendarTool = getTool("get_my_work_calendar");
    expect(calendarTool).toBeDefined();
    const calendar = await calendarTool!.execute(user.user.id, {
      from: new Date(Date.now() - 60 * 60_000),
      to: new Date(Date.now() + 14 * 24 * 60 * 60_000),
      limit: 60,
    }) as { items: Array<{ kind: string; task?: { id: string } | null; workspace?: { id: string } }> };
    expect(calendar.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "schedule_block", task: expect.objectContaining({ id: personalTask.id }), workspace: expect.objectContaining({ id: user.personalWorkspaceId }) }),
      expect.objectContaining({ kind: "schedule_block", task: expect.objectContaining({ id: teamTask.id }), workspace: expect.objectContaining({ id: user.teamWorkspaceId }) }),
    ]));
  });


  it("proposes a cross-workspace recovery plan for missed and overdue work without writing automatically", async () => {
    const user = await setup();
    const missedPersonal = await createTask(user.token, "Missed personal deliverable", user.personalWorkspaceId);
    const missedTeam = await createTask(user.token, "Missed team deliverable", user.teamWorkspaceId, user.user.id);
    const overdueTask = await createTask(user.token, "Overdue unscheduled task", user.personalWorkspaceId);
    const stalePlannedTask = await createTask(user.token, "Elapsed block not yet swept", user.personalWorkspaceId);
    const oldStart = new Date(Date.now() - 3 * 60 * 60_000);
    const oldEnd = new Date(oldStart.getTime() + 45 * 60_000);
    await prisma.task.update({ where: { id: overdueTask.id }, data: { dueAt: new Date(Date.now() - 60 * 60_000) } });
    const missedBlocks = await Promise.all([
      prisma.scheduleBlock.create({ data: { workspaceId: user.personalWorkspaceId, userId: user.user.id, taskId: missedPersonal.id, title: "Missed personal slot", startsAt: oldStart, endsAt: oldEnd, status: "missed" } }),
      prisma.scheduleBlock.create({ data: { workspaceId: user.teamWorkspaceId, userId: user.user.id, taskId: missedTeam.id, title: "Missed team slot", startsAt: new Date(oldStart.getTime() - 60 * 60_000), endsAt: new Date(oldEnd.getTime() - 60 * 60_000), status: "missed" } }),
      prisma.scheduleBlock.create({ data: { workspaceId: user.personalWorkspaceId, userId: user.user.id, taskId: stalePlannedTask.id, title: "Elapsed but unswept slot", startsAt: new Date(oldStart.getTime() - 2 * 60 * 60_000), endsAt: new Date(oldEnd.getTime() - 2 * 60 * 60_000), status: "planned" } }),
    ]);

    const response = await request(app)
      .post(`${API}/my-work/reschedule/propose`)
      .set(bearer(user.token))
      .send({ horizonDays: 7, reason: "unexpected_work" });

    expect(response.status).toBe(200);
    const plan = response.body.data;
    expect(plan.proposal.rescheduling).toMatchObject({
      tasksReviewed: 3,
      tasksWithMissedBlocks: 2,
      missedBlocks: 2,
      overdueTasks: 1,
      noAutomaticBlockCreation: true,
      elapsedBlocksMarkedMissed: 0,
      noTaskDeletion: true,
      noAutomaticDelegation: true,
    });
    expect(plan.proposal.scenarios.every((scenario: { rescheduling?: { taskActions: Array<{ taskId: string }> } }) =>
      [missedPersonal.id, missedTeam.id, overdueTask.id].every((id) => scenario.rescheduling?.taskActions.some((action) => action.taskId === id)),
    )).toBe(true);
    expect(plan.proposal.scenarios.every((scenario: { rescheduling?: { taskActions: Array<{ taskId: string }> } }) =>
      !scenario.rescheduling?.taskActions.some((action) => action.taskId === stalePlannedTask.id),
    )).toBe(true);
    expect(await prisma.scheduleBlock.count({ where: { userId: user.user.id } })).toBe(3);
    expect(await prisma.scheduleBlock.count({ where: { userId: user.user.id, status: "missed" } })).toBe(2);
    expect(await prisma.scheduleBlock.count({ where: { id: { in: missedBlocks.map((block) => block.id) }, status: "missed" } })).toBe(2);
    expect(await prisma.scheduleBlock.count({ where: { id: { in: missedBlocks.map((block) => block.id) }, status: "planned" } })).toBe(1);

    const commit = await request(app)
      .post(`${API}/my-work/plans/${plan.id}/commit`)
      .set(bearer(user.token))
      .send({ scenarioId: plan.proposal.recommendedScenarioId });
    expect(commit.status).toBe(201);
    expect(commit.body.data.blocks.length).toBeGreaterThan(0);
    expect(await prisma.scheduleBlock.count({ where: { userId: user.user.id, status: "planned" } })).toBeGreaterThan(0);
    expect(await prisma.scheduleBlock.count({ where: { id: { in: missedBlocks.map((block) => block.id) }, status: "missed" } })).toBe(2);
    expect(await prisma.scheduleBlock.count({ where: { taskId: stalePlannedTask.id, status: "planned" } })).toBe(1);
  });

  it("exposes the adaptive rescheduler as an AI tool and preserves the approval flow", async () => {
    const user = await setup();
    const task = await createTask(user.token, "Missed AI task", user.personalWorkspaceId);
    const start = new Date(Date.now() - 2 * 60 * 60_000);
    await prisma.scheduleBlock.create({
      data: { workspaceId: user.personalWorkspaceId, userId: user.user.id, taskId: task.id, title: task.title, startsAt: start, endsAt: new Date(start.getTime() + 45 * 60_000), status: "missed" },
    });
    const tool = getTool("propose_reschedule");
    expect(tool).toBeDefined();
    const result = await tool!.execute(user.user.id, { horizonDays: 7, reason: "too_busy" }) as { proposalId: string; recoverySummary: { tasksReviewed: number; noAutomaticBlockCreation: boolean }; recommendedScenarioId: string };
    expect(result.proposalId).toBeTruthy();
    expect(result.recoverySummary).toMatchObject({ tasksReviewed: 1, noAutomaticBlockCreation: true });
    const preview = await getPendingActionPreview(user.user.id, "commit_schedule", { proposalId: result.proposalId, scenarioId: result.recommendedScenarioId });
    expect(preview).toMatchObject({ kind: "my_work_schedule", available: true });
    expect(preview?.rescheduling).toBeTruthy();
  });

  it("commits exact-time tasks across personal and team workspaces in one user-wide operation", async () => {
    const user = await setup();
    const personalTask = await createTask(user.token, "Personal exact-time task", user.personalWorkspaceId);
    const teamTask = await createTask(user.token, "Team exact-time task", user.teamWorkspaceId, user.user.id);
    const start = new Date(Date.now() + 2 * 24 * 60 * 60_000);
    start.setUTCHours(9, 0, 0, 0);
    const later = new Date(start.getTime() + 2 * 60 * 60_000);
    const commitTool = getTool("commit_schedule");
    const result = await commitTool!.execute(user.user.id, {
      blocks: [
        { taskId: personalTask.id, startsAt: start, endsAt: new Date(start.getTime() + 45 * 60_000) },
        { taskId: teamTask.id, startsAt: later, endsAt: new Date(later.getTime() + 45 * 60_000) },
      ],
    }, user.teamWorkspaceId) as { count: number; blocks: Array<{ taskId: string; workspaceId: string }> };

    expect(result.count).toBe(2);
    expect(result.blocks).toEqual(expect.arrayContaining([
      expect.objectContaining({ taskId: personalTask.id, workspaceId: user.personalWorkspaceId }),
      expect.objectContaining({ taskId: teamTask.id, workspaceId: user.teamWorkspaceId }),
    ]));
  });

  it("rejects exact-time task blocks that conflict with another workspace's calendar", async () => {
    const user = await setup();
    const teamTask = await createTask(user.token, "Team task with a conflict", user.teamWorkspaceId, user.user.id);
    const start = new Date(Date.now() + 2 * 24 * 60 * 60_000);
    start.setUTCHours(9, 0, 0, 0);
    const end = new Date(start.getTime() + 60 * 60_000);
    await prisma.scheduleBlock.create({
      data: { workspaceId: user.personalWorkspaceId, userId: user.user.id, title: "Personal commitment", startsAt: start, endsAt: end },
    });
    const commitTool = getTool("commit_schedule");

    await expect(commitTool!.execute(user.user.id, {
      blocks: [{ taskId: teamTask.id, startsAt: new Date(start.getTime() + 15 * 60_000), endsAt: new Date(start.getTime() + 45 * 60_000) }],
    }, user.teamWorkspaceId)).rejects.toMatchObject({ code: "SCHEDULE_CONFLICT" });
  });

  it("rejects an exact-time dependent task scheduled before its prerequisite", async () => {
    const user = await setup();
    const prerequisite = await createTask(user.token, "Exact prerequisite", user.personalWorkspaceId);
    const dependent = await createTask(user.token, "Exact dependent", user.personalWorkspaceId);
    await prisma.taskDependency.create({
      data: { taskId: dependent.id, dependsOnId: prerequisite.id, workspaceId: user.personalWorkspaceId },
    });
    const start = new Date(Date.now() + 2 * 24 * 60 * 60_000);
    start.setUTCHours(9, 0, 0, 0);
    const commitTool = getTool("commit_schedule");

    await expect(commitTool!.execute(user.user.id, {
      blocks: [
        { taskId: dependent.id, startsAt: start, endsAt: new Date(start.getTime() + 45 * 60_000) },
        { taskId: prerequisite.id, startsAt: new Date(start.getTime() + 2 * 60 * 60_000), endsAt: new Date(start.getTime() + 165 * 60_000) },
      ],
    }, user.personalWorkspaceId)).rejects.toMatchObject({ code: "TASK_DEPENDENCY_BLOCKED" });
  });

  it("orders dependent tasks after their prerequisites in a unified My Work proposal", async () => {
    const user = await setup();
    const prerequisite = await createTask(user.token, "Research requirements", user.personalWorkspaceId);
    const dependent = await createTask(user.token, "Write delivery report", user.personalWorkspaceId);
    await prisma.taskDependency.create({
      data: { taskId: dependent.id, dependsOnId: prerequisite.id, workspaceId: user.personalWorkspaceId },
    });

    const response = await request(app)
      .post(`${API}/my-work/plans/propose`)
      .set(bearer(user.token))
      .send({ horizonDays: 2 });
    expect(response.status).toBe(200);
    const balanced = response.body.data.proposal.scenarios.find((scenario: { id: string }) => scenario.id === "balanced");
    const prerequisiteBlocks = balanced.proposal.blocks.filter((block: { taskId: string }) => block.taskId === prerequisite.id);
    const dependentBlocks = balanced.proposal.blocks.filter((block: { taskId: string }) => block.taskId === dependent.id);
    expect(prerequisiteBlocks.length).toBeGreaterThan(0);
    expect(dependentBlocks.length).toBeGreaterThan(0);
    const prerequisiteEnd = Math.max(...prerequisiteBlocks.map((block: { endsAt: string }) => Date.parse(block.endsAt)));
    const dependentStart = Math.min(...dependentBlocks.map((block: { startsAt: string }) => Date.parse(block.startsAt)));
    expect(dependentStart).toBeGreaterThanOrEqual(prerequisiteEnd);
  });

  it("uses commitments from every workspace as busy time", async () => {
    const user = await setup();
    await createTask(user.token, "Task after existing team meeting", user.personalWorkspaceId);
    const start = new Date(Date.now() + 2 * 86_400_000);
    start.setUTCHours(10, 0, 0, 0);
    const end = new Date(start.getTime() + 60 * 60_000);
    await prisma.scheduleBlock.create({
      data: {
        workspaceId: user.teamWorkspaceId,
        userId: user.user.id,
        title: "Team workspace commitment",
        startsAt: start,
        endsAt: end,
      },
    });

    const response = await request(app)
      .post(`${API}/my-work/plans/propose`)
      .set(bearer(user.token))
      .send({ horizonDays: 5 });
    expect(response.status).toBe(200);
    const localParts = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Tehran", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(start);
    const localDate = `${localParts.find((part) => part.type === "year")?.value}-${localParts.find((part) => part.type === "month")?.value}-${localParts.find((part) => part.type === "day")?.value}`;
    for (const scenario of response.body.data.proposal.scenarios) {
      for (const block of scenario.proposal.blocks) {
        expect(block.startsAt < end.toISOString() && block.endsAt > start.toISOString()).toBe(false);
      }
      expect(scenario.proposal.days.find((day: { date: string }) => day.date === localDate)?.committedMinutes).toBeGreaterThanOrEqual(60);
    }
  });

  it("expires a proposal when a new calendar commitment is added before commit", async () => {
    const user = await setup();
    await createTask(user.token, "Prepare release", user.personalWorkspaceId);
    const proposalResponse = await request(app)
      .post(`${API}/my-work/plans/propose`)
      .set(bearer(user.token))
      .send({ horizonDays: 7 });
    expect(proposalResponse.status).toBe(200);
    const plan = proposalResponse.body.data;

    const start = new Date(Date.now() + 4 * 86_400_000);
    start.setUTCHours(1, 0, 0, 0);
    await prisma.scheduleBlock.create({
      data: {
        workspaceId: user.teamWorkspaceId,
        userId: user.user.id,
        title: "New commitment after proposal",
        startsAt: start,
        endsAt: new Date(start.getTime() + 15 * 60_000),
      },
    });

    const commit = await request(app)
      .post(`${API}/my-work/plans/${plan.id}/commit`)
      .set(bearer(user.token))
      .send({ scenarioId: "balanced" });
    expect(commit.status).toBe(409);
    expect(commit.body.error.code).toBe("SCHEDULE_PLAN_STALE");
    const stored = await prisma.schedulePlanProposal.findUniqueOrThrow({ where: { id: plan.id } });
    expect(stored.status).toBe("expired");
  });

  it("shows canonical schedule details in approval review and aligns the action expiry", async () => {
    const user = await setup();
    await createTask(user.token, "Reviewable personal task", user.personalWorkspaceId);
    const response = await request(app)
      .post(`${API}/my-work/plans/propose`)
      .set(bearer(user.token))
      .send({ horizonDays: 3 });
    expect(response.status).toBe(200);
    const proposal = response.body.data;
    const scenarioId = proposal.proposal.recommendedScenarioId as string;

    const expiresAt = await resolvePendingActionExpiry(
      user.user.id,
      "commit_schedule",
      { proposalId: proposal.id, scenarioId },
      new Date(),
      24 * 60 * 60_000,
    );
    expect(expiresAt.toISOString()).toBe(proposal.expiresAt);

    const preview = await getPendingActionPreview(user.user.id, "commit_schedule", { proposalId: proposal.id, scenarioId });
    expect(preview).toMatchObject({ kind: "my_work_schedule", available: true, scenarioId });
    expect(preview?.totalBlocks).toBeGreaterThan(0);
    expect(preview?.blocks?.[0]).toMatchObject({ title: "Reviewable personal task", source: "personal" });
  });

  it("marks abandoned expired proposals as expired in the cleanup worker", async () => {
    const user = await setup();
    await createTask(user.token, "Expire this proposal", user.personalWorkspaceId);
    const proposal = await request(app)
      .post(`${API}/my-work/plans/propose`)
      .set(bearer(user.token))
      .send({ horizonDays: 3 });
    expect(proposal.status).toBe(200);
    await prisma.schedulePlanProposal.update({
      where: { id: proposal.body.data.id },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });

    expect(await expireStaleSchedulePlanProposals(new Date())).toBe(1);
    expect((await prisma.schedulePlanProposal.findUniqueOrThrow({ where: { id: proposal.body.data.id } })).status).toBe("expired");
  });

  it("records a rejected proposal as behavioral feedback", async () => {
    const user = await setup();
    await createTask(user.token, "Optional work", user.personalWorkspaceId);
    const proposal = await request(app)
      .post(`${API}/my-work/plans/propose`)
      .set(bearer(user.token))
      .send({ horizonDays: 3 });
    expect(proposal.status).toBe(200);

    const rejected = await request(app)
      .post(`${API}/my-work/plans/${proposal.body.data.id}/reject`)
      .set(bearer(user.token))
      .send({});
    expect(rejected.status).toBe(200);
    expect(rejected.body.data.status).toBe("rejected");
    expect(await prisma.behaviorEvent.count({ where: { userId: user.user.id, eventType: "proposal_rejected" } })).toBe(1);
  });

  it("does not reveal or schedule tasks outside the user's memberships", async () => {
    const alice = await setup();
    const bob = await setup();
    const foreignTask = await createTask(bob.token, "Private task", bob.personalWorkspaceId);

    const proposal = await request(app)
      .post(`${API}/my-work/plans/propose`)
      .set(bearer(alice.token))
      .send({ taskIds: [foreignTask.id] });

    expect(proposal.status).toBe(404);
    expect(await prisma.scheduleBlock.count({ where: { taskId: foreignTask.id } })).toBe(0);
  });
});
