import type { RequestHandler } from "express";
import { created, ok } from "../../common/http/response.js";
import { AppError } from "../../common/errors/app-error.js";
import { parse } from "../../common/http/parse.js";
import { idParamSchema } from "../../common/http/schemas.js";
import { requireUserId } from "../../common/http/auth-user.js";
import { requireWorkspace } from "../workspaces/workspace-context.js";
import { logger } from "../../infrastructure/logger.js";
import * as drafts from "./draft.service.js";
import * as chatService from "./chat.service.js";
import * as agentRuns from "./agent-run.service.js";
import * as memories from "./memory.service.js";
import { aiUsageLedger } from "./usage-ledger.js";
import { aiGateway } from "./gateway.js";
import {
  chatSchema,
  createConversationSchema,
  listConversationMessagesQuerySchema,
  listConversationsQuerySchema,
  updateConversationSchema,
  createAgentRunSchema,
  replyAgentRunSchema,
  listAgentRunsQuerySchema,
  clarifyRequestSchema,
  listActionsQuerySchema,
  listDraftsQuerySchema,
  planRequestSchema,
  replanRequestSchema,
  updateDraftSchema,
  createMemorySchema,
  updateMemorySchema,
} from "./ai.schema.js";

/** Chat-path failures must reach the client as structured, actionable
 * errors — never a bare (possibly non-JSON) 500. Known AppErrors (validation,
 * lease conflicts, rate limits, gateway/provider errors) pass through; any
 * unexpected throw is logged with its stack and converted (v18.80). */
function asChatError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  logger.error({ err: error }, "AI chat failed with an unexpected error");
  return new AppError("The assistant could not finish this reply. Please try again.", 503, { code: "AI_PROVIDER_ERROR" });
}

export const clarify: RequestHandler = async (req, res) => {
  ok(res, await drafts.clarifyGoal(requireUserId(req), parse(clarifyRequestSchema, req.body)));
};

export const plan: RequestHandler = async (req, res) => {
  created(res, await drafts.createGoalPlanDraft(requireUserId(req), parse(planRequestSchema, req.body), new Date(), requireWorkspace(req).id));
};

export const replan: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  const { reason } = parse(replanRequestSchema, req.body ?? {});
  created(res, await drafts.createReplanDraft(requireUserId(req), id, reason, new Date(), requireWorkspace(req).id));
};

export const listDrafts: RequestHandler = async (req, res) => {
  const { items, meta } = await drafts.listDrafts(requireUserId(req), parse(listDraftsQuerySchema, req.query));
  ok(res, items, meta);
};

export const getDraft: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  ok(res, await drafts.getDraft(requireUserId(req), id));
};

export const updateDraft: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  const { plan: rawPlan } = parse(updateDraftSchema, req.body);
  ok(res, await drafts.updateDraftPlan(requireUserId(req), id, rawPlan));
};

export const applyDraft: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  ok(res, await drafts.applyDraft(requireUserId(req), id));
};

export const rejectDraft: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  ok(res, await drafts.rejectDraft(requireUserId(req), id));
};

export const chat: RequestHandler = async (req, res) => {
  try {
  const parsed = parse(chatSchema, req.body);
  const input: chatService.ChatRequest = "regenerate" in parsed
    ? { conversationId: parsed.conversationId, regenerate: true, ...(typeof parsed.message === "string" ? { message: parsed.message } : {}) }
    : "messages" in parsed
      ? { messages: parsed.messages }
      : { message: parsed.message, ...(parsed.conversationId ? { conversationId: parsed.conversationId } : {}) };
  ok(res, await chatService.chat(requireUserId(req), input, new Date(), undefined, requireWorkspace(req).id));
  } catch (error) {
    throw asChatError(error);
  }
};

