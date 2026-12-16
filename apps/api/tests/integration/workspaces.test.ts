import request from "supertest";
import { describe, expect, it } from "vitest";
import { prisma } from "../../src/infrastructure/prisma.js";
import { addDays, localDate, zonedTimeToUtc } from "../../src/common/utils/time.js";
import { API, app, bearer, signUp, useCleanDatabase } from "../helpers.js";

useCleanDatabase();

function futureLocalStart(daysAhead: number, timezone: string): Date {
  const date = addDays(localDate(new Date(), timezone), daysAhead);
  return zonedTimeToUtc({ year: date.year, month: date.month, day: date.day, hour: 10, minute: 0 }, timezone);
}

describe("multi-tenant workspaces", () => {
  it("creates personal workspaces automatically and lists team workspaces by membership", async () => {
    const owner = await signUp();
    const personal = await request(app).get(`${API}/workspaces`).set(bearer(owner.token));
    expect(personal.status).toBe(200);
    expect(personal.body.data).toHaveLength(1);
    expect(personal.body.data[0]).toMatchObject({ type: "personal", role: "owner" });

    const created = await request(app).post(`${API}/workspaces`).set(bearer(owner.token)).send({ name: "Product Team" });
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({ name: "Product Team", type: "team", role: "owner" });

    const list = await request(app).get(`${API}/workspaces`).set(bearer(owner.token));
    expect(list.body.data).toHaveLength(2);
    expect(list.body.data.map((item: { name: string }) => item.name)).toContain("Product Team");
  });

  it("invites members, scopes tasks to a workspace and prevents cross-tenant access", async () => {
    const owner = await signUp();
    const member = await signUp();
    const outsider = await signUp();
    await prisma.user.update({ where: { id: member.user.id }, data: { emailVerifiedAt: new Date() } });

    const workspace = await request(app).post(`${API}/workspaces`).set(bearer(owner.token)).send({ name: "Launch Team" });
    expect(workspace.status).toBe(201);
    const workspaceId = workspace.body.data.id as string;

    const invitation = await request(app)
      .post(`${API}/workspaces/${workspaceId}/invitations`)
      .set(bearer(owner.token))
      .send({ email: member.user.email, role: "member" });
    expect(invitation.status).toBe(201);
    expect(invitation.body.data.token).toBeTruthy();
    const invitations = await request(app).get(`${API}/workspaces/${workspaceId}/invitations`).set(bearer(owner.token));
    expect(invitations.status).toBe(200);
    expect(invitations.body.data).toHaveLength(1);

    const accepted = await request(app)
      .post(`${API}/workspaces/invitations/accept`)
      .set(bearer(member.token))
      .send({ token: invitation.body.data.token });
    expect(accepted.status).toBe(200);
    expect(accepted.body.data.role).toBe("member");

    const project = await request(app)
      .post(`${API}/projects`)
      .set(bearer(owner.token))
      .set("x-workspace-id", workspaceId)
      .send({ name: "Website Launch", priority: "high" });
    expect(project.status).toBe(201);

    const task = await request(app)
      .post(`${API}/tasks`)
      .set(bearer(owner.token))
      .set("x-workspace-id", workspaceId)
      .send({ title: "Build landing page", projectId: project.body.data.id, assigneeId: member.user.id, estimatedMinutes: 120 });
    expect(task.status).toBe(201);
    expect(task.body.data).toMatchObject({ workspaceId, assigneeId: member.user.id });

    const schedule = await request(app)
      .post(`${API}/schedule/adaptive/propose`)
      .set(bearer(member.token))
      .set("x-workspace-id", workspaceId)
      .send({ horizonDays: 7 });
    expect(schedule.status).toBe(200);
    expect(schedule.body.data.scenarios.length).toBeGreaterThan(0);

    const capacity = await request(app).get(`${API}/analytics/capacity`).set(bearer(owner.token)).set("x-workspace-id", workspaceId);
    expect(capacity.status).toBe(200);
    expect(capacity.body.data.members).toEqual(expect.arrayContaining([
      expect.objectContaining({ user: expect.objectContaining({ id: member.user.id }), openTasks: 1 }),
    ]));

    const overview = await request(app).get(`${API}/analytics/overview`).set(bearer(owner.token)).set("x-workspace-id", workspaceId);
    expect(overview.status).toBe(200);
    expect(overview.body.data.workspace.id).toBe(workspaceId);
    expect(overview.body.data.tasks.todo).toBe(1);

    const memberTasks = await request(app).get(`${API}/tasks`).set(bearer(member.token)).set("x-workspace-id", workspaceId);
    expect(memberTasks.status).toBe(200);
    expect(memberTasks.body.data).toEqual(expect.arrayContaining([expect.objectContaining({ id: task.body.data.id })]));

    const personalTasks = await request(app).get(`${API}/tasks`).set(bearer(member.token));
    expect(personalTasks.status).toBe(200);
    expect(personalTasks.body.data).not.toEqual(expect.arrayContaining([expect.objectContaining({ id: task.body.data.id })]));

    const outsiderTasks = await request(app).get(`${API}/tasks`).set(bearer(outsider.token)).set("x-workspace-id", workspaceId);
    expect(outsiderTasks.status).toBe(404);

    const focus = await request(app)
      .post(`${API}/focus/sessions`)
      .set(bearer(member.token))
      .set("x-workspace-id", workspaceId)
      .send({ title: "Build landing page", mode: "focus", plannedMinutes: 25, taskId: task.body.data.id });
    expect(focus.status).toBe(201);

    const foreignFocus = await request(app)
      .post(`${API}/focus/sessions`)
      .set(bearer(owner.token))
      .set("x-workspace-id", workspaceId)
      .send({ title: "Wrong assignee", mode: "focus", plannedMinutes: 25, taskId: task.body.data.id });
    expect(foreignFocus.status).toBe(400);

    const reminder = await request(app)
      .post(`${API}/reminders`)
      .set(bearer(member.token))
      .set("x-workspace-id", workspaceId)
      .send({ title: "Check landing page", taskId: task.body.data.id, dueAt: new Date(Date.now() + 60_000).toISOString() });
    expect(reminder.status).toBe(201);

    const comment = await request(app)
      .post(`${API}/tasks/${task.body.data.id}/comments`)
      .set(bearer(member.token))
      .set("x-workspace-id", workspaceId)
      .send({ body: "I will take this task." });
    expect(comment.status).toBe(201);
    expect(comment.body.data.body).toBe("I will take this task.");

    const document = await request(app)
      .post(`${API}/documents`)
      .set(bearer(owner.token))
      .set("x-workspace-id", workspaceId)
      .send({ title: "Launch brief", content: { type: "doc", content: [] } });
    expect(document.status).toBe(201);

    const search = await request(app)
      .get(`${API}/search?q=Launch&limit=10`)
      .set(bearer(member.token))
      .set("x-workspace-id", workspaceId);
    expect(search.status).toBe(200);
    expect(search.body.data.results.projects).toEqual(expect.arrayContaining([expect.objectContaining({ name: "Website Launch" })]));
    expect(search.body.data.results.documents).toEqual(expect.arrayContaining([expect.objectContaining({ title: "Launch brief" })]));

    const revisions = await request(app)
      .get(`${API}/documents/${document.body.data.id}/revisions`)
      .set(bearer(member.token))
      .set("x-workspace-id", workspaceId);
    expect(revisions.status).toBe(200);
    expect(revisions.body.data).toHaveLength(1);
  });

  it("cancels the previous assignee's future schedule blocks when a team task is reassigned", async () => {
    const owner = await signUp();
    const previousAssignee = await signUp();
    const nextAssignee = await signUp();
    await prisma.user.updateMany({
      where: { id: { in: [previousAssignee.user.id, nextAssignee.user.id] } },
      data: { emailVerifiedAt: new Date() },
    });

    const workspace = await request(app).post(`${API}/workspaces`).set(bearer(owner.token)).send({ name: "Reassignment Team" });
    expect(workspace.status).toBe(201);
    const workspaceId = workspace.body.data.id as string;

    for (const member of [previousAssignee, nextAssignee]) {
      const invitation = await request(app)
        .post(`${API}/workspaces/${workspaceId}/invitations`)
        .set(bearer(owner.token))
        .send({ email: member.user.email, role: "member" });
      expect(invitation.status).toBe(201);
      await request(app)
        .post(`${API}/workspaces/invitations/accept`)
        .set(bearer(member.token))
        .send({ token: invitation.body.data.token })
        .expect(200);
    }

    const createdTask = await request(app)
      .post(`${API}/tasks`)
      .set(bearer(owner.token))
      .set("x-workspace-id", workspaceId)
      .send({ title: "Prepare release", assigneeId: previousAssignee.user.id });
    expect(createdTask.status).toBe(201);

    const startsAt = futureLocalStart(3, previousAssignee.user.timezone);
    const block = await request(app)
      .post(`${API}/schedule/blocks`)
      .set(bearer(previousAssignee.token))
      .set("x-workspace-id", workspaceId)
      .send({
        taskId: createdTask.body.data.id,
        startsAt: startsAt.toISOString(),
        endsAt: new Date(startsAt.getTime() + 60 * 60_000).toISOString(),
      });
    expect(block.status).toBe(201);

    const reassigned = await request(app)
      .patch(`${API}/tasks/${createdTask.body.data.id}`)
      .set(bearer(owner.token))
      .set("x-workspace-id", workspaceId)
      .send({ assigneeId: nextAssignee.user.id });
    expect(reassigned.status).toBe(200);
    expect(reassigned.body.data.assigneeId).toBe(nextAssignee.user.id);

    const persistedBlock = await prisma.scheduleBlock.findUniqueOrThrow({ where: { id: block.body.data.id } });
    expect(persistedBlock.status).toBe("cancelled");
  });

  it("serializes team task completion against the assignee's calendar writes", async () => {
    const owner = await signUp();
    const assignee = await signUp();
    await prisma.user.update({ where: { id: assignee.user.id }, data: { emailVerifiedAt: new Date() } });

    const workspace = await request(app).post(`${API}/workspaces`).set(bearer(owner.token)).send({ name: "Completion Race Team" });
    expect(workspace.status).toBe(201);
    const workspaceId = workspace.body.data.id as string;
    const invitation = await request(app)
      .post(`${API}/workspaces/${workspaceId}/invitations`)
      .set(bearer(owner.token))
      .send({ email: assignee.user.email, role: "member" });
    expect(invitation.status).toBe(201);
    await request(app)
      .post(`${API}/workspaces/invitations/accept`)
      .set(bearer(assignee.token))
      .send({ token: invitation.body.data.token })
      .expect(200);

    const task = await request(app)
      .post(`${API}/tasks`)
      .set(bearer(owner.token))
      .set("x-workspace-id", workspaceId)
      .send({ title: "Ship release", assigneeId: assignee.user.id });
    expect(task.status).toBe(201);

    const startsAt = futureLocalStart(2, assignee.user.timezone);
    const [scheduled, completed] = await Promise.all([
      request(app)
        .post(`${API}/schedule/blocks`)
        .set(bearer(assignee.token))
        .set("x-workspace-id", workspaceId)
        .send({
          taskId: task.body.data.id,
          startsAt: startsAt.toISOString(),
          endsAt: new Date(startsAt.getTime() + 45 * 60_000).toISOString(),
        }),
      request(app)
        .patch(`${API}/tasks/${task.body.data.id}`)
        .set(bearer(owner.token))
        .set("x-workspace-id", workspaceId)
        .send({ status: "done" }),
    ]);

    expect(completed.status).toBe(200);
    expect(completed.body.data.status).toBe("done");
    if (scheduled.status === 201) {
      const persistedBlock = await prisma.scheduleBlock.findUniqueOrThrow({ where: { id: scheduled.body.data.id } });
      expect(persistedBlock.status).toBe("cancelled");
    } else {
      expect(scheduled.status).toBe(409);
      expect(scheduled.body.error.code).toBe("TASK_NOT_SCHEDULABLE");
    }
    expect(await prisma.scheduleBlock.count({ where: { taskId: task.body.data.id, status: "planned" } })).toBe(0);
  });

  it("enforces guest read-only permissions and owner transfer before account deletion", async () => {
    const owner = await signUp();
    const guest = await signUp();
    await prisma.user.update({ where: { id: guest.user.id }, data: { emailVerifiedAt: new Date() } });

    const workspace = await request(app).post(`${API}/workspaces`).set(bearer(owner.token)).send({ name: "Design Team" });
    const workspaceId = workspace.body.data.id as string;
    const invitation = await request(app)
      .post(`${API}/workspaces/${workspaceId}/invitations`)
      .set(bearer(owner.token))
      .send({ email: guest.user.email, role: "guest" });
    expect(invitation.status).toBe(201);
    const accepted = await request(app).post(`${API}/workspaces/invitations/accept`).set(bearer(guest.token)).send({ token: invitation.body.data.token });
    expect(accepted.status).toBe(200);

    const denied = await request(app)
      .post(`${API}/tasks`)
      .set(bearer(guest.token))
      .set("x-workspace-id", workspaceId)
      .send({ title: "Should not be created" });
    expect(denied.status).toBe(403);

    const transfer = await request(app)
      .post(`${API}/workspaces/${workspaceId}/transfer-ownership`)
      .set(bearer(owner.token))
      .send({ newOwnerId: guest.user.id });
    expect(transfer.status).toBe(200);
    expect(transfer.body.data.role).toBe("owner");

    const wrongConfirmation = await request(app)
      .delete(`${API}/workspaces/${workspaceId}`)
      .set(bearer(guest.token))
      .send({ confirmName: "Wrong name" });
    expect(wrongConfirmation.status).toBe(400);

    const deleted = await request(app)
      .delete(`${API}/workspaces/${workspaceId}`)
      .set(bearer(guest.token))
      .send({ confirmName: "Design Team" });
    expect(deleted.status).toBe(204);
  });
});
