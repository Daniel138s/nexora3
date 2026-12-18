import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { GapGptProvider } from "./gapgpt.provider.js";

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("GapGptProvider", () => {
  it("sends Chat Completions requests to GapGPT and parses Agent tool calls", async () => {
    let requestUrl = "";
    let requestHeaders: HeadersInit | undefined;
    let requestBody: Record<string, unknown> = {};
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input);
      requestHeaders = init?.headers;
      requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return jsonResponse({
        model: "gpt-5.6-terra",
        choices: [{
          message: {
            content: null,
            tool_calls: [{
              id: "call_123",
              type: "function",
              function: { name: "list_tasks", arguments: "{\"limit\":5}" },
            }],
          },
        }],
        usage: { prompt_tokens: 90, completion_tokens: 12, total_tokens: 102 },
      });
    }) as unknown as typeof fetch;

    const provider = new GapGptProvider({
      apiKey: "test-secret",
      baseUrl: "https://api.gapgpt.app/v1/",
      model: "gpt-5.6-terra",
      timeoutMs: 2_000,
      fetchImpl,
    });

    const result = await provider.converse({
      system: "Use tools when needed.",
      messages: [{ role: "user", text: "Show my five recent tasks." }],
      tools: [{ name: "list_tasks", description: "List tasks", inputSchema: { type: "object", properties: { limit: { type: "number" } } } }],
      maxOutputTokens: 256,
    });

    expect(requestUrl).toBe("https://api.gapgpt.app/v1/chat/completions");
    expect(new Headers(requestHeaders).get("authorization")).toBe("Bearer test-secret");
    expect(requestBody.model).toBe("gpt-5.6-terra");
    expect(requestBody.parallel_tool_calls).toBe(false);
    expect(result.toolCalls).toEqual([{ id: "call_123", name: "list_tasks", input: { limit: 5 } }]);
    expect(result.usage?.totalTokens).toBe(102);
  });

  it("forces the selected registered tool for explicit chat actions", async () => {
    let requestBody: Record<string, unknown> = {};
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return jsonResponse({ choices: [{ message: { tool_calls: [{ id: "call_action", function: { name: "create_task", arguments: "{\"title\":\"Study\"}" } }] } }] });
    }) as unknown as typeof fetch;
    const provider = new GapGptProvider({ apiKey: "test-secret", baseUrl: "https://api.gapgpt.app/v1", model: "gpt-5.6-terra", timeoutMs: 2_000, fetchImpl });
    const result = await provider.converse({
      system: "Use the required action tool.",
      messages: [{ role: "user", text: "Create a task to study." }],
      tools: [{ name: "create_task", description: "Create task", inputSchema: { type: "object", properties: { title: { type: "string" } }, required: ["title"] } }],
      toolChoice: { name: "create_task" },
    });
    expect(requestBody.tool_choice).toEqual({ type: "function", function: { name: "create_task" } });
    expect(result.toolCalls[0]).toMatchObject({ name: "create_task", input: { title: "Study" } });
  });

  it("uses a forced function call for schema-validated structured operations", async () => {
    let requestBody: Record<string, unknown> = {};
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return jsonResponse({
        choices: [{
          message: {
            tool_calls: [{
              id: "structured_1",
              function: { name: "classify_request", arguments: { intent: "create_task" } },
            }],
          },
        }],
      });
    }) as unknown as typeof fetch;

    const provider = new GapGptProvider({
      apiKey: "test-secret",
      baseUrl: "https://api.gapgpt.app/v1",
      model: "gpt-5.6-terra",
      timeoutMs: 2_000,
      fetchImpl,
    });

    const result = await provider.generateStructured({
      name: "classify_request",
      description: "Classify the user's request",
      system: "Return a classification.",
      prompt: "Add a task named groceries.",
      schema: z.object({ intent: z.enum(["create_task", "other"]) }),
      maxOutputTokens: 300,
    });

    expect(requestBody.tool_choice).toEqual({ type: "function", function: { name: "classify_request" } });
    expect(result.value).toEqual({ intent: "create_task" });
  });

  it("aborts an in-flight structured request when its parent chat request is cancelled", async () => {
    const controller = new AbortController();
    const fetchImpl = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
    })) as unknown as typeof fetch;
    const provider = new GapGptProvider({ apiKey: "test-secret", baseUrl: "https://api.gapgpt.app/v1", model: "gpt-5.6-terra", timeoutMs: 2_000, fetchImpl });
    const pending = provider.generateStructured({
      name: "goal_plan",
      description: "Generate a goal plan",
      system: "Return a structured plan.",
      prompt: "Plan deep learning.",
      schema: z.object({ title: z.string() }),
      signal: controller.signal,
    });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ statusCode: 499, code: "AI_CANCELLED" });
  });

  it("streams plain assistant text as deltas without losing whitespace", async () => {
    let requestBody: Record<string, unknown> = {};
    const encoder = new TextEncoder();
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"Hello"}}]}\r\n\r\n'));
          controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":" "}}]}\n\n'));
          controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"world"}}]}\n\n'));
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
          controller.close();
        },
      }), { status: 200, headers: { "content-type": "text/event-stream; charset=utf-8" } });
    }) as unknown as typeof fetch;
    const provider = new GapGptProvider({
      apiKey: "test-secret",
      baseUrl: "https://api.gapgpt.app/v1",
      model: "gpt-5.6-terra",
      timeoutMs: 2_000,
      fetchImpl,
    });
    const deltas: string[] = [];
    const result = await provider.converse({
      system: "system",
      messages: [{ role: "user", text: "hello" }],
      tools: [],
      onTextDelta: (delta) => deltas.push(delta),
    });

    expect(requestBody.stream).toBe(true);
    expect(deltas).toEqual(["Hello", " ", "world"]);
    expect(result.text).toBe("Hello world");
  });

  it("reads text-block arrays in streaming deltas without trimming their whitespace", async () => {
    const encoder = new TextEncoder();
    const fetchImpl = vi.fn(async () => new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":[{"type":"text","text":"A "},{"type":"text","text":"streamed answer"}]}}]}\n\n'));
        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
        controller.close();
      },
    }), { status: 200, headers: { "content-type": "text/event-stream" } })) as unknown as typeof fetch;
    const provider = new GapGptProvider({ apiKey: "test-secret", baseUrl: "https://api.gapgpt.app/v1", model: "gpt-5.6-terra", timeoutMs: 2_000, fetchImpl });
    const deltas: string[] = [];
    const result = await provider.converse({ system: "system", messages: [{ role: "user", text: "hello" }], tools: [], onTextDelta: (delta) => deltas.push(delta) });

    expect(deltas).toEqual(["A streamed answer"]);
    expect(result.text).toBe("A streamed answer");
  });

  it("accepts a JSON completion from a gateway that ignores stream mode", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: "A complete answer." } }] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    })) as unknown as typeof fetch;
    const provider = new GapGptProvider({ apiKey: "test-secret", baseUrl: "https://api.gapgpt.app/v1", model: "gpt-5.6-terra", timeoutMs: 2_000, fetchImpl });
    const deltas: string[] = [];
    const result = await provider.converse({ system: "system", messages: [{ role: "user", text: "hello" }], tools: [], onTextDelta: (delta) => deltas.push(delta) });
    expect(result.text).toBe("A complete answer.");
    expect(deltas).toEqual(["A complete answer."]);
  });

  it("retries without stream mode when the gateway explicitly rejects streaming", async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      bodies.push(body);
      if (bodies.length === 1) return new Response(JSON.stringify({ error: { message: "Streaming is not supported by this endpoint." } }), { status: 400, headers: { "content-type": "application/json" } });
      return new Response(JSON.stringify({ choices: [{ message: { content: "Fallback answer." } }] }), { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch;
    const provider = new GapGptProvider({ apiKey: "test-secret", baseUrl: "https://api.gapgpt.app/v1", model: "gpt-5.6-terra", timeoutMs: 2_000, fetchImpl });
    const deltas: string[] = [];
    const result = await provider.converse({ system: "system", messages: [{ role: "user", text: "hello" }], tools: [], onTextDelta: (delta) => deltas.push(delta) });
    expect(bodies[0]?.stream).toBe(true);
    expect(bodies[1]?.stream).toBeUndefined();
    expect(result.text).toBe("Fallback answer.");
    expect(deltas).toEqual(["Fallback answer."]);
  });

  it("aborts an in-flight chat request when the caller cancels", async () => {
    const controller = new AbortController();
    const fetchImpl = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
    })) as unknown as typeof fetch;
    const provider = new GapGptProvider({
      apiKey: "test-secret",
      baseUrl: "https://api.gapgpt.app/v1",
      model: "gpt-5.6-terra",
      timeoutMs: 2_000,
      fetchImpl,
    });

    const pending = provider.converse({
      system: "system",
      messages: [{ role: "user", text: "hello" }],
      tools: [],
      signal: controller.signal,
    });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ statusCode: 499, code: "AI_CANCELLED" });
  });

  it("maps provider rate limiting to a retryable application error", async () => {
    const provider = new GapGptProvider({
      apiKey: "test-secret",
      baseUrl: "https://api.gapgpt.app/v1",
      model: "gpt-5.6-terra",
      timeoutMs: 2_000,
      fetchImpl: (async () => jsonResponse({ error: { message: "rate limited", code: "rate_limit" } }, 429)) as typeof fetch,
    });

    await expect(provider.converse({ system: "", messages: [{ role: "user", text: "Hello" }], tools: [] }))
      .rejects.toMatchObject({ statusCode: 503, code: "GAPGPT_RATE_LIMITED" });
  });
});
