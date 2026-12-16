import { AppError } from "../../common/errors/app-error.js";
import { pageMeta } from "../../common/http/schemas.js";
import { prisma, type Prisma } from "../../infrastructure/prisma.js";
import type { ListMyWorkQuery } from "./my-work.schema.js";

const OPEN_STATUSES = ["todo", "in_progress"] as const;

function buildMyWorkTaskSelect(userId: string, now: Date) {
  return {
    id: true,
    workspaceId: true,
    title: true,
    description: true,
    status: true,
    priority: true,
    startAt: true,
    dueAt: true,
    estimatedMinutes: true,
    position: true,
    completedAt: true,
    createdAt: true,
    updatedAt: true,
    energyRequirement: true,
    focusRequirement: true,
    splitAllowed: true,
    projectId: true,
    assigneeId: true,
    projectMilestoneId: true,
    parentTaskId: true,
    workspace: {
      select: {
        id: true,
        name: true,
        type: true,
        members: {
          where: { userId },
          select: { role: true },
          take: 1,
        },
      },
    },
    project: { select: { id: true, name: true, color: true } },
    projectMilestone: { select: { id: true, name: true, status: true, dueAt: true } },
    assignee: { select: { id: true, name: true } },
    dependencies: {
      select: {
        dependsOn: { select: { id: true, title: true, status: true } },
      },
    },
    labels: {
      select: {
        label: { select: { id: true, name: true, color: true } },
      },
    },
    blocks: {
      where: { userId, status: "planned", endsAt: { gt: now } },
      orderBy: { startsAt: "asc" },
      take: 3,
      select: { id: true, startsAt: true, endsAt: true, status: true },
    },
    _count: { select: { comments: true, subtasks: true } },
  } as const satisfies Prisma.TaskSelect;
}

type MyWorkTaskRecord = Prisma.TaskGetPayload<{
  select: ReturnType<typeof buildMyWorkTaskSelect>;
}>;

type Membership = {
  workspaceId: string;
  role: "owner" | "admin" | "member" | "guest";
  workspace: {
    id: string;
    name: string;
    type: "personal" | "team";
    ownerId: string;
  };
};

async function getMemberships(userId: string): Promise<Membership[]> {
  return prisma.workspaceMember.findMany({
    where: { userId },
    select: {
      workspaceId: true,
      role: true,
      workspace: {
        select: { id: true, name: true, type: true, ownerId: true },
      },
    },
    orderBy: [{ joinedAt: "asc" }, { workspaceId: "asc" }],
  });
}

function resolveScope(
  userId: string,
  memberships: Membership[],
  query: Pick<ListMyWorkQuery, "source" | "workspaceId">,
) {
  const membershipById = new Map(memberships.map((membership) => [membership.workspaceId, membership]));
  if (query.workspaceId && !membershipById.has(query.workspaceId)) {
    // Do not distinguish a missing workspace from a workspace the caller cannot access.
    throw AppError.notFound("Workspace");
  }

  let selected = memberships;
  if (query.workspaceId) selected = selected.filter((item) => item.workspaceId === query.workspaceId);
  if (query.source) selected = selected.filter((item) => item.workspace.type === query.source);

  const personalWorkspaceIds = selected
    .filter((item) => item.workspace.type === "personal" && item.workspace.ownerId === userId)
    .map((item) => item.workspaceId);
  const teamWorkspaceIds = selected
    .filter((item) => item.workspace.type === "team")
    .map((item) => item.workspaceId);

  return { personalWorkspaceIds, teamWorkspaceIds };
}

function buildScopeWhere(
  userId: string,
  personalWorkspaceIds: string[],
  teamWorkspaceIds: string[],
): Prisma.TaskWhereInput | null {
  const clauses: Prisma.TaskWhereInput[] = [];

  if (personalWorkspaceIds.length > 0) {
    clauses.push({
      workspaceId: { in: personalWorkspaceIds },
      userId,
      workspace: {
        is: {
          ownerId: userId,
          type: "personal",
          members: { some: { userId } },
        },
      },
    });
  }

  if (teamWorkspaceIds.length > 0) {
    clauses.push({
      workspaceId: { in: teamWorkspaceIds },
      assigneeId: userId,
      workspace: {
        is: {
          type: "team",
          members: { some: { userId } },
        },
      },
    });
  }

  if (clauses.length === 0) return null;
  return { OR: clauses };
}

