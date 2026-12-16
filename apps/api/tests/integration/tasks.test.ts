import request from "supertest";
import { describe, expect, it } from "vitest";
import { API, app, bearer, signUp, useCleanDatabase } from "../helpers.js";

useCleanDatabase();

async function createTask(token: string, body: Record<string, unknown>) {
  const res = await request(app).post(`${API}/tasks`).set(bearer(token)).send(body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.data as { id: string; status: string; completedAt: string | null };
}

describe("tasks CRUD", () => {
  it("creates a task with defaults and trims input", async () => {
    const { token } = await signUp();
    const task = await createTask(token, { title: "  Write report  " });
    expect(task).toMatchObject({ title: "Write report", status: "todo", priority: "medium" });
  });

  it("validates input", async () => {
    const { token } = await signUp();
    const res = await request(app)
      .post(`${API}/tasks`)
      .set(bearer(token))
      .send({ title: "", priority: "critical", dueAt: "tomorrow", estimatedMinutes: -5 });
    expect(res.status).toBe(400);
    const fields = res.body.error.details.map((d: { field: string }) => d.field);
    expect(fields).toEqual(expect.arrayContaining(["title", "priority", "dueAt", "estimatedMinutes"]));
  });

  it("rejects a task time window whose end is not later than its start", async () => {
    const { token } = await signUp();
    const invalidCreate = await request(app).post(`${API}/tasks`).set(bearer(token)).send({
      title: "Study",
      startAt: "2030-01-01T10:00:00.000Z",
      dueAt: "2030-01-01T09:00:00.000Z",
    });
    expect(invalidCreate.status).toBe(400);
    expect(invalidCreate.body.error.details).toEqual(expect.arrayContaining([
      expect.objectContaining({ field: "dueAt" }),
    ]));

    const task = await createTask(token, {
      title: "Study",
      startAt: "2030-01-01T09:00:00.000Z",
      dueAt: "2030-01-01T10:00:00.000Z",
    });
    const invalidUpdate = await request(app).patch(`${API}/tasks/${task.id}`).set(bearer(token)).send({
      startAt: "2030-01-01T11:00:00.000Z",
    });
    expect(invalidUpdate.status).toBe(400);
  });

  it("reads, updates and deletes", async () => {
    const { token } = await signUp();
    const { id } = await createTask(token, { title: "A" });

    const updated = await request(app).patch(`${API}/tasks/${id}`).set(bearer(token)).send({ title: "B", priority: "high" });
    expect(updated.body.data).toMatchObject({ title: "B", priority: "high" });

    expect((await request(app).get(`${API}/tasks/${id}`).set(bearer(token))).body.data.title).toBe("B");
    expect((await request(app).delete(`${API}/tasks/${id}`).set(bearer(token))).status).toBe(204);
    expect((await request(app).get(`${API}/tasks/${id}`).set(bearer(token))).status).toBe(404);
  });

  it("does not delete a prerequisite while open tasks still depend on it", async () => {
    const { token } = await signUp();
    const prerequisite = await createTask(token, { title: "Prepare material" });
    const dependent = await createTask(token, { title: "Write report", dependencyIds: [prerequisite.id] });

    const blocked = await request(app).delete(`${API}/tasks/${prerequisite.id}`).set(bearer(token));
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe("TASK_HAS_DEPENDENTS");
    expect(blocked.body.error.message).toContain("Write report");

    await request(app).patch(`${API}/tasks/${dependent.id}`).set(bearer(token)).send({ dependencyIds: [] });
    const removed = await request(app).delete(`${API}/tasks/${prerequisite.id}`).set(bearer(token));
    expect(removed.status).toBe(204);
  });

  it("rejects unknown fields and malformed ids", async () => {
    const { token } = await signUp();
    const { id } = await createTask(token, { title: "A" });
    expect((await request(app).patch(`${API}/tasks/${id}`).set(bearer(token)).send({ userId: "x" })).status).toBe(400);
    expect((await request(app).get(`${API}/tasks/not-a-uuid`).set(bearer(token))).status).toBe(400);
  });
});

describe("task status rules", () => {
  it("sets and clears completedAt", async () => {
    const { token } = await signUp();
    const { id } = await createTask(token, { title: "A" });

    const done = await request(app).patch(`${API}/tasks/${id}`).set(bearer(token)).send({ status: "done" });
    expect(done.body.data.completedAt).toBeTruthy();

    const reopened = await request(app).patch(`${API}/tasks/${id}`).set(bearer(token)).send({ status: "todo" });
    expect(reopened.body.data.completedAt).toBeNull();
  });

  it("blocks invalid transitions", async () => {
    const { token } = await signUp();
    const { id } = await createTask(token, { title: "A" });
    await request(app).patch(`${API}/tasks/${id}`).set(bearer(token)).send({ status: "cancelled" });

    const res = await request(app).patch(`${API}/tasks/${id}`).set(bearer(token)).send({ status: "done" });
    expect(res.status).toBe(422);
  });
});

describe("data isolation", () => {
  it("never exposes or changes another user's tasks", async () => {
    const alice = await signUp();
    const bob = await signUp();
    const { id } = await createTask(alice.token, { title: "Alice secret" });

    expect((await request(app).get(`${API}/tasks/${id}`).set(bearer(bob.token))).status).toBe(404);
    expect((await request(app).patch(`${API}/tasks/${id}`).set(bearer(bob.token)).send({ title: "hacked" })).status).toBe(404);
    expect((await request(app).delete(`${API}/tasks/${id}`).set(bearer(bob.token))).status).toBe(404);

    const list = await request(app).get(`${API}/tasks`).set(bearer(bob.token));
    expect(list.body.data).toEqual([]);

    const own = await request(app).get(`${API}/tasks/${id}`).set(bearer(alice.token));
    expect(own.body.data.title).toBe("Alice secret");
  });

  it("keeps a task's milestone consistent when its goal changes", async () => {
    const { token } = await signUp();
    const firstGoal = await request(app).post(`${API}/goals`).set(bearer(token)).send({ title: "First goal" });
    const secondGoal = await request(app).post(`${API}/goals`).set(bearer(token)).send({ title: "Second goal" });
    const milestone = await request(app)
      .post(`${API}/goals/${firstGoal.body.data.id}/milestones`)
      .set(bearer(token))
      .send({ title: "First milestone" });
    const task = await createTask(token, {
      title: "Milestone task",
      goalId: firstGoal.body.data.id,
      milestoneId: milestone.body.data.id,
    });

    const moved = await request(app)
      .patch(`${API}/tasks/${task.id}`)
      .set(bearer(token))
      .send({ goalId: secondGoal.body.data.id });

    expect(moved.status).toBe(200);
    expect(moved.body.data.goalId).toBe(secondGoal.body.data.id);
    expect(moved.body.data.milestoneId).toBeNull();

    const detached = await request(app)
      .patch(`${API}/tasks/${task.id}`)
      .set(bearer(token))
      .send({ goalId: null });
    expect(detached.status).toBe(200);
    expect(detached.body.data.goalId).toBeNull();
  });

  it("refuses to link a task to someone else's project, goal or milestone", async () => {
    const alice = await signUp();
    const bob = await signUp();
    const project = await request(app).post(`${API}/projects`).set(bearer(alice.token)).send({ name: "P" });
    const goal = await request(app).post(`${API}/goals`).set(bearer(alice.token)).send({ title: "G" });
    const milestone = await request(app)
      .post(`${API}/goals/${goal.body.data.id}/milestones`)
      .set(bearer(alice.token))
      .send({ title: "M" });

    for (const body of [
      { projectId: project.body.data.id },
      { goalId: goal.body.data.id },
      { milestoneId: milestone.body.data.id },
    ]) {
      const res = await request(app).post(`${API}/tasks`).set(bearer(bob.token)).send({ title: "x", ...body });
      expect(res.status).toBe(400);
    }
  });
});

describe("listing", () => {
  it("filters, sorts and paginates", async () => {
    const { token } = await signUp();
    const past = new Date(Date.now() - 86_400_000).toISOString();
    const soon = new Date(Date.now() + 86_400_000).toISOString();
    await createTask(token, { title: "Alpha report", priority: "low", dueAt: soon });
    await createTask(token, { title: "Beta", priority: "high", dueAt: past });
    await createTask(token, { title: "Gamma", priority: "medium" });
    const done = await createTask(token, { title: "Delta", priority: "high" });
    await request(app).patch(`${API}/tasks/${done.id}`).set(bearer(token)).send({ status: "done" });

    const overdue = await request(app).get(`${API}/tasks?overdue=true`).set(bearer(token));
    expect(overdue.body.data.map((t: { title: string }) => t.title)).toEqual(["Beta"]);

    const search = await request(app).get(`${API}/tasks?q=REPORT`).set(bearer(token));
    expect(search.body.data).toHaveLength(1);

    const byStatus = await request(app).get(`${API}/tasks?status=done`).set(bearer(token));
    expect(byStatus.body.data).toHaveLength(1);

    const byDue = await request(app).get(`${API}/tasks?sort=dueAt&order=asc&status=todo`).set(bearer(token));
    expect(byDue.body.data.map((t: { title: string }) => t.title)).toEqual(["Beta", "Alpha report", "Gamma"]);

    const byPriority = await request(app).get(`${API}/tasks?sort=priority&order=desc`).set(bearer(token));
    expect(byPriority.body.data[0].priority).toBe("high");

    const page = await request(app).get(`${API}/tasks?pageSize=2&page=2`).set(bearer(token));
    expect(page.body.data).toHaveLength(2);
    expect(page.body.meta).toEqual({ page: 2, pageSize: 2, total: 4, totalPages: 2 });

    // Listing must continue to hydrate the same relation graph after moving
    // relation loading out of the batch transaction.
    const project = await request(app).post(`${API}/projects`).set(bearer(token)).send({ name: "Hydration project" });
    expect(project.status).toBe(201);
    const prerequisite = await createTask(token, { title: "Hydration prerequisite" });
    await createTask(token, {
      title: "Hydration dependent",
      projectId: project.body.data.id,
      dependencyIds: [prerequisite.id],
    });
    const hydrated = await request(app).get(`${API}/tasks?q=Hydration`).set(bearer(token));
    expect(hydrated.status).toBe(200);
    expect(hydrated.body.data).toEqual(expect.arrayContaining([
      expect.objectContaining({
        title: "Hydration dependent",
        project: expect.objectContaining({ id: project.body.data.id, name: "Hydration project" }),
        dependencies: expect.arrayContaining([
          expect.objectContaining({ dependsOn: expect.objectContaining({ id: prerequisite.id, title: "Hydration prerequisite" }) }),
        ]),
        _count: expect.objectContaining({ comments: 0, subtasks: 0 }),
      }),
    ]));

    expect((await request(app).get(`${API}/tasks?pageSize=1000`).set(bearer(token))).status).toBe(400);
  });
});

describe("projects", () => {
  it("supports the full lifecycle and keeps tasks when deleted", async () => {
    const { token } = await signUp();
    const project = (await request(app).post(`${API}/projects`).set(bearer(token)).send({ name: "Thesis" })).body.data;
    const task = await createTask(token, { title: "Chapter 1", projectId: project.id });

    const detail = await request(app).get(`${API}/projects/${project.id}`).set(bearer(token));
    expect(detail.body.data._count.tasks).toBe(1);

    const archived = await request(app).patch(`${API}/projects/${project.id}`).set(bearer(token)).send({ status: "archived" });
    expect(archived.body.data.status).toBe("archived");
    expect((await request(app).get(`${API}/projects?status=active`).set(bearer(token))).body.data).toHaveLength(0);

    expect((await request(app).delete(`${API}/projects/${project.id}`).set(bearer(token))).status).toBe(204);
    const kept = await request(app).get(`${API}/tasks/${task.id}`).set(bearer(token));
    expect(kept.status).toBe(200);
  });

  it("isolates projects between users", async () => {
    const alice = await signUp();
    const bob = await signUp();
    const project = (await request(app).post(`${API}/projects`).set(bearer(alice.token)).send({ name: "Secret" })).body.data;
    expect((await request(app).get(`${API}/projects/${project.id}`).set(bearer(bob.token))).status).toBe(404);
    expect((await request(app).delete(`${API}/projects/${project.id}`).set(bearer(bob.token))).status).toBe(404);
  });
});
