import request from "supertest";
import { describe, expect, it } from "vitest";
import { API, app, bearer, signUp, useCleanDatabase } from "../helpers.js";

useCleanDatabase();

describe("project timeline and milestones", () => {
  it("creates project milestones, links tasks and returns a Gantt-ready timeline", async () => {
    const owner = await signUp();
    const workspace = await request(app).post(`${API}/workspaces`).set(bearer(owner.token)).send({ name: "Delivery Team" });
    const workspaceId = workspace.body.data.id as string;
    const project = await request(app).post(`${API}/projects`).set(bearer(owner.token)).set("x-workspace-id", workspaceId).send({ name: "Website Delivery" });
    expect(project.status).toBe(201);

    const startAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const dueAt = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
    const milestone = await request(app).post(`${API}/projects/${project.body.data.id}/milestones`).set(bearer(owner.token)).set("x-workspace-id", workspaceId).send({
      name: "Design approved", startAt, dueAt, status: "in_progress", position: 1,
    });
    expect(milestone.status).toBe(201);

    const task = await request(app).post(`${API}/tasks`).set(bearer(owner.token)).set("x-workspace-id", workspaceId).send({
      title: "Finalize visual design", projectId: project.body.data.id, projectMilestoneId: milestone.body.data.id, estimatedMinutes: 90,
    });
    expect(task.status).toBe(201);
    expect(task.body.data.projectMilestone.id).toBe(milestone.body.data.id);

    const timeline = await request(app).get(`${API}/projects/${project.body.data.id}/timeline`).set(bearer(owner.token)).set("x-workspace-id", workspaceId);
    expect(timeline.status).toBe(200);
    expect(timeline.body.data.milestones).toEqual(expect.arrayContaining([expect.objectContaining({ id: milestone.body.data.id })]));
    expect(timeline.body.data.tasks).toEqual(expect.arrayContaining([expect.objectContaining({ id: task.body.data.id, projectMilestoneId: milestone.body.data.id })]));
    expect(timeline.body.data.summary.totalTasks).toBe(1);
  });
});
