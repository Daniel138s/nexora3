import { describe, expect, it, vi } from "vitest";
import { enqueueScheduleTrigger } from "../../src/modules/schedule/schedule-trigger.service.js";

type MockTransaction = {
  scheduleTrigger: {
    findFirst: ReturnType<typeof vi.fn>;
    create: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
  };
};

function transaction(overrides: Record<string, unknown> = {}): MockTransaction {
  return {
    scheduleTrigger: {
      findFirst: vi.fn(async () => null),
      create: vi.fn(async (args: { data: Record<string, unknown> }) => ({ id: "trigger-1", ...args.data })),
      update: vi.fn(async (args: { where: { id: string }; data: Record<string, unknown> }) => ({ id: args.where.id, ...args.data })),
      ...overrides,
    },
  } as unknown as MockTransaction;
}

const base = {
  userId: "user-1",
  workspaceId: "workspace-1",
  type: "task_updated" as const,
};

describe("enqueueScheduleTrigger", () => {
  it("creates a trigger through the caller's transaction", async () => {
    const tx = transaction();
    const created = await enqueueScheduleTrigger(tx as never, { ...base, payload: { taskId: "task-1" } });
    expect(tx.scheduleTrigger.create).toHaveBeenCalledOnce();
    expect(created).toMatchObject({ id: "trigger-1", userId: base.userId, workspaceId: base.workspaceId, payload: { taskId: "task-1" } });
  });

  it("coalesces a recent pending trigger and retains its scope and payload events", async () => {
    const start = new Date("2026-12-16T10:00:00.000Z");
    const end = new Date("2026-12-16T11:00:00.000Z");
    const tx = transaction({
      findFirst: vi.fn(async () => ({
        id: "trigger-existing",
        userId: base.userId,
        workspaceId: base.workspaceId,
        type: base.type,
        createdAt: new Date(),
        processedAt: null,
        scopeStart: start,
        scopeEnd: end,
        payload: { taskId: "task-1" },
      })),
    });

    await enqueueScheduleTrigger(tx as never, {
      ...base,
      scopeStart: new Date(start.getTime() - 5 * 60_000),
      scopeEnd: new Date(end.getTime() + 10 * 60_000),
      payload: { taskId: "task-2", changedFields: ["dueAt"] },
    });

    expect(tx.scheduleTrigger.create).not.toHaveBeenCalled();
    const call = tx.scheduleTrigger.update.mock.calls[0]?.[0];
    expect(call).toBeDefined();
    expect(call.data.scopeStart).toEqual(new Date(start.getTime() - 5 * 60_000));
    expect(call.data.scopeEnd).toEqual(new Date(end.getTime() + 10 * 60_000));
    expect(call.data.payload).toMatchObject({
      taskId: "task-2",
      changedFields: ["dueAt"],
      coalescedCount: 2,
      events: [{ taskId: "task-1" }, { taskId: "task-2", changedFields: ["dueAt"] }],
    });
  });
});
