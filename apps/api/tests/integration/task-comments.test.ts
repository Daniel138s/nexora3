import request from "supertest";
import { describe, expect, it } from "vitest";
import { prisma } from "../../src/infrastructure/prisma.js";
import { API, app, bearer, signUp, useCleanDatabase } from "../helpers.js";

useCleanDatabase();

describe("task comment permissions", () => {
  it("keeps guests read-only even for comments they authored before being downgraded", async () => {
    const owner = await signUp();
    const member = await signUp();
    await prisma.user.update({ where: { id: member.user.id }, data: { emailVerifiedAt: new Date() } });

    const workspace = await request(app)
      .post(`${API}/workspaces`)
      .set(bearer(owner.token))
      .send({ name: "Comment permissions" });
    expect(workspace.status).toBe(201);
    const workspaceId = workspace.body.data.id as string;

    const invitation = await request(app)
      .post(`${API}/workspaces/${workspaceId}/invitations`)
      .set(bearer(owner.token))
      .send({ email: member.user.email, role: "member" });
    expect(invitation.status).toBe(201);
    const accepted = await request(app)
      .post(`${API}/workspaces/invitations/accept`)
      .set(bearer(member.token))
      .send({ token: invitation.body.data.token });
    expect(accepted.status).toBe(200);

    const task = await request(app)
      .post(`${API}/tasks`)
      .set(bearer(owner.token))
      .set("x-workspace-id", workspaceId)
      .send({ title: "Review access policy", assigneeId: member.user.id });
    expect(task.status).toBe(201);
    const taskId = task.body.data.id as string;

    const ownComment = await request(app)
      .post(`${API}/tasks/${taskId}/comments`)
      .set(bearer(member.token))
      .set("x-workspace-id", workspaceId)
      .send({ body: "Original member comment" });
    expect(ownComment.status).toBe(201);

    const otherComment = await request(app)
      .post(`${API}/tasks/${taskId}/comments`)
      .set(bearer(owner.token))
      .set("x-workspace-id", workspaceId)
      .send({ body: "Owner comment" });
    expect(otherComment.status).toBe(201);

    await prisma.workspaceMember.update({
      where: { workspaceId_userId: { workspaceId, userId: member.user.id } },
      data: { role: "guest" },
    });

    const updateOwn = await request(app)
      .patch(`${API}/tasks/${taskId}/comments/${ownComment.body.data.id}`)
      .set(bearer(member.token))
      .set("x-workspace-id", workspaceId)
      .send({ body: "Edited as guest" });
    expect(updateOwn.status).toBe(403);

    const deleteOwn = await request(app)
      .delete(`${API}/tasks/${taskId}/comments/${ownComment.body.data.id}`)
      .set(bearer(member.token))
      .set("x-workspace-id", workspaceId);
    expect(deleteOwn.status).toBe(403);

    const updateOther = await request(app)
      .patch(`${API}/tasks/${taskId}/comments/${otherComment.body.data.id}`)
      .set(bearer(member.token))
      .set("x-workspace-id", workspaceId)
      .send({ body: "Edited another person's comment" });
    expect(updateOther.status).toBe(403);

    const deleteOther = await request(app)
      .delete(`${API}/tasks/${taskId}/comments/${otherComment.body.data.id}`)
      .set(bearer(member.token))
      .set("x-workspace-id", workspaceId);
    expect(deleteOther.status).toBe(403);

    expect(await prisma.taskComment.count({ where: { taskId } })).toBe(2);
  });
});