/** Server-sent events: `delta` text chunks, then one `done` event with the saved reply. */
export const chatStream: RequestHandler = async (req, res) => {
  const parsed = parse(chatSchema, req.body);
  if (!("message" in parsed && typeof parsed.message === "string") && !("regenerate" in parsed)) throw new AppError("Streaming requires a single message.", 400, { code: "VALIDATION_ERROR" });
  const input: chatService.ChatRequest = "regenerate" in parsed
    ? { conversationId: parsed.conversationId, regenerate: true, ...(typeof parsed.message === "string" ? { message: parsed.message } : {}) }
    : { message: parsed.message as string, ...(parsed.conversationId ? { conversationId: parsed.conversationId } : {}) };
  const requestAbort = new AbortController();
  const abortOnRequestClose = () => requestAbort.abort();
  const abortOnResponseClose = () => { if (!res.writableEnded) requestAbort.abort(); };
  req.once("aborted", abortOnRequestClose);
  res.once("close", abortOnResponseClose);
  let started = false;
  const start = () => {
    if (started) return;
    started = true;
    res.status(200).set({
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    });
    res.flushHeaders();
  };
  const send = (event: string, data: unknown) => {
    if (requestAbort.signal.aborted || res.destroyed) return;
    start();
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  // Send headers immediately and a keepalive comment every few seconds while
  // the turn runs. Slow providers may not emit a token for 10-20s, and dev
  // proxies abort idle sockets at ~30s; SSE comments are ignored by clients.
  // Failures after this point go out as `error` events, which the client handles.
  start();
  res.write(": keepalive\n\n");
  const heartbeat = setInterval(() => {
    if (!requestAbort.signal.aborted && !res.destroyed && !res.writableEnded) {
      res.write(": keepalive\n\n");
    }
  }, 3_000);
  try {
    const result = await chatService.chat(requireUserId(req), input, new Date(), (text) => send("delta", { text }), requireWorkspace(req).id, requestAbort.signal);
    if (!requestAbort.signal.aborted && !res.destroyed) {
      send("done", result);
      res.end();
    }
  } catch (error) {
    if (requestAbort.signal.aborted || res.destroyed) {
      if (!res.destroyed && !res.writableEnded) res.end();
      return;
    }
    // Headers (and keepalives) went out before the turn started, so failures
    // are reported as SSE error events rather than HTTP statuses.
    if (!started) throw asChatError(error);
    const appError = error instanceof AppError ? error : undefined;
    send("error", { message: appError?.message ?? "The assistant could not finish this reply.", code: appError?.code ?? "AI_PROVIDER_ERROR", requestId: req.id });
    res.end();
  } finally {
    clearInterval(heartbeat);
    req.off("aborted", abortOnRequestClose);
    res.off("close", abortOnResponseClose);
  }
};

export const createConversation: RequestHandler = async (req, res) => {
  const { title } = parse(createConversationSchema, req.body ?? {});
  created(res, await chatService.createConversation(requireUserId(req), title, requireWorkspace(req).id));
};

export const listConversations: RequestHandler = async (req, res) => {
  const query = parse(listConversationsQuerySchema, req.query);
  const { items, meta } = await chatService.listConversations(requireUserId(req), query, requireWorkspace(req).id);
  ok(res, items, meta);
};

export const listConversationMessages: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  const query = parse(listConversationMessagesQuerySchema, req.query);
  const { items, meta } = await chatService.listConversationMessages(requireUserId(req), id, query, requireWorkspace(req).id);
  ok(res, items, meta);
};

export const renameConversation: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  const { title } = parse(updateConversationSchema, req.body);
  ok(res, await chatService.renameConversation(requireUserId(req), id, title, requireWorkspace(req).id));
};

export const deleteConversation: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  ok(res, await chatService.deleteConversation(requireUserId(req), id, requireWorkspace(req).id));
};

export const createAgentRun: RequestHandler = async (req, res) => {
  const { objective } = parse(createAgentRunSchema, req.body);
  created(res, await agentRuns.createAgentRun(requireUserId(req), objective, requireWorkspace(req).id));
};

export const listAgentRuns: RequestHandler = async (req, res) => {
  const query = parse(listAgentRunsQuerySchema, req.query);
  const { status, ...pagination } = query;
  const { items, meta } = await agentRuns.listAgentRuns(requireUserId(req), {
    ...pagination,
    ...(status ? { status } : {}),
  }, requireWorkspace(req).id);
  ok(res, items, meta);
};

export const getAgentRun: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  ok(res, await agentRuns.getAgentRun(requireUserId(req), id, requireWorkspace(req).id));
};

export const cancelAgentRun: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  ok(res, await agentRuns.cancelAgentRun(requireUserId(req), id, requireWorkspace(req).id));
};

export const replyAgentRun: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  const { message } = parse(replyAgentRunSchema, req.body);
  ok(res, await agentRuns.replyAgentRun(requireUserId(req), id, message, requireWorkspace(req).id));
};

export const listActions: RequestHandler = async (req, res) => {
  const { items, meta } = await chatService.listActions(requireUserId(req), parse(listActionsQuerySchema, req.query), requireWorkspace(req).id);
  ok(res, items, meta);
};

export const approveAction: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  const action = await chatService.approveAction(requireUserId(req), id);
  if (action.agentRunId) await agentRuns.resumeAgentRunAfterAction(id);
  ok(res, action);
};

export const rejectAction: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  const action = await chatService.rejectAction(requireUserId(req), id);
  if (action.agentRunId) await agentRuns.resumeAgentRunAfterAction(id);
  ok(res, action);
};


export const listMemories: RequestHandler = async (req, res) => {
  ok(res, await memories.listMemories(requireUserId(req)));
};

export const createMemory: RequestHandler = async (req, res) => {
  const parsed = parse(createMemorySchema, req.body);
  const input = { content: parsed.content, ...(parsed.category ? { category: parsed.category } : {}) };
  created(res, await memories.createMemory(requireUserId(req), input));
};

export const updateMemory: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  const parsed = parse(updateMemorySchema, req.body);
  const input = {
    ...(parsed.content !== undefined ? { content: parsed.content } : {}),
    ...(parsed.category !== undefined ? { category: parsed.category } : {}),
  };
  ok(res, await memories.updateMemory(requireUserId(req), id, input));
};

export const deleteMemory: RequestHandler = async (req, res) => {
  const { id } = parse(idParamSchema, req.params);
  ok(res, await memories.deleteMemory(requireUserId(req), id));
};


/** Returns only the authenticated user's own AI usage; prompts and completions are never exposed. */
export const usage: RequestHandler = async (req, res) => {
  ok(res, await aiUsageLedger.getSummary(requireUserId(req)));
};


/** Safe Central AI Hub diagnostics; never returns keys, prompts, or user data. */
export const runtime: RequestHandler = async (_req, res) => {
  ok(res, aiGateway.runtimeInfo());
};
