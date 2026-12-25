import { z } from "zod";
import { compactWireSchema } from "../schema-compact.js";
import { AppError } from "../../../common/errors/app-error.js";
import { logger } from "../../../infrastructure/logger.js";
import type {
  AiProvider,
  ConverseRequest,
  ConverseResult,
  ProviderMessage,
  StructuredRequest,
  ToolCall,
  StructuredResult,
} from "../provider.js";

type GapGptOptions = {
  apiKey: string;
  baseUrl: string;
  model: string;
  timeoutMs: number;
  /** Sent as `reasoning_effort` only when explicitly configured (unknown models may reject it). */
  reasoningEffort?: "off" | "low" | "medium" | "high" | undefined;
  /** Injectable fetch implementation keeps the adapter testable without network access. */
  fetchImpl?: typeof fetch;
};

type ChatToolCall = {
  id?: string;
  type?: string;
  function?: { name?: string; arguments?: string | Record<string, unknown> };
};

type ChatMessage = {
  content?: string | Array<{ type?: string; text?: string }> | null;
  tool_calls?: ChatToolCall[];
};

type ChatCompletionResponse = {
  id?: string;
  model?: string;
  choices?: Array<{
    message?: ChatMessage;
    finish_reason?: string | null;
  }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
};

type ProviderErrorBody = {
  message?: string;
  error?: { message?: string; code?: string | number; type?: string } | string;
};

/**
 * GapGPT Chat Completions adapter.
 * NEXORA keeps its own Agent Center, tool authorization, memory, planning,
 * approval flow and durable worker. GapGPT supplies the model endpoint only.
 */
export class GapGptProvider implements AiProvider {
  readonly name = "gapgpt";
  readonly model: string;
  private readonly endpoint: string;

  constructor(private readonly options: GapGptOptions) {
    this.model = options.model;
    const baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.endpoint = `${baseUrl}/chat/completions`;
  }

  async generateStructured(request: StructuredRequest): Promise<StructuredResult> {
    const schema = compactWireSchema(
      z.toJSONSchema(request.schema, {
        io: "input",
        unrepresentable: "any",
      }),
    ) as Record<string, unknown>;
    delete schema.$schema;

    const response = await this.send({
      max_completion_tokens: Math.max(128, Math.min(request.maxOutputTokens ?? 3072, 8192)),
      messages: [
        { role: "system", content: request.system },
        { role: "user", content: request.prompt },
      ],
      tools: [{
        type: "function",
        function: {
          name: request.name,
          description: request.description,
          parameters: schema,
        },
      }],
      tool_choice: { type: "function", function: { name: request.name } },
      parallel_tool_calls: false,
      ...this.reasoningParams(),
    }, request.signal);

    const call = firstChoice(response).message?.tool_calls?.find(
      (item) => item.function?.name === request.name,
    );
    if (!call?.function) {
      throw new AppError("GapGPT did not return the requested structured tool call", 502, {
        code: "AI_BAD_RESPONSE",
      });
    }

    return {
      value: parseToolArguments(call.function.arguments),
      ...(response.usage ? { usage: {
        inputTokens: response.usage.prompt_tokens,
        outputTokens: response.usage.completion_tokens,
        totalTokens: response.usage.total_tokens,
      } } : {}),
    };
  }

  async converse(request: ConverseRequest): Promise<ConverseResult> {
    const tools = request.tools.map((tool) => ({
      type: "function",
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.inputSchema,
      },
    }));

    const body = {
      max_completion_tokens: Math.max(128, Math.min(request.maxOutputTokens ?? 2048, 8192)),
      messages: [
        ...(request.system ? [{ role: "system", content: request.system }] : []),
        ...request.messages.flatMap(toChatMessages),
      ],
      // No parallel_tool_calls restriction: independent reads should batch into
      // one round-trip instead of one slow round per tool. The server executes
      // a round's calls concurrently and the model still chooses every call.
      ...(tools.length ? { tools, ...(request.toolChoice ? { tool_choice: { type: "function", function: { name: request.toolChoice.name } } } : {}) } : {}),
      ...this.reasoningParams(),
    };
    if (request.onTextDelta) {
      return this.streamText(body, request.onTextDelta, request.signal);
    }
    const response = await this.send(body, request.signal);

    const message = firstChoice(response).message;
    if (!message) {
      throw new AppError("GapGPT returned an empty response message", 502, {
        code: "AI_BAD_RESPONSE",
      });
    }

    const toolCalls = readToolCalls(message);

