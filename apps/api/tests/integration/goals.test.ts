import request from "supertest";
import { describe, expect, it } from "vitest";
import { prisma } from "../../src/infrastructure/prisma.js";
import { API, app, bearer, futureDate, signUp, useCleanDatabase } from "../helpers.js";

useCleanDatabase();

describe("goals and milestones", () => {
  it("creates a goal with a deadline in the user's timezone", async () => {
    const { token } = await signUp({ timezone: "Asia/Tehran" });
    const res = await request(app)
      .post(`${API}/goals`)
      .set(bearer(token))
      .send({ title: "Get an internship", successCriteria: "Offer letter", deadline: "2027-03-01" });

    expect(res.status).toBe(201);
    // 23:59 Tehran (UTC+03:30) on the chosen day.
    expect(res.body.data.deadline).toBe("2027-03-01T20:29:00.000Z");
    expect(res.body.data.progress).toMatchObject({ percent: 0, health: "on_track" });
  });

  it("rejects an impossible calendar date", async () => {
    const { token } = await signUp();
    const res = await request(app).post(`${API}/goals`).set(bearer(token)).send({ title: "G", deadline: "2027-02-31" });
    expect(res.status).toBe(400);
  });

  it("manages milestones in order", async () => {
    const { token } = await signUp();
    const goal = (await request(app).post(`${API}/goals`).set(bearer(token)).send({ title: "G" })).body.data;
    const url = `${API}/goals/${goal.id}/milestones`;

    await request(app).post(url).set(bearer(token)).send({ title: "First" });
    await request(app).post(url).set(bearer(token)).send({ title: "Second", dueDate: futureDate(30) });
    const list = await request(app).get(url).set(bearer(token));
    expect(list.body.data.map((m: { title: string; position: number }) => [m.title, m.position])).toEqual([
      ["First", 0],
      ["Second", 1],
    ]);

    const milestoneId = list.body.data[0].id;
    const done = await request(app).patch(`${url}/${milestoneId}`).set(bearer(token)).send({ status: "done" });
    expect(done.body.data.status).toBe("done");
    expect((await request(app).delete(`${url}/${milestoneId}`).set(bearer(token))).status).toBe(204);
  });

  it("computes progress from linked tasks", async () => {
    const { token } = await signUp();
    const goal = (await request(app).post(`${API}/goals`).set(bearer(token)).send({ title: "G", deadline: futureDate(30) })).body.data;

    const ids: string[] = [];
    for (const title of ["a", "b", "c", "d"]) {
      const t = await request(app).post(`${API}/tasks`).set(bearer(token)).send({ title, goalId: goal.id });
      ids.push(t.body.data.id);
    }
    await request(app).patch(`${API}/tasks/${ids[0]}`).set(bearer(token)).send({ status: "done" });
    await request(app).patch(`${API}/tasks/${ids[1]}`).set(bearer(token)).send({ status: "cancelled" });

    const res = await request(app).get(`${API}/goals/${goal.id}`).set(bearer(token));
    // cancelled tasks do not count: 1 of 3 done.
    expect(res.body.data.progress).toMatchObject({ tasksTotal: 3, tasksDone: 1, percent: 33 });
  });

  it("flags overdue tasks as at risk", async () => {
    const { token } = await signUp();
    const goal = (await request(app).post(`${API}/goals`).set(bearer(token)).send({ title: "G", deadline: futureDate(30) })).body.data;
    await request(app)
      .post(`${API}/tasks`)
      .set(bearer(token))
      .send({ title: "late", goalId: goal.id, dueAt: new Date(Date.now() - 86_400_000).toISOString() });

    const res = await request(app).get(`${API}/goals/${goal.id}`).set(bearer(token));
    expect(res.body.data.progress).toMatchObject({ overdueTasks: 1, health: "at_risk" });
  });

  it("completing a goal records completedAt; reopening clears it", async () => {
    const { token } = await signUp();
    const goal = (await request(app).post(`${API}/goals`).set(bearer(token)).send({ title: "G" })).body.data;
    const done = await request(app).patch(`${API}/goals/${goal.id}`).set(bearer(token)).send({ status: "completed" });
    expect(done.body.data.completedAt).toBeTruthy();
    expect(done.body.data.progress.health).toBe("completed");
    const again = await request(app).patch(`${API}/goals/${goal.id}`).set(bearer(token)).send({ status: "active" });
    expect(again.body.data.completedAt).toBeNull();
  });

  it("deleting a goal keeps its tasks", async () => {
    const { token } = await signUp();
    const goal = (await request(app).post(`${API}/goals`).set(bearer(token)).send({ title: "G" })).body.data;
    const task = (await request(app).post(`${API}/tasks`).set(bearer(token)).send({ title: "t", goalId: goal.id })).body.data;
    expect((await request(app).delete(`${API}/goals/${goal.id}`).set(bearer(token))).status).toBe(204);
    const kept = await request(app).get(`${API}/tasks/${task.id}`).set(bearer(token));
    expect(kept.body.data.goalId).toBeNull();
  });

  it("isolates goals and milestones between users", async () => {
    const alice = await signUp();
    const bob = await signUp();
    const goal = (await request(app).post(`${API}/goals`).set(bearer(alice.token)).send({ title: "Private" })).body.data;
    const m = (await request(app).post(`${API}/goals/${goal.id}/milestones`).set(bearer(alice.token)).send({ title: "M" })).body.data;

    expect((await request(app).get(`${API}/goals/${goal.id}`).set(bearer(bob.token))).status).toBe(404);
    expect((await request(app).get(`${API}/goals/${goal.id}/milestones`).set(bearer(bob.token))).status).toBe(404);
    expect((await request(app).post(`${API}/goals/${goal.id}/milestones`).set(bearer(bob.token)).send({ title: "x" })).status).toBe(404);
    expect((await request(app).patch(`${API}/goals/${goal.id}/milestones/${m.id}`).set(bearer(bob.token)).send({ title: "x" })).status).toBe(404);
    expect((await request(app).get(`${API}/goals`).set(bearer(bob.token))).body.data).toEqual([]);
  });

  it("supports workspace-scoped team OKRs, weighted progress history and task links", async () => {
    const owner = await signUp();
    const outsider = await signUp();
    const workspace = await request(app).post(`${API}/workspaces`).set(bearer(owner.token)).send({ name: "OKR Team" });
    expect(workspace.status).toBe(201);
    const workspaceId = workspace.body.data.id as string;

    const goalResponse = await request(app).post(`${API}/goals`).set(bearer(owner.token)).set("x-workspace-id", workspaceId)
      .send({ title: "Launch product", level: "team", period: "quarterly", deadline: futureDate(60) });
    expect(goalResponse.status).toBe(201);
    const goal = goalResponse.body.data;
    expect(goal).toMatchObject({ workspaceId, level: "team", period: "quarterly", ownerId: owner.user.id });

    const keyResult = await request(app).post(`${API}/goals/${goal.id}/key-results`).set(bearer(owner.token)).set("x-workspace-id", workspaceId)
      .send({ title: "Activate customers", unit: "customers", direction: "increase", startValue: 0, currentValue: 2, targetValue: 10, weight: 2 });
    expect(keyResult.status).toBe(201);
    expect(keyResult.body.data.progressPercent).toBe(20);
    const invalidTarget = await request(app).patch(`${API}/goals/${goal.id}/key-results/${keyResult.body.data.id}`)
      .set(bearer(owner.token)).set("x-workspace-id", workspaceId).send({ targetValue: 0 });
    expect(invalidTarget.status).toBe(400);

    const milestoneResponse = await request(app).post(`${API}/goals/${goal.id}/milestones`)
      .set(bearer(owner.token)).set("x-workspace-id", workspaceId).send({ title: "Launch readiness" });
    expect(milestoneResponse.status, JSON.stringify(milestoneResponse.body)).toBe(201);

    const task = await request(app).post(`${API}/tasks`).set(bearer(owner.token)).set("x-workspace-id", workspaceId)
      .send({ title: "Prepare launch checklist", goalId: goal.id, milestoneId: milestoneResponse.body.data.id });
    expect(task.status, JSON.stringify(task.body)).toBe(201);
    expect(task.body.data).toMatchObject({ workspaceId, goalId: goal.id, milestoneId: milestoneResponse.body.data.id });

    const progress = await request(app).get(`${API}/goals/${goal.id}`).set(bearer(owner.token)).set("x-workspace-id", workspaceId);
    expect(progress.body.data.progress).toMatchObject({ percent: 20, keyResultsTotal: 1, keyResultsAchieved: 0 });

    const update = await request(app).patch(`${API}/goals/${goal.id}/key-results/${keyResult.body.data.id}/progress`)
      .set(bearer(owner.token)).set("x-workspace-id", workspaceId).send({ currentValue: 8, note: "Pilot cohort reached" });
    expect(update.status).toBe(200);
    expect(update.body.data.progressPercent).toBe(80);

    const detail = await request(app).get(`${API}/goals/${goal.id}`).set(bearer(owner.token)).set("x-workspace-id", workspaceId);
    expect(detail.body.data.progress.percent).toBe(80);
    expect(detail.body.data.keyResults[0].history.length).toBeGreaterThanOrEqual(2);
    expect((await request(app).get(`${API}/goals`).set(bearer(owner.token))).body.data).not.toEqual(expect.arrayContaining([expect.objectContaining({ id: goal.id })]));
    expect((await request(app).get(`${API}/goals/${goal.id}`).set(bearer(outsider.token)).set("x-workspace-id", workspaceId)).status).toBe(404);
  });

  it("rejects linking a task to a goal from a different workspace", async () => {
    const owner = await signUp();
    const first = await request(app).post(`${API}/workspaces`).set(bearer(owner.token)).send({ name: "First team" });
    const second = await request(app).post(`${API}/workspaces`).set(bearer(owner.token)).send({ name: "Second team" });
    const goal = await request(app).post(`${API}/goals`).set(bearer(owner.token)).set("x-workspace-id", first.body.data.id)
      .send({ title: "First team OKR", level: "team" });
    expect(goal.status).toBe(201);

    const response = await request(app).post(`${API}/tasks`).set(bearer(owner.token)).set("x-workspace-id", second.body.data.id)
      .send({ title: "Must not cross workspace", goalId: goal.body.data.id });
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBeTruthy();

    // Verify the PostgreSQL trigger remains a second line of defence even if
    // a future service path accidentally bypasses application validation.
    await expect(prisma.task.create({
      data: {
        workspaceId: second.body.data.id,
        userId: owner.user.id,
        title: "Direct cross-workspace insert must fail",
        goalId: goal.body.data.id,
      },
    })).rejects.toMatchObject({ code: "P2039" });
  });

  it("prevents personal-level goals from leaking into shared team workspaces", async () => {
    const owner = await signUp();
    const workspace = await request(app).post(`${API}/workspaces`).set(bearer(owner.token)).send({ name: "Shared Goals" });
    const res = await request(app).post(`${API}/goals`).set(bearer(owner.token)).set("x-workspace-id", workspace.body.data.id)
      .send({ title: "Private personal goal", level: "personal" });
    expect(res.status).toBe(400);
  });

});
