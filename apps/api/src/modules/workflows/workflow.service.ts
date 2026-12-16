import { AppError } from "../../common/errors/app-error.js";
import { pageMeta } from "../../common/http/schemas.js";
import { prisma, type Prisma } from "../../infrastructure/prisma.js";
import { canManageWorkspace, getWorkspaceAccess } from "../workspaces/workspace-access.js";
import { workflowConfigurationSchema, type CreateWorkflowInput, type UpdateWorkflowInput } from "./workflow.schema.js";

function assertWorkflowAdmin(role: "owner" | "admin" | "member" | "guest") {
  if (!canManageWorkspace(role)) throw new AppError("Only workspace owners and admins can manage automations", 403, { code: "WORKFLOW_FORBIDDEN" });
}

export async function listWorkflows(userId: string, workspaceId: string, query: { page: number; pageSize: number; enabled?: boolean }) {
  await getWorkspaceAccess(userId, workspaceId);
  const where = { workspaceId, ...(query.enabled !== undefined ? { isEnabled: query.enabled } : {}) };
  const [items, total] = await prisma.$transaction([
    prisma.workflow.findMany({
      where,
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      include: { _count: { select: { runs: true } }, createdBy: { select: { id: true, name: true } } },
    }),
    prisma.workflow.count({ where }),
  ]);
  return { items, meta: pageMeta(total, query) };
}

export async function createWorkflow(userId: string, workspaceId: string, input: CreateWorkflowInput) {
  const access = await getWorkspaceAccess(userId, workspaceId);
  assertWorkflowAdmin(access.role);
  return prisma.$transaction(async (tx) => {
    const workflow = await tx.workflow.create({
      data: {
        workspaceId,
        createdById: userId,
        name: input.name,
        ...(input.description !== undefined ? { description: input.description } : {}),
        triggerEvent: input.triggerEvent,
        conditions: input.conditions,
        actions: input.actions,
        isEnabled: input.isEnabled,
      },
    });
    await tx.workspaceActivity.create({
      data: { workspaceId, actorId: userId, action: "workflow.created", entityType: "workflow", entityId: workflow.id },
    });
    return workflow;
  });
}

export async function updateWorkflow(userId: string, workspaceId: string, workflowId: string, input: UpdateWorkflowInput) {
  const access = await getWorkspaceAccess(userId, workspaceId);
  assertWorkflowAdmin(access.role);
  const existing = await prisma.workflow.findFirst({ where: { id: workflowId, workspaceId }, select: { id: true, triggerEvent: true, actions: true } });
  if (!existing) throw AppError.notFound("Workflow");
  const configuration = workflowConfigurationSchema.safeParse({
    triggerEvent: input.triggerEvent ?? existing.triggerEvent,
    actions: input.actions ?? existing.actions,
  });
  if (!configuration.success) throw AppError.badRequest("Workflow trigger and actions are incompatible", configuration.error.issues.map((issue) => ({ field: issue.path.map(String).join("."), message: issue.message })));
  const data: Prisma.WorkflowUpdateInput = {
    ...(input.name !== undefined ? { name: input.name } : {}),
    ...(input.description !== undefined ? { description: input.description } : {}),
    ...(input.triggerEvent !== undefined ? { triggerEvent: input.triggerEvent } : {}),
    ...(input.conditions !== undefined ? { conditions: input.conditions as Prisma.InputJsonValue } : {}),
    ...(input.actions !== undefined ? { actions: input.actions as Prisma.InputJsonValue } : {}),
    ...(input.isEnabled !== undefined ? { isEnabled: input.isEnabled } : {}),
  };
  return prisma.$transaction(async (tx) => {
    const updated = await tx.workflow.update({ where: { id: workflowId }, data });
    await tx.workspaceActivity.create({
      data: { workspaceId, actorId: userId, action: "workflow.updated", entityType: "workflow", entityId: workflowId, metadata: { fields: Object.keys(input) } },
    });
    return updated;
  });
}

export async function deleteWorkflow(userId: string, workspaceId: string, workflowId: string) {
  const access = await getWorkspaceAccess(userId, workspaceId);
  assertWorkflowAdmin(access.role);
  await prisma.$transaction(async (tx) => {
    const workflow = await tx.workflow.findFirst({ where: { id: workflowId, workspaceId }, select: { id: true } });
    if (!workflow) throw AppError.notFound("Workflow");
    await tx.workflow.delete({ where: { id: workflowId } });
    await tx.workspaceActivity.create({ data: { workspaceId, actorId: userId, action: "workflow.deleted", entityType: "workflow", entityId: workflowId } });
  });
}

export async function listWorkflowRuns(userId: string, workspaceId: string, workflowId: string, query: { page: number; pageSize: number }) {
  const access = await getWorkspaceAccess(userId, workspaceId);
  assertWorkflowAdmin(access.role);
  const workflow = await prisma.workflow.findFirst({ where: { id: workflowId, workspaceId }, select: { id: true } });
  if (!workflow) throw AppError.notFound("Workflow");
  const where = { workspaceId, workflowId };
  const [items, total] = await prisma.$transaction([
    prisma.workflowRun.findMany({ where, orderBy: { createdAt: "desc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
    prisma.workflowRun.count({ where }),
  ]);
  return { items, meta: pageMeta(total, query) };
}
