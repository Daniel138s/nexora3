import { prisma } from "../../infrastructure/prisma.js";
import { getWorkspaceAccess } from "../workspaces/workspace-access.js";
import type { WorkspaceSearchQuery } from "./search.schema.js";

export async function searchWorkspace(userId: string, workspaceId: string, query: WorkspaceSearchQuery) {
  await getWorkspaceAccess(userId, workspaceId);
  const term = query.q;
  const take = query.limit;
  const [tasks, projects, documents, members] = await Promise.all([
    prisma.task.findMany({
      where: { workspaceId, OR: [{ title: { contains: term, mode: "insensitive" } }, { description: { contains: term, mode: "insensitive" } }] },
      take,
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      select: { id: true, title: true, status: true, priority: true, dueAt: true, project: { select: { id: true, name: true } }, assignee: { select: { id: true, name: true } } },
    }),
    prisma.project.findMany({
      where: { workspaceId, OR: [{ name: { contains: term, mode: "insensitive" } }, { description: { contains: term, mode: "insensitive" } }] },
      take,
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      select: { id: true, name: true, status: true, priority: true, dueAt: true, owner: { select: { id: true, name: true } } },
    }),
    prisma.workspaceDocument.findMany({
      where: { workspaceId, isArchived: false, title: { contains: term, mode: "insensitive" } },
      take,
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      select: { id: true, title: true, updatedAt: true },
    }),
    prisma.workspaceMember.findMany({
      where: { workspaceId, user: { OR: [{ name: { contains: term, mode: "insensitive" } }, { email: { contains: term, mode: "insensitive" } }] } },
      take,
      orderBy: { joinedAt: "asc" },
      select: { role: true, user: { select: { id: true, name: true, email: true } } },
    }),
  ]);
  return {
    query: term,
    results: {
      tasks,
      projects,
      documents,
      members: members.map(({ user, role }) => ({ ...user, role })),
    },
    counts: { tasks: tasks.length, projects: projects.length, documents: documents.length, members: members.length },
  };
}
