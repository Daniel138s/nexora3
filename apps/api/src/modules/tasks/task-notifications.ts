import type { Prisma } from "../../infrastructure/prisma.js";

function jsonValue(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value ?? null)) as Prisma.InputJsonValue;
}

/** Creates a recipient-only inbox notification; actor is nulled if they have since left the workspace. */
export async function notifyTaskAssignee(
  tx: Prisma.TransactionClient,
  input: {
    workspaceId: string;
    actorId: string | null;
    recipientId: string | null;
    taskId: string;
    taskTitle: string;
    projectId?: string | null;
    type: "task_assigned" | "task_reassigned";
  },
) {
  if (!input.recipientId || input.recipientId === input.actorId) return;
  const recipient = await tx.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId: input.workspaceId, userId: input.recipientId } },
    select: { userId: true },
  });
  if (!recipient) return;
  const actor = input.actorId ? await tx.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId: input.workspaceId, userId: input.actorId } },
    select: { userId: true },
  }) : null;
  await tx.workspaceNotification.create({
    data: {
      workspaceId: input.workspaceId,
      recipientId: recipient.userId,
      actorId: actor?.userId ?? null,
      type: input.type,
      title: input.type === "task_assigned" ? "You were assigned a task" : "A task was reassigned to you",
      body: input.taskTitle,
      data: jsonValue({ taskId: input.taskId, projectId: input.projectId ?? null }),
    },
  });
}
