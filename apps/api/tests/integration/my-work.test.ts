import request from "supertest";
import { describe, expect, it } from "vitest";
import { prisma } from "../../src/infrastructure/prisma.js";
import { API, app, bearer, signUp, useCleanDatabase } from "../helpers.js";

useCleanDatabase();

async function createTeamWorkspace(ownerToken: string, name: string) {
  const response = await request(app)
    .post(`${API}/workspaces`)
    .set(bearer(ownerToken))
    .send({ name });
  expect(response.status, JSON.stringify(response.body)).toBe(201);
  return response.body.data as { id: string; name: string };
}

async function inviteMember(ownerToken: string, workspaceId: string, member: Awaited<ReturnType<typeof signUp>>, role = "member") {
  await prisma.user.update({ where: { id: member.user.id }, data: { emailVerifiedAt: new Date() } });
  const invitation = await request(app)
    .post(`${API}/workspaces/${workspaceId}/invitations`)
    .set(bearer(ownerToken))
    .send({ email: member.user.email, role });
  expect(invitation.status, JSON.stringify(invitation.body)).toBe(201);

  const accepted = await request(app)
    .post(`${API}/workspaces/invitations/accept`)
    .set(bearer(member.token))
    .send({ token: invitation.body.data.token });
  expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
}

async function createTask(token: string, body: Record<string, unknown>, workspaceId?: string) {
  let call = request(app).post(`${API}/tasks`).set(bearer(token));
  if (workspaceId) call = call.set("x-workspace-id", workspaceId);
  const response = await call.send(body);
  expect(response.status, JSON.stringify(response.body)).toBe(201);
  return response.body.data as { id: string; title: string; status: string };
}