    return {
      text: readMessageText(message.content),
      toolCalls,
      ...(response.usage ? { usage: {
        inputTokens: response.usage.prompt_tokens,
        outputTokens: response.usage.completion_tokens,
        totalTokens: response.usage.total_tokens,
      } } : {}),
    };
  }

  private reasoningParams(): { reasoning_effort?: string } {
    const effort = this.options.reasoningEffort;
    return effort && effort !== "off" ? { reasoning_effort: effort } : {};
  }

  /** Stream assistant text over SSE and accumulate tool-call deltas, so tool-enabled turns render token by token instead of after the full round-trip. */
  private async streamText(
    body: Record<string, unknown>,
    onTextDelta: (delta: string) => void,
    externalSignal?: AbortSignal,
  ): Promise<ConverseResult> {
    const doFetch = this.options.fetchImpl ?? fetch;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.options.timeoutMs);
    const requestSignal = externalSignal ? AbortSignal.any([controller.signal, externalSignal]) : controller.signal;
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;

    try {
      const response = await doFetch(this.endpoint, {
        method: "POST",
        headers: {
          authorization: `Bearer ${this.options.apiKey}`,
          "content-type": "application/json",
          accept: "text/event-stream, application/json",
        },
        body: JSON.stringify({ model: this.options.model, ...body, stream: true }),
        signal: requestSignal,
      });

      if (!response.ok) {
        const errorBody = await readErrorBody(response);
        const providerError = typeof errorBody.error === "object" && errorBody.error !== null ? errorBody.error : undefined;
        const providerCode = providerError
          ? String(providerError.type ?? providerError.code ?? "unknown")
          : typeof errorBody.error === "string" ? errorBody.error : "unknown";
        const providerMessage = providerError
          ? String(providerError.message ?? "")
          : String(errorBody.message ?? (typeof errorBody.error === "string" ? errorBody.error : ""));
        if (response.status === 400 && /stream(?:ing)?[^.]{0,40}(?:not supported|unsupported)|(?:does not support|unsupported)[^.]{0,40}stream/i.test(providerMessage)) {
          const payload = await this.send(body, externalSignal);
          const message = firstChoice(payload).message;
          const text = readMessageText(message?.content);
          const toolCalls = readToolCalls(message);
          if (!text && toolCalls.length === 0) throw new AppError("GapGPT returned an empty completion", 502, { code: "AI_BAD_RESPONSE" });
          if (text) onTextDelta(text);
          return {
            text,
            toolCalls,
            ...(payload.usage ? { usage: {
              inputTokens: payload.usage.prompt_tokens,
              outputTokens: payload.usage.completion_tokens,
              totalTokens: payload.usage.total_tokens,
            } } : {}),
          };
        }
        if (response.status === 429) throw new AppError("GapGPT is rate-limiting requests. Please wait and try again.", 429, { code: "AI_RATE_LIMITED" });
        if (response.status === 402 || /insufficient_quota|billing|credit/i.test(providerCode)) {
          throw new AppError("GapGPT account credit or billing does not allow this request.", 502, { code: "GAPGPT_BILLING_REQUIRED" });
        }
        if (response.status === 401 || response.status === 403) throw new AppError("GapGPT denied the request. Check the API key and model access.", 502, { code: "GAPGPT_ACCESS_DENIED" });
        if (response.status === 404) throw new AppError("GapGPT model or Chat Completions endpoint was not found. Check GAPGPT_MODEL and GAPGPT_BASE_URL.", 502, { code: "GAPGPT_MODEL_NOT_FOUND" });
        throw new AppError("GapGPT returned an API error", 502, { code: "AI_PROVIDER_ERROR" });
      }

      // Some compatible gateways ignore stream=true and still return JSON. Keep that
      // behavior compatible while using true token streaming whenever SSE is supported.
      if (!response.headers.get("content-type")?.includes("text/event-stream") || !response.body) {
        const payload = await response.json() as ChatCompletionResponse;
        const message = firstChoice(payload).message;
        const text = readMessageText(message?.content);
        const toolCalls = readToolCalls(message);
        if (!text && toolCalls.length === 0) throw new AppError("GapGPT returned an empty completion", 502, { code: "AI_BAD_RESPONSE" });
        if (text) onTextDelta(text);
        return {
          text,
          toolCalls,
          ...(payload.usage ? { usage: {
            inputTokens: payload.usage.prompt_tokens,
            outputTokens: payload.usage.completion_tokens,
            totalTokens: payload.usage.total_tokens,
          } } : {}),
        };
      }

      reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let text = "";
      let usage: ChatCompletionResponse["usage"];
      let finished = false;

      const streamedToolCalls = new Map<number, { id?: string; name: string; arguments: string }>();

      const consumeBlock = (block: string) => {
        const data = block.split(/\r?\n/).filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trimStart()).join("\n");
        if (!data) return;
        if (data === "[DONE]") { finished = true; return; }
        let chunk: {
          choices?: Array<{
            delta?: {
              content?: string | Array<{ type?: string; text?: string }> | null;
              tool_calls?: Array<{
                index?: number;
                id?: string;
                function?: { name?: string; arguments?: string };
              }>;
            };
          }>;
          usage?: ChatCompletionResponse["usage"];
        };
        try { chunk = JSON.parse(data) as typeof chunk; }
        catch { throw new AppError("GapGPT returned an invalid streaming event", 502, { code: "AI_BAD_RESPONSE" }); }
        if (chunk.usage) usage = chunk.usage;
        const delta = readDeltaText(chunk.choices?.[0]?.delta?.content);
        if (delta) {
          text += delta;
          onTextDelta(delta);
        }
        for (const part of chunk.choices?.[0]?.delta?.tool_calls ?? []) {
          const index = typeof part.index === "number" ? part.index : streamedToolCalls.size;
          const existing = streamedToolCalls.get(index) ?? { name: "", arguments: "" };
          if (part.id) existing.id = part.id;
          if (part.function?.name) existing.name += part.function.name;
          if (typeof part.function?.arguments === "string") existing.arguments += part.function.arguments;
          streamedToolCalls.set(index, existing);
        }
      };

      while (!finished) {
        const { done, value } = await reader.read();
        buffer += decoder.decode(value, { stream: !done });
        buffer = buffer.replace(/\r\n/g, "\n");
        let boundary = buffer.indexOf("\n\n");
        while (boundary >= 0) {
          const block = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          consumeBlock(block);
          if (finished) break;
          boundary = buffer.indexOf("\n\n");
        }
        if (done) {
          if (buffer.trim()) consumeBlock(buffer);
          break;
        }
      }

      if (finished) await reader.cancel().catch(() => undefined);
      const toolCalls: ToolCall[] = [...streamedToolCalls.entries()]
        .sort(([left], [right]) => left - right)
        .map(([index, call]) => {
          if (!call.name) {
            throw new AppError("GapGPT returned a malformed tool call", 502, { code: "AI_BAD_RESPONSE" });
          }
          return {
            id: call.id || `gapgpt-stream-call-${index}`,
            name: call.name,
            input: parseToolArguments(call.arguments || "{}"),
          };
        });
      if (!text.trim() && toolCalls.length === 0) throw new AppError("GapGPT returned an empty completion", 502, { code: "AI_BAD_RESPONSE" });
      return {
        text,
        toolCalls,
        ...(usage ? { usage: {
          inputTokens: usage.prompt_tokens,
          outputTokens: usage.completion_tokens,
          totalTokens: usage.total_tokens,
        } } : {}),
      };
    } catch (error) {
      if (externalSignal?.aborted) throw new AppError("The AI request was cancelled.", 499, { code: "AI_CANCELLED" });
      if (error instanceof AppError) throw error;
      if (error instanceof Error && error.name === "AbortError") throw new AppError("GapGPT request timed out", 504, { code: "AI_TIMEOUT" });
      logger.warn({ provider: this.name, model: this.model }, "GapGPT streaming request failed");
      throw new AppError("GapGPT is currently unreachable", 502, { code: "AI_UNAVAILABLE" });
    } finally {
      clearTimeout(timer);
      if (externalSignal?.aborted) await reader?.cancel().catch(() => undefined);
      reader?.releaseLock();
    }
  }

  private async send(body: Record<string, unknown>, externalSignal?: AbortSignal): Promise<ChatCompletionResponse> {
    const doFetch = this.options.fetchImpl ?? fetch;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.options.timeoutMs);
    const requestSignal = externalSignal ? AbortSignal.any([controller.signal, externalSignal]) : controller.signal;

    let response: Response;
    try {
      response = await doFetch(this.endpoint, {
        method: "POST",
        headers: {
          authorization: `Bearer ${this.options.apiKey}`,
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify({ model: this.options.model, ...body }),
        signal: requestSignal,
      });
    } catch (error) {
      if (externalSignal?.aborted) throw new AppError("The AI request was cancelled.", 499, { code: "AI_CANCELLED" });
      if (error instanceof Error && error.name === "AbortError") {
        throw new AppError("GapGPT request timed out", 504, { code: "AI_TIMEOUT" });
      }
      logger.warn({ provider: this.name, model: this.model }, "GapGPT API is unreachable");
      throw new AppError("GapGPT is currently unreachable", 502, { code: "AI_UNAVAILABLE" });
    } finally {
      clearTimeout(timer);
    }

    if (!response.ok) {
      const errorBody = await readErrorBody(response);
      const providerError = typeof errorBody.error === "object" && errorBody.error !== null
        ? errorBody.error
        : undefined;
      const providerCode = providerError
        ? String(providerError.type ?? providerError.code ?? "unknown")
        : typeof errorBody.error === "string" ? errorBody.error : "unknown";

      // Never write prompts, completions, API keys or tool arguments to logs.
      logger.error({
        provider: this.name,
        model: this.model,
        status: response.status,
        providerCode,
        retryAfter: response.headers.get("retry-after"),
      }, "GapGPT API request failed");

      if ([408, 409, 429, 500, 502, 503, 504, 529].includes(response.status)) {
        throw new AppError("GapGPT is busy or rate-limited. Please try again shortly.", 503, {
          code: response.status === 429 ? "GAPGPT_RATE_LIMITED" : "AI_BUSY",
        });
      }
      if (response.status === 402) {
        throw new AppError("GapGPT account credit or billing does not allow this request.", 502, {
          code: "GAPGPT_BILLING_REQUIRED",
        });
      }
      if (response.status === 401 || response.status === 403) {
        throw new AppError("GapGPT denied the request. Check the API key and model access.", 502, {
          code: "GAPGPT_ACCESS_DENIED",
        });
      }
      if (response.status === 404) {
        throw new AppError("GapGPT model or Chat Completions endpoint was not found. Check GAPGPT_MODEL and GAPGPT_BASE_URL.", 502, {
          code: "GAPGPT_MODEL_NOT_FOUND",
        });
      }
      throw new AppError("GapGPT returned an API error", 502, { code: "AI_PROVIDER_ERROR" });
    }

    let payload: ChatCompletionResponse;
    try {
      payload = await response.json() as ChatCompletionResponse;
    } catch {
      if (externalSignal?.aborted) throw new AppError("The AI request was cancelled.", 499, { code: "AI_CANCELLED" });
      throw new AppError("GapGPT returned invalid JSON", 502, { code: "AI_BAD_RESPONSE" });
    }
    if (!Array.isArray(payload.choices) || payload.choices.length === 0) {
      throw new AppError("GapGPT returned an empty completion", 502, { code: "AI_BAD_RESPONSE" });
    }
    return payload;
  }
}

