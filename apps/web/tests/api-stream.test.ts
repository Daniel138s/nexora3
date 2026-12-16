import { afterEach, describe, expect, it, vi } from "vitest";
import { api, ApiError, setAccessToken } from "@/lib/api/client";

function sse(chunks: string[]) {
  const encoder = new TextEncoder();
  return new Response(new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  }), { status: 200, headers: { "content-type": "text/event-stream; charset=utf-8" } });
}

afterEach(() => { vi.unstubAllGlobals(); localStorage.removeItem("nexora-workspace-id"); setAccessToken(null); });

describe("api.stream", () => {
  it("delivers deltas as they arrive, even when an event is split across chunks, then the result", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => sse([
      'event: delta\ndata: {"text":"سلا"}\n\nevent: del',
      'ta\ndata: {"text":"م"}\n\n',
      'event: done\ndata: {"reply":"سلام","toolsUsed":[],"pendingActions":[],"conversationId":"c1"}\n\n',
    ])));
    const deltas: string[] = [];
    const result = await api.stream<{ reply: string }>("/ai/chat/stream", { message: "hi" }, (text) => deltas.push(text));
    expect(deltas).toEqual(["سلا", "م"]);
    expect(result.reply).toBe("سلام");
  });


  it("sends the selected workspace id with workspace-scoped requests", async () => {
    localStorage.setItem("nexora-workspace-id", "workspace-123");
    setAccessToken("test-access-token");
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      expect(headers.get("x-workspace-id")).toBe("workspace-123");
      return new Response(JSON.stringify({ success: true, data: { ok: true } }), { status: 200, headers: { "content-type": "application/json" } });
    });
    vi.stubGlobal("fetch", fetchMock);
    await expect(api.get<{ ok: boolean }>("/projects")).resolves.toEqual({ ok: true });
    localStorage.removeItem("nexora-workspace-id");
    setAccessToken(null);
  });

  it("accepts a plain JSON response when the server or a proxy does not stream", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ success: true, data: { reply: "ok" } }), { status: 200, headers: { "content-type": "application/json" } })));
    await expect(api.stream<{ reply: string }>("/ai/chat/stream", { message: "hi" })).resolves.toEqual({ reply: "ok" });
  });

  it("passes an AbortSignal through to fetch and stops reading when cancelled", async () => {
    const controller = new AbortController();
    let cancelled = false;
    const response = new Response(new ReadableStream({
      start(streamController) {
        streamController.enqueue(new TextEncoder().encode('event: delta\ndata: {"text":"partial"}\n\n'));
      },
      cancel() { cancelled = true; },
    }), { status: 200, headers: { "content-type": "text/event-stream; charset=utf-8" } });
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.signal).toBe(controller.signal);
      return response;
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = api.stream("/ai/chat/stream", { message: "hello" }, undefined, controller.signal);
    controller.abort();
    await expect(result).rejects.toMatchObject({ name: "AbortError" });
    expect(cancelled).toBe(true);
  });

  it("throws the server's error event as an ApiError", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => sse(['event: error\ndata: {"message":"busy","code":"AI_BUSY"}\n\n'])));
    await expect(api.stream("/ai/chat/stream", { message: "hi" })).rejects.toMatchObject({ name: "ApiError", code: "AI_BUSY" });
    expect(ApiError).toBeDefined();
  });

  it("fails clearly when the stream ends without a result", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => sse(['event: delta\ndata: {"text":"x"}\n\n'])));
    await expect(api.stream("/ai/chat/stream", { message: "hi" })).rejects.toMatchObject({ code: "STREAM_INTERRUPTED" });
  });
});
