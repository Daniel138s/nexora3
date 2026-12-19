import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { classifySemanticIntent } from "../../src/modules/ai/semantic-intent.js";

const mocks = vi.hoisted(() => ({
  tools: {} as Record<string, unknown>,
  findAction: vi.fn(),
  loggerInfo: vi.fn(),
}));

vi.mock("../../src/modules/ai/ai.tools.js", () => ({
  getTool: (name: string) => mocks.tools[name],
}));
vi.mock("../../src/infrastructure/prisma.js", () => ({
  prisma: { aiPendingAction: { findFirst: mocks.findAction } },
}));
vi.mock("../../src/infrastructure/logger.js", () => ({
  logger: { info: mocks.loggerInfo },
}));

import { executeAiTool, executeApprovedAiAction } from "../../src/modules/ai/tool-executor.js";

function registeredTool(input: {
  name: string;
  mode: "read" | "write";
  dispatch: "query" | "draft" | "approval_write";
  effects: string[];
  prefetch?: boolean;
  approval?: "none" | "review" | "required";
  execute?: ReturnType<typeof vi.fn>;
}) {
  return {
    name: input.name,
    mode: input.mode,
    policy: {
      dispatch: input.dispatch,
      effects: input.effects,
      prefetch: input.prefetch ?? false,
      approval: input.approval ?? (input.dispatch === "approval_write" ? "required" : input.dispatch === "draft" ? "review" : "none"),
    },
    schema: z.object({ title: z.string().min(1) }).strict(),
    summarize: (args: { title: string }) => `Create ${args.title}`,
    execute: input.execute ?? vi.fn(async (_userId: string, args: unknown) => args),
  };
}

const authorizedCreateContext = {
  source: "chat" as const,
  userId: "user-1",
  workspaceId: "workspace-1",
  authorization: {
    intent: classifySemanticIntent("Create a task called Release notes"),
    requestText: "Create a task called Release notes",
    blockedByUserRestriction: false,
  },
};

beforeEach(() => {
  mocks.tools = {};
  mocks.findAction.mockReset();
  mocks.loggerInfo.mockReset();
});