function buildTaskWhere(
  scopeWhere: Prisma.TaskWhereInput,
  query: ListMyWorkQuery,
  now: Date,
): Prisma.TaskWhereInput {
  const and: Prisma.TaskWhereInput[] = [scopeWhere];

  if (query.status === "open") and.push({ status: { in: [...OPEN_STATUSES] } });
  else if (query.status !== "all") and.push({ status: query.status });

  if (query.projectId) and.push({ projectId: query.projectId });
  if (query.priority) and.push({ priority: query.priority });
  if (query.q) {
    and.push({
      OR: [
        { title: { contains: query.q, mode: "insensitive" } },
        { description: { contains: query.q, mode: "insensitive" } },
      ],
    });
  }

  const dueAt: Prisma.DateTimeNullableFilter = {};
  if (query.dueAfter) dueAt.gte = query.dueAfter;
  if (query.dueBefore) dueAt.lte = query.dueBefore;
  if (query.overdue) dueAt.lt = now;
  if (Object.keys(dueAt).length > 0) and.push({ dueAt });

  return { AND: and };
}

function taskOrderBy(query: ListMyWorkQuery): Prisma.TaskOrderByWithRelationInput[] {
  const primary: Prisma.TaskOrderByWithRelationInput =
    query.sort === "dueAt"
      ? { dueAt: { sort: query.order, nulls: "last" } }
      : { [query.sort]: query.order };

  return [primary, { position: "asc" }, { id: "asc" }];
}

function toMyWorkItem(task: MyWorkTaskRecord) {
  const membership = task.workspace.members[0];
  const role = membership?.role ?? "guest";
  const source = task.workspace.type === "personal" ? "personal" as const : "team" as const;
  const dependencies = task.dependencies.map((dependency) => dependency.dependsOn);
  const upcomingBlocks = task.blocks;

  return {
    id: task.id,
    workspaceId: task.workspaceId,
    assigneeId: task.assigneeId,
    title: task.title,
    description: task.description,
    status: task.status,
    priority: task.priority,
    startAt: task.startAt,
    dueAt: task.dueAt,
    estimatedMinutes: task.estimatedMinutes,
    position: task.position,
    completedAt: task.completedAt,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    energyRequirement: task.energyRequirement,
    focusRequirement: task.focusRequirement,
    splitAllowed: task.splitAllowed,
    projectId: task.projectId,
    projectMilestoneId: task.projectMilestoneId,
    parentTaskId: task.parentTaskId,
    source,
    workspace: {
      id: task.workspace.id,
      name: task.workspace.name,
      type: task.workspace.type,
      role,
    },
    project: task.project,
    projectMilestone: task.projectMilestone,
    assignee: task.assignee,
    dependencies,
    dependencyState: dependencies.some((dependency) => dependency.status !== "done")
      ? "blocked" as const
      : "ready" as const,
    labels: task.labels.map((entry) => entry.label),
    upcomingBlocks,
    scheduledState: upcomingBlocks.length > 0 ? "scheduled" as const : "unscheduled" as const,
    counts: task._count,
    permissions: {
      canView: true as const,
      canEdit: role !== "guest",
      canComplete: role !== "guest",
      canSchedule: role !== "guest",
    },
  };
}

