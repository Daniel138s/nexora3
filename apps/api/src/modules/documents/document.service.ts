import { AppError } from "../../common/errors/app-error.js";
import { pageMeta } from "../../common/http/schemas.js";
import { prisma, type Prisma } from "../../infrastructure/prisma.js";
import { getWorkspaceAccess } from "../workspaces/workspace-access.js";
import type { CreateDocumentInput, ListDocumentsQuery, UpdateDocumentInput } from "./document.schema.js";

const MAX_CONTENT_BYTES = 500_000;

function asInputJson(value: unknown): Prisma.InputJsonValue {
  const encoded = JSON.stringify(value ?? {});
  if (Buffer.byteLength(encoded, "utf8") > MAX_CONTENT_BYTES) {
    throw new AppError("Document content is too large (maximum 500 KB)", 413, { code: "DOCUMENT_TOO_LARGE" });
  }
  return JSON.parse(encoded) as Prisma.InputJsonValue;
}

function assertCanWrite(role: "owner" | "admin" | "member" | "guest") {
  if (role === "guest") throw new AppError("Guests have read-only access to documents", 403, { code: "WORKSPACE_FORBIDDEN" });
}

export async function listDocuments(userId: string, workspaceId: string, query: ListDocumentsQuery) {
  await getWorkspaceAccess(userId, workspaceId);
  const where: Prisma.WorkspaceDocumentWhereInput = {
    workspaceId,
    isArchived: query.archived,
    ...(query.q ? { title: { contains: query.q, mode: "insensitive" } } : {}),
  };
  const [items, total] = await prisma.$transaction([
    prisma.workspaceDocument.findMany({
      where,
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      select: {
        id: true,
        title: true,
        isArchived: true,
        createdAt: true,
        updatedAt: true,
        createdBy: { select: { id: true, name: true } },
        updatedBy: { select: { id: true, name: true } },
      },
    }),
    prisma.workspaceDocument.count({ where }),
  ]);
  return { items, meta: pageMeta(total, query) };
}

export async function createDocument(userId: string, workspaceId: string, input: CreateDocumentInput) {
  const access = await getWorkspaceAccess(userId, workspaceId);
  assertCanWrite(access.role);
  const content = asInputJson(input.content);
  return prisma.$transaction(async (tx) => {
    const document = await tx.workspaceDocument.create({
      data: {
        workspaceId,
        createdById: userId,
        updatedById: userId,
        title: input.title,
        content,
      },
    });
    await tx.documentRevision.create({
      data: { documentId: document.id, authorId: userId, title: document.title, content },
    });
    await tx.workspaceActivity.create({
      data: { workspaceId, actorId: userId, action: "document.created", entityType: "document", entityId: document.id },
    });
    return document;
  });
}

export async function getDocument(userId: string, workspaceId: string, documentId: string) {
  await getWorkspaceAccess(userId, workspaceId);
  const document = await prisma.workspaceDocument.findFirst({
    where: { id: documentId, workspaceId },
    include: {
      createdBy: { select: { id: true, name: true } },
      updatedBy: { select: { id: true, name: true } },
      _count: { select: { revisions: true } },
    },
  });
  if (!document) throw AppError.notFound("Document");
  return document;
}

export async function updateDocument(userId: string, workspaceId: string, documentId: string, input: UpdateDocumentInput) {
  const access = await getWorkspaceAccess(userId, workspaceId);
  assertCanWrite(access.role);
  const current = await prisma.workspaceDocument.findFirst({ where: { id: documentId, workspaceId } });
  if (!current) throw AppError.notFound("Document");
  const nextTitle = input.title ?? current.title;
  const nextContent = input.content !== undefined ? asInputJson(input.content) : current.content as Prisma.InputJsonValue;

  return prisma.$transaction(async (tx) => {
    const updated = await tx.workspaceDocument.update({
      where: { id: documentId },
      data: {
        updatedById: userId,
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.content !== undefined ? { content: nextContent } : {}),
        ...(input.isArchived !== undefined ? { isArchived: input.isArchived } : {}),
      },
    });
    if (input.title !== undefined || input.content !== undefined) {
      await tx.documentRevision.create({
        data: { documentId, authorId: userId, title: nextTitle, content: nextContent },
      });
    }
    await tx.workspaceActivity.create({
      data: {
        workspaceId,
        actorId: userId,
        action: input.isArchived === true ? "document.archived" : input.isArchived === false ? "document.restored" : "document.updated",
        entityType: "document",
        entityId: documentId,
        metadata: { fields: Object.keys(input) },
      },
    });
    return updated;
  });
}

export async function listDocumentRevisions(userId: string, workspaceId: string, documentId: string, query: { page: number; pageSize: number }) {
  await getWorkspaceAccess(userId, workspaceId);
  const document = await prisma.workspaceDocument.findFirst({ where: { id: documentId, workspaceId }, select: { id: true } });
  if (!document) throw AppError.notFound("Document");
  const where = { documentId };
  const [items, total] = await prisma.$transaction([
    prisma.documentRevision.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      include: { author: { select: { id: true, name: true } } },
    }),
    prisma.documentRevision.count({ where }),
  ]);
  return { items, meta: pageMeta(total, query) };
}