describe("Unified Work Engine", () => {
  it("aggregates personal tasks and assigned tasks from every joined team workspace", async () => {
    const owner = await signUp();
    const member = await signUp();
    const outsider = await signUp();

    const teamA = await createTeamWorkspace(owner.token, "Product Team");
    const teamB = await createTeamWorkspace(owner.token, "Growth Team");
    await inviteMember(owner.token, teamA.id, member);
    await inviteMember(owner.token, teamB.id, member);

    const personalTask = await createTask(member.token, {
      title: "Study English",
      estimatedMinutes: 45,
    });
    const teamTaskA = await createTask(owner.token, {
      title: "Build checkout",
      assigneeId: member.user.id,
      estimatedMinutes: 120,
    }, teamA.id);
    const teamTaskB = await createTask(owner.token, {
      title: "Prepare campaign",
      assigneeId: member.user.id,
      estimatedMinutes: 90,
    }, teamB.id);
    await createTask(owner.token, { title: "Unassigned team task" }, teamA.id);
    await createTask(owner.token, { title: "Task assigned to owner", assigneeId: owner.user.id }, teamA.id);
    await createTask(outsider.token, { title: "Outsider private task" });

    const response = await request(app)
      .get(`${API}/my-work/items`)
      .set(bearer(member.token))
      // My Work must ignore the selected workspace and aggregate all memberships.
      .set("x-workspace-id", teamA.id);

    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(response.body.data).toHaveLength(3);
    expect(response.body.data.map((item: { id: string }) => item.id)).toEqual(
      expect.arrayContaining([personalTask.id, teamTaskA.id, teamTaskB.id]),
    );
    expect(response.body.data).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: personalTask.id, source: "personal", workspace: expect.objectContaining({ type: "personal" }) }),
      expect.objectContaining({ id: teamTaskA.id, source: "team", workspace: expect.objectContaining({ id: teamA.id, name: "Product Team" }) }),
      expect.objectContaining({ id: teamTaskB.id, source: "team", workspace: expect.objectContaining({ id: teamB.id, name: "Growth Team" }) }),
    ]));
    expect(response.body.data.map((item: { title: string }) => item.title)).not.toContain("Unassigned team task");
    expect(response.body.data.map((item: { title: string }) => item.title)).not.toContain("Task assigned to owner");
    expect(response.body.data.map((item: { title: string }) => item.title)).not.toContain("Outsider private task");
    expect(response.body.meta).toMatchObject({ total: 3, page: 1, pageSize: 20 });
  });

  it("filters by source, workspace, status, priority, search and due date", async () => {
    const owner = await signUp();
    const member = await signUp();
    const team = await createTeamWorkspace(owner.token, "Design Team");
    await inviteMember(owner.token, team.id, member);

    const personal = await createTask(member.token, {
      title: "Personal writing",
      priority: "low",
      dueAt: new Date(Date.now() + 2 * 86_400_000).toISOString(),
    });
    const overdueTeam = await createTask(owner.token, {
      title: "Urgent release report",
      priority: "urgent",
      dueAt: new Date(Date.now() - 86_400_000).toISOString(),
      assigneeId: member.user.id,
    }, team.id);
    const completedTeam = await createTask(owner.token, {
      title: "Completed research",
      assigneeId: member.user.id,
    }, team.id);
    await request(app)
      .patch(`${API}/tasks/${completedTeam.id}`)
      .set(bearer(owner.token))
      .set("x-workspace-id", team.id)
      .send({ status: "done" })
      .expect(200);

    const personalOnly = await request(app)
      .get(`${API}/my-work/items?source=personal`)
      .set(bearer(member.token));
    expect(personalOnly.body.data.map((item: { id: string }) => item.id)).toEqual([personal.id]);

    const teamOnly = await request(app)
      .get(`${API}/my-work/items?source=team&workspaceId=${team.id}`)
      .set(bearer(member.token));
    expect(teamOnly.body.data.map((item: { id: string }) => item.id)).toEqual([overdueTeam.id]);

    const overdue = await request(app)
      .get(`${API}/my-work/items?overdue=true`)
      .set(bearer(member.token));
    expect(overdue.body.data.map((item: { id: string }) => item.id)).toEqual([overdueTeam.id]);

    const searched = await request(app)
      .get(`${API}/my-work/items?q=RELEASE&priority=urgent`)
      .set(bearer(member.token));
    expect(searched.body.data.map((item: { id: string }) => item.id)).toEqual([overdueTeam.id]);

    const allStatuses = await request(app)
      .get(`${API}/my-work/items?status=all`)
      .set(bearer(member.token));
    expect(allStatuses.body.data).toHaveLength(3);
    expect(allStatuses.body.data.map((item: { status: string }) => item.status)).toContain("done");

    const invalidCombination = await request(app)
      .get(`${API}/my-work/items?status=done&overdue=true`)
      .set(bearer(member.token));
    expect(invalidCombination.status).toBe(400);
  });

  it("returns a compact user-wide overview", async () => {
    const owner = await signUp();
    const member = await signUp();
    const team = await createTeamWorkspace(owner.token, "Operations Team");
    await inviteMember(owner.token, team.id, member);

    await createTask(member.token, { title: "Personal task", estimatedMinutes: 30 });
    await createTask(owner.token, {
      title: "Team task",
      assigneeId: member.user.id,
      estimatedMinutes: 75,
      dueAt: new Date(Date.now() - 60_000).toISOString(),
    }, team.id);

    const response = await request(app)
      .get(`${API}/my-work/overview`)
      .set(bearer(member.token));

    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({
      workspaces: { personal: 1, team: 1, total: 2 },
      tasks: { open: 2, personalOpen: 1, teamOpen: 1, overdue: 1, estimatedMinutes: 105 },
    });
  });

  it("does not reveal a workspace the user has not joined", async () => {
    const owner = await signUp();
    const outsider = await signUp();
    const team = await createTeamWorkspace(owner.token, "Private Team");

    const response = await request(app)
      .get(`${API}/my-work/items?workspaceId=${team.id}`)
      .set(bearer(outsider.token));

    expect(response.status).toBe(404);
  });

  it("exposes read-only capabilities for assigned guest tasks", async () => {
    const owner = await signUp();
    const guest = await signUp();
    const team = await createTeamWorkspace(owner.token, "Client Review");
    await inviteMember(owner.token, team.id, guest, "guest");

    const task = await createTask(owner.token, {
      title: "Review shared draft",
      assigneeId: guest.user.id,
    }, team.id);

    const response = await request(app)
      .get(`${API}/my-work/items`)
      .set(bearer(guest.token));

    expect(response.status).toBe(200);
    expect(response.body.data).toHaveLength(1);
    expect(response.body.data[0]).toMatchObject({
      id: task.id,
      permissions: { canView: true, canEdit: false, canComplete: false, canSchedule: false },
    });
  });

  it("supports stable pagination and deterministic ordering", async () => {
    const { token } = await signUp();
    await createTask(token, { title: "First task", dueAt: new Date(Date.now() + 86_400_000).toISOString() });
    await createTask(token, { title: "Second task", dueAt: new Date(Date.now() + 2 * 86_400_000).toISOString() });
    await createTask(token, { title: "Third task" });

    const page = await request(app)
      .get(`${API}/my-work/items?page=2&pageSize=1`)
      .set(bearer(token));

    expect(page.status).toBe(200);
    expect(page.body.data).toHaveLength(1);
    expect(page.body.meta).toMatchObject({ page: 2, pageSize: 1, total: 3, totalPages: 3 });
  });
});