export async function listMyWorkItems(userId: string, query: ListMyWorkQuery, now = new Date()) {
  const memberships = await getMemberships(userId);
  const { personalWorkspaceIds, teamWorkspaceIds } = resolveScope(userId, memberships, query);
  const scopeWhere = buildScopeWhere(userId, personalWorkspaceIds, teamWorkspaceIds);

  if (!scopeWhere) {
    return { items: [], meta: pageMeta(0, query) };
  }

  const where = buildTaskWhere(scopeWhere, query, now);
  const select = buildMyWorkTaskSelect(userId, now);
  const [tasks, total] = await prisma.$transaction([
    prisma.task.findMany({
      where,
      select,
      orderBy: taskOrderBy(query),
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.task.count({ where }),
  ]);

  return {
    items: tasks.map(toMyWorkItem),
    meta: pageMeta(total, query),
  };
}

/** User-wide calendar feed: every schedule block owned by the user plus events from all active calendar connections. */
export async function listMyWorkCalendar(
  userId: string,
  query: { from: Date; to: Date; limit?: number },
) {
  const limit = Math.max(1, Math.min(60, Math.floor(query.limit ?? 40)));
  const [blocks, events] = await Promise.all([
    prisma.scheduleBlock.findMany({
      where: {
        userId,
        startsAt: { lt: query.to },
        endsAt: { gt: query.from },
        status: { in: ["planned", "completed"] },
      },
      orderBy: [{ startsAt: "asc" }, { id: "asc" }],
      take: limit + 1,
      select: {
        id: true,
        title: true,
        startsAt: true,
        endsAt: true,
        status: true,
        workspace: { select: { id: true, name: true, type: true } },
        task: { select: { id: true, title: true, status: true } },
      },
    }),
    prisma.calendarExternalEvent.findMany({
      where: {
        connection: { userId, status: "active" },
        status: { not: "cancelled" },
        startAt: { lt: query.to },
        endAt: { gt: query.from },
      },
      orderBy: [{ startAt: "asc" }, { id: "asc" }],
      take: limit + 1,
      select: {
        id: true,
        title: true,
        startAt: true,
        endAt: true,
        status: true,
        isAllDay: true,
        location: true,
        providerEventId: true,
        calendarId: true,
        connection: {
          select: {
            provider: true,
            providerAccountId: true,
            workspace: { select: { id: true, name: true, type: true } },
          },
        },
      },
    }),
  ]);

  const eventByProviderKey = new Map<string, (typeof events)[number]>(events.map((event): [string, (typeof events)[number]] => [
    `${event.connection.provider}:${event.connection.providerAccountId}:${event.calendarId}:${event.providerEventId}`,
    event,
  ]));
  const deduplicatedEvents = [...eventByProviderKey.values()];
  const items = [
    ...blocks.map((block) => ({
      kind: "schedule_block" as const,
      id: block.id,
      title: block.title,
      startsAt: block.startsAt.toISOString(),
      endsAt: block.endsAt.toISOString(),
      status: block.status,
      workspace: block.workspace,
      task: block.task,
    })),
    ...deduplicatedEvents.map((event) => ({
      kind: "external_event" as const,
      id: event.id,
      title: event.title,
      startsAt: event.startAt.toISOString(),
      endsAt: event.endAt.toISOString(),
      status: event.status,
      isAllDay: event.isAllDay,
      location: event.location,
      provider: event.connection.provider,
      workspace: event.connection.workspace,
    })),
  ].sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.id.localeCompare(b.id));

  return {
    items: items.slice(0, limit),
    sampleMayBeTruncated: blocks.length + deduplicatedEvents.length > limit,
  };
}

export async function getMyWorkOverview(userId: string, now = new Date()) {
  const memberships = await getMemberships(userId);
  const { personalWorkspaceIds, teamWorkspaceIds } = resolveScope(userId, memberships, {});
  const scopeWhere = buildScopeWhere(userId, personalWorkspaceIds, teamWorkspaceIds);

  if (!scopeWhere) {
    return {
      workspaces: { personal: 0, team: 0, total: 0 },
      tasks: { open: 0, personalOpen: 0, teamOpen: 0, overdue: 0, dueNext7Days: 0, estimatedMinutes: 0 },
    };
  }

  const openWhere: Prisma.TaskWhereInput = {
    AND: [scopeWhere, { status: { in: [...OPEN_STATUSES] } }],
  };
  const weekEnd = new Date(now.getTime() + 7 * 86_400_000);
  const [open, personalOpen, teamOpen, overdue, dueNext7Days, estimate] = await Promise.all([
    prisma.task.count({ where: openWhere }),
    personalWorkspaceIds.length > 0
      ? prisma.task.count({ where: { AND: [scopeWhere, { workspaceId: { in: personalWorkspaceIds } }, { status: { in: [...OPEN_STATUSES] } }] } })
      : Promise.resolve(0),
    teamWorkspaceIds.length > 0
      ? prisma.task.count({ where: { AND: [scopeWhere, { workspaceId: { in: teamWorkspaceIds } }, { status: { in: [...OPEN_STATUSES] } }] } })
      : Promise.resolve(0),
    prisma.task.count({ where: { AND: [openWhere, { dueAt: { lt: now } }] } }),
    prisma.task.count({ where: { AND: [openWhere, { dueAt: { gte: now, lte: weekEnd } }] } }),
    prisma.task.aggregate({ where: openWhere, _sum: { estimatedMinutes: true } }),
  ]);

  return {
    workspaces: {
      personal: personalWorkspaceIds.length,
      team: teamWorkspaceIds.length,
      total: personalWorkspaceIds.length + teamWorkspaceIds.length,
    },
    tasks: {
      open,
      personalOpen,
      teamOpen,
      overdue,
      dueNext7Days,
      estimatedMinutes: estimate._sum.estimatedMinutes ?? 0,
    },
  };
}