describe("unified AI tool executor", () => {
  it("fails closed for unknown tools and malformed policies", async () => {
    expect(await executeAiTool({ toolName: "arbitrary", input: {}, context: { source: "chat", userId: "user-1" } }))
      .toMatchObject({ status: "denied", code: "TOOL_NOT_FOUND" });
    mocks.tools.bad_policy = { ...registeredTool({ name: "bad_policy", mode: "read", dispatch: "query", effects: ["query"] }), policy: undefined };
    expect(await executeAiTool({ toolName: "bad_policy", input: { title: "x" }, context: { source: "chat", userId: "user-1" } }))
      .toMatchObject({ status: "denied", code: "TOOL_UNAVAILABLE" });
  });

  it("validates query input, invokes the handler once, and emits safe telemetry", async () => {
    const execute = vi.fn(async (_userId: string, args: unknown) => ({ items: args }));
    mocks.tools.list_tasks = registeredTool({ name: "list_tasks", mode: "read", dispatch: "query", effects: ["query"], prefetch: true, execute });
    const signal = new AbortController().signal;
    const result = await executeAiTool({ toolName: "list_tasks", input: { title: "My tasks" }, context: { source: "chat", userId: "user-1", requestId: "req-1", signal } });
    expect(result).toMatchObject({ status: "success", data: { items: { title: "My tasks" } } });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute).toHaveBeenCalledWith("user-1", { title: "My tasks" }, undefined, undefined, signal);
    expect(mocks.loggerInfo).toHaveBeenCalledWith(expect.objectContaining({ event: "ai.tool.execution", toolName: "list_tasks", source: "chat", requestId: "req-1", outcome: "success" }), expect.any(String));
    expect(JSON.stringify(mocks.loggerInfo.mock.calls)).not.toContain("My tasks");
  });

  it("rejects malformed input before execution", async () => {
    const execute = vi.fn();
    mocks.tools.list_tasks = registeredTool({ name: "list_tasks", mode: "read", dispatch: "query", effects: ["query"], execute });
    expect(await executeAiTool({ toolName: "list_tasks", input: { title: "" }, context: { source: "chat", userId: "user-1" } }))
      .toMatchObject({ status: "invalid_input" });
    expect(execute).not.toHaveBeenCalled();
  });

  it("blocks unsafe tools in Prefetch before dispatch even if manually requested", async () => {
    const execute = vi.fn();
    mocks.tools.create_task = registeredTool({ name: "create_task", mode: "write", dispatch: "approval_write", effects: ["task_mutation"], execute });
    const result = await executeAiTool({ toolName: "create_task", input: { title: "x" }, context: { source: "prefetch", userId: "user-1" } });
    expect(result).toMatchObject({ status: "denied", code: "PREFETCH_POLICY_DENIED" });
    expect(execute).not.toHaveBeenCalled();
  });

  it("returns approval_required for a matching user intent without invoking a mutation", async () => {
    const execute = vi.fn();
    mocks.tools.create_task = registeredTool({ name: "create_task", mode: "write", dispatch: "approval_write", effects: ["task_mutation"], execute });
    const result = await executeAiTool({ toolName: "create_task", input: { title: "Release notes" }, context: authorizedCreateContext });
    expect(result).toMatchObject({ status: "approval_required", toolName: "create_task", validatedArgs: { title: "Release notes" } });
    expect(execute).not.toHaveBeenCalled();
  });

  it("blocks explicitly restricted external effects before mutation dispatch", async () => {
    const execute = vi.fn();
    mocks.tools.create_task = registeredTool({ name: "create_task", mode: "write", dispatch: "approval_write", effects: ["external_effect"], execute });
    const result = await executeAiTool({
      toolName: "create_task",
      input: { title: "Release notes" },
      context: { ...authorizedCreateContext, restrictions: { noExternalEffects: true } },
    });
    expect(result).toMatchObject({ status: "denied", code: "RESTRICTED_OPERATION" });
    expect(execute).not.toHaveBeenCalled();
  });

  it("enforces read-only restrictions against persistent drafts", async () => {
    const execute = vi.fn();
    mocks.tools.propose_schedule = registeredTool({
      name: "propose_schedule", mode: "read", dispatch: "draft", effects: ["query", "draft_persistence"], execute,
    });
    const result = await executeAiTool({
      toolName: "propose_schedule",
      input: { title: "Week" },
      context: { ...authorizedCreateContext, restrictions: { readOnly: true } },
    });
    expect(result).toMatchObject({ status: "denied", code: "RESTRICTED_OPERATION" });
    expect(execute).not.toHaveBeenCalled();
  });

  it("authorizes only the matching schedule draft and keeps it out of Prefetch", async () => {
    const execute = vi.fn(async (_userId: string, args: unknown) => ({ draft: args }));
    mocks.tools.propose_schedule = registeredTool({
      name: "propose_schedule", mode: "read", dispatch: "draft", effects: ["query", "draft_persistence"], execute,
    });
    const rescheduleExecute = vi.fn();
    mocks.tools.propose_reschedule = registeredTool({
      name: "propose_reschedule", mode: "read", dispatch: "draft", effects: ["query", "draft_persistence"], execute: rescheduleExecute,
    });
    const planningAuthorization = {
      intent: classifySemanticIntent("Plan my day tomorrow"),
      requestText: "Plan my day tomorrow",
      blockedByUserRestriction: false,
    };
    const authorized = await executeAiTool({
      toolName: "propose_schedule",
      input: { title: "Tomorrow" },
      context: { source: "chat", userId: "user-1", workspaceId: "workspace-1", authorization: planningAuthorization },
    });
    expect(authorized).toMatchObject({ status: "success", toolName: "propose_schedule" });
    expect(execute).toHaveBeenCalledTimes(1);

    const unrelated = await executeAiTool({
      toolName: "propose_reschedule",
      input: { title: "Tomorrow" },
      context: { source: "chat", userId: "user-1", workspaceId: "workspace-1", authorization: planningAuthorization },
    });
    expect(unrelated).toMatchObject({ status: "denied", code: "POLICY_DENIED" });
    expect(rescheduleExecute).not.toHaveBeenCalled();

    const restricted = await executeAiTool({
      toolName: "propose_schedule",
      input: { title: "Tomorrow" },
      context: {
        source: "chat", userId: "user-1", workspaceId: "workspace-1",
        authorization: { ...planningAuthorization, blockedByUserRestriction: true },
      },
    });
    expect(restricted).toMatchObject({ status: "denied", code: "POLICY_DENIED" });
    const prefetched = await executeAiTool({
      toolName: "propose_schedule",
      input: { title: "Tomorrow" },
      context: { source: "prefetch", userId: "user-1", authorization: planningAuthorization },
    });
    expect(prefetched).toMatchObject({ status: "denied", code: "PREFETCH_POLICY_DENIED" });
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("enforces request restrictions and intent mismatch before queue/dispatch", async () => {
    const execute = vi.fn();
    mocks.tools.create_task = registeredTool({ name: "create_task", mode: "write", dispatch: "approval_write", effects: ["task_mutation"], execute });
    expect(await executeAiTool({
      toolName: "create_task",
      input: { title: "Release notes" },
      context: { ...authorizedCreateContext, restrictions: { noMutation: true } },
    })).toMatchObject({ status: "denied", code: "RESTRICTED_OPERATION" });
    expect(await executeAiTool({
      toolName: "create_task",
      input: { title: "Release notes" },
      context: {
        ...authorizedCreateContext,
        authorization: {
          intent: classifySemanticIntent("Show my tasks"),
          requestText: "Show my tasks",
          blockedByUserRestriction: false,
        },
      },
    })).toMatchObject({ status: "denied", code: "POLICY_DENIED" });
    expect(execute).not.toHaveBeenCalled();
  });

  it("cancels before dispatch and normalizes unexpected query errors", async () => {
    const execute = vi.fn(async () => { throw new Error("private database detail"); });
    mocks.tools.list_tasks = registeredTool({ name: "list_tasks", mode: "read", dispatch: "query", effects: ["query"], execute });
    const controller = new AbortController();
    controller.abort();
    expect(await executeAiTool({ toolName: "list_tasks", input: { title: "x" }, context: { source: "chat", userId: "user-1", signal: controller.signal } }))
      .toMatchObject({ status: "cancelled" });
    expect(execute).not.toHaveBeenCalled();
    const failed = await executeAiTool({ toolName: "list_tasks", input: { title: "x" }, context: { source: "chat", userId: "user-1" } });
    expect(failed).toMatchObject({ status: "failed", error: { code: "EXECUTION_FAILED", message: "The tool could not be completed." } });
    expect(JSON.stringify(failed)).not.toContain("private database detail");
  });

  it("executes only a currently claimed stored approval and preserves idempotency/version options", async () => {
    const execute = vi.fn(async (_userId: string, args: unknown, _workspace: string, options: unknown) => ({ args, options }));
    mocks.tools.update_task = registeredTool({ name: "update_task", mode: "write", dispatch: "approval_write", effects: ["task_mutation"], execute });
    mocks.findAction.mockResolvedValue({
      id: "action-1", userId: "user-1", workspaceId: "workspace-1", tool: "update_task", status: "executing",
      args: { title: "Approved title" }, taskVersion: 8,
    });
    const result = await executeApprovedAiAction({ actionId: "action-1", context: { source: "approval", userId: "user-1", workspaceId: "workspace-1" } });
    expect(result).toMatchObject({ status: "success", data: { args: { title: "Approved title" } } });
    expect(mocks.findAction).toHaveBeenCalledWith({ where: { id: "action-1", userId: "user-1", workspaceId: "workspace-1", status: "executing" } });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute).toHaveBeenCalledWith("user-1", { title: "Approved title" }, "workspace-1", { idempotencyKey: "ai-action:action-1", expectedTaskVersion: 8 }, undefined);
  });

  it("does not dispatch a stored approval from a different workspace", async () => {
    const execute = vi.fn();
    mocks.tools.update_task = registeredTool({ name: "update_task", mode: "write", dispatch: "approval_write", effects: ["task_mutation"], execute });
    mocks.findAction.mockResolvedValue(null);
    const result = await executeApprovedAiAction({
      actionId: "action-foreign-workspace",
      context: { source: "approval", userId: "user-1", workspaceId: "workspace-2" },
    });
    expect(result).toMatchObject({ status: "denied", toolName: "unknown", code: "APPROVAL_INVALID" });
    expect(mocks.findAction).toHaveBeenCalledWith({
      where: { id: "action-foreign-workspace", userId: "user-1", workspaceId: "workspace-2", status: "executing" },
    });
    expect(execute).not.toHaveBeenCalled();
  });

  it("marks an unclassified post-dispatch approval failure indeterminate", async () => {
    const execute = vi.fn(async () => { throw new Error("transport closed"); });
    mocks.tools.create_task = registeredTool({ name: "create_task", mode: "write", dispatch: "approval_write", effects: ["task_mutation"], execute });
    mocks.findAction.mockResolvedValue({
      id: "action-2", userId: "user-1", workspaceId: "workspace-1", tool: "create_task", status: "executing",
      args: { title: "Maybe created" }, taskVersion: null,
    });
    const result = await executeApprovedAiAction({ actionId: "action-2", context: { source: "approval", userId: "user-1", workspaceId: "workspace-1" } });
    expect(result).toMatchObject({ status: "failed", indeterminate: true, error: { code: "EXECUTION_STATE_UNKNOWN" } });
  });
});