function firstChoice(response: ChatCompletionResponse) {
  const choice = response.choices?.[0];
  if (!choice) {
    throw new AppError("GapGPT returned no completion choice", 502, { code: "AI_BAD_RESPONSE" });
  }
  return choice;
}

function parseToolArguments(value: unknown): unknown {
  if (typeof value === "object" && value !== null) return value;
  if (typeof value !== "string") {
    throw new AppError("GapGPT returned malformed tool arguments", 502, { code: "AI_BAD_RESPONSE" });
  }
  try {
    return JSON.parse(value) as unknown;
  } catch {
    throw new AppError("GapGPT returned invalid JSON for a tool call", 502, { code: "AI_BAD_RESPONSE" });
  }
}

function readToolCalls(message: ChatMessage | undefined): ToolCall[] {
  return (message?.tool_calls ?? []).map((call, index) => {
    if (!call.function?.name) {
      throw new AppError("GapGPT returned a malformed tool call", 502, { code: "AI_BAD_RESPONSE" });
    }
    return {
      id: call.id || `gapgpt-call-${index}`,
      name: call.function.name,
      input: parseToolArguments(call.function.arguments),
    };
  });
}

function readMessageText(content: ChatMessage["content"]): string {
  if (typeof content === "string") return content.trim();
  if (Array.isArray(content)) {
    return content
      .filter((part) => part.type === "text" && typeof part.text === "string")
      .map((part) => part.text ?? "")
      .join("\n")
      .trim();
  }
  return "";
}

/** Streaming deltas must preserve whitespace; trimming each chunk can join words together. */
function readDeltaText(content: ChatMessage["content"]): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .filter((part) => part.type === "text" && typeof part.text === "string")
      .map((part) => part.text ?? "")
      .join("");
  }
  return "";
}

function toChatMessages(message: ProviderMessage): Record<string, unknown>[] {
  switch (message.role) {
    case "user":
      return [{ role: "user", content: message.text }];
    case "assistant":
      return [{
        role: "assistant",
        content: message.text ?? null,
        ...(message.toolCalls?.length ? {
          tool_calls: message.toolCalls.map((call) => ({
            id: call.id,
            type: "function",
            function: { name: call.name, arguments: JSON.stringify(call.input ?? {}) },
          })),
        } : {}),
      }];
    case "tool":
      return message.results.map((result) => ({
        role: "tool",
        tool_call_id: result.callId,
        name: result.name,
        content: result.content,
      }));
  }
}

async function readErrorBody(response: Response): Promise<ProviderErrorBody> {
  try {
    const body: unknown = await response.json();
    return typeof body === "object" && body !== null ? body as ProviderErrorBody : {};
  } catch {
    return {};
  }
}
