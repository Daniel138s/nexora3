import request from "supertest";
import { describe, expect, it } from "vitest";
import { prisma } from "../../src/infrastructure/prisma.js";
import { processWorkspaceEventBatch } from "../../src/modules/workflows/workflow.worker.js";
import { API, app, bearer, signUp, useCleanDatabase } from "../helpers.js";

useCleanDatabase();

describe("workspace workflow automation", () => {
  it("executes allowlisted actions from committed task events and creates recipient inbox notifications", async () => {
    const owner = await signUp();
    const assignee = await signUp();
    await prisma.user.update({ where: { id: assignee.user.id }, data: { emailVerifiedAt: new Date() } });

    const workspaceResponse = await request(app).post(`${API}/workspaces`).set(bearer(owner.token)).send({ name: "Automation Team" });
    expect(workspaceResponse.status).toBe(201);
    const workspaceId = workspaceResponse.body.data.id as string;
    const invitation = await request(app).post(`${API}/workspaces/${workspaceId}/invitations`).set(bearer(owner.token)).send({ email: assignee.user.email, role: "member" });
    expect(invitation.status).toBe(201);
    const accepted = await request(app).post(`${API}/workspaces/invitations/accept`).set(bearer(assignee.token)).send({ token: invitation.body.data.token });
    expect(accepted.status).toBe(200);

    const workflow = await request(app).post(`${API}/workflows`).set(bearer(owner.token)).set("x-workspace-id", workspaceId).send({
      name: "Start high priority work",
      triggerEvent: "task.created",
      conditions: [{ field: "priority", operator: "equals", value: "high" }],
      actions: [
        { type: "task.set_status", status: "in_progress" },
        { type: "notification.create", audience: "assignee", title: "Your task is ready", body: "A high priority task was assigned to you." },
      ],
    });
    expect(workflow.status).toBe(201);

    const task = await request(app).post(`${API}/tasks`).set(bearer(owner.token)).set("x-workspace-id", workspaceId).send({
      title: "Prepare launch plan", priority: "high", assigneeId: assignee.user.id,
    });
    expect(task.status).toBe(201);

    const processed = await processWorkspaceEventBatch();
    expect(processed).toBeGreaterThan(0);

    const updatedTask = await request(app).get(`${API}/tasks/${task.body.data.id}`).set(bearer(assignee.token)).set("x-workspace-id", workspaceId);
    expect(updatedTask.status).toBe(200);
    expect(updatedTask.body.data.status).toBe("in_progress");

    const notifications = await request(app).get(`${API}/notifications`).set(bearer(assignee.token)).set("x-workspace-id", workspaceId);
    expect(notifications.status).toBe(200);
    expect(notifications.body.data).toEqual(expect.arrayContaining([
      expect.objectContaining({ title: "Your task is ready", type: "workflow" }),
      expect.objectContaining({ title: "You were assigned a task", type: "task_assigned" }),
    ]));

    const runs = await request(app).get(`${API}/workflows/${workflow.body.data.id}/runs`).set(bearer(owner.token)).set("x-workspace-id", workspaceId);
    expect(runs.status).toBe(200);
    expect(runs.body.data).toEqual(expect.arrayContaining([expect.objectContaining({ status: "completed" })]));
  });

  it("does not allow guests to create or manage workflows", async () => {
    const owner = await signUp();
    const guest = await signUp();
    await prisma.user.update({ where: { id: guest.user.id }, data: { emailVerifiedAt: new Date() } });
    const workspace = await request(app).post(`${API}/workspaces`).set(bearer(owner.token)).send({ name: "Read Only" });
    const workspaceId = workspace.body.data.id as string;
    const invitation = await request(app).post(`${API}/workspaces/${workspaceId}/invitations`).set(bearer(owner.token)).send({ email: guest.user.email, role: "guest" });
    await request(app).post(`${API}/workspaces/invitations/accept`).set(bearer(guest.token)).send({ token: invitation.body.data.token });
    const response = await request(app).post(`${API}/workflows`).set(bearer(guest.token)).set("x-workspace-id", workspaceId).send({
      name: "Not allowed", triggerEvent: "task.created", actions: [{ type: "notification.create", audience: "all_members", title: "Hello" }],
    });
    expect(response.status).toBe(403);
  });
});
