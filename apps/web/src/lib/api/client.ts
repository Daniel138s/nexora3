import type { PageMeta, Session } from "./types";

const LOCALHOST_DEV = typeof window !== "undefined"
  && (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1");
// In local dev, call the API directly instead of through the Next rewrite
// proxy, whose ~30s ceiling aborts long chat streams. NEXT_PUBLIC_API_URL
// always wins when set.
const BASE = process.env.NEXT_PUBLIC_API_URL ?? (LOCALHOST_DEV ? `http://${window.location.hostname}:4000/api/v1` : "/api/v1");

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
    readonly details?: { field: string; message: string }[],
    /** Server request id (envelope/SSE), shown so users can match UI errors to API logs. */
    readonly requestId?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/** The access token lives only in memory: never in localStorage (XSS-safe by design). */
let accessToken: string | null = null;
export const setAccessToken = (token: string | null) => {
  accessToken = token;
};

type AuthSyncMessage =
  | { type: "session-updated"; session: Session }
  | { type: "session-ended" };

const AUTH_CHANNEL_NAME = "nexora-auth-session";
let authChannel: BroadcastChannel | null = null;
let latestBroadcastSession: Session | null = null;
let sessionRevision = 0;

function getAuthChannel(): BroadcastChannel | null {
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") return null;
  if (!authChannel) {
    authChannel = new BroadcastChannel(AUTH_CHANNEL_NAME);
    authChannel.addEventListener("message", (event: MessageEvent<AuthSyncMessage>) => {
      const message = event.data;
      if (!message || typeof message !== "object") return;

      if (message.type === "session-updated" && message.session?.accessToken) {
        accessToken = message.session.accessToken;
        latestBroadcastSession = message.session;
        sessionRevision += 1;
        window.dispatchEvent(new CustomEvent("nexora:session-updated", { detail: message.session }));
      } else if (message.type === "session-ended") {
        accessToken = null;
        latestBroadcastSession = null;
        sessionRevision += 1;
        window.dispatchEvent(new CustomEvent("nexora:session-ended"));
      }
    });
  }
  return authChannel;
}

/** Publish a session to sibling tabs without ever sharing the refresh-token cookie. */
export function publishSession(session: Session): void {
  accessToken = session.accessToken;
  latestBroadcastSession = session;
  sessionRevision += 1;
  getAuthChannel()?.postMessage({ type: "session-updated", session } satisfies AuthSyncMessage);
}

/** Notify sibling tabs after an explicit logout. */
export function publishLogout(): void {
  accessToken = null;
  latestBroadcastSession = null;
  sessionRevision += 1;
  getAuthChannel()?.postMessage({ type: "session-ended" } satisfies AuthSyncMessage);
}

/**
 * Web Locks coordinate cookie rotation across tabs. The refresh request must be
 * sent INSIDE the lock so it reads the latest shared HttpOnly cookie after any
 * preceding tab has completed its rotation.
 */
async function withRefreshLock<T>(operation: () => Promise<T>): Promise<T> {
  if (typeof navigator !== "undefined" && navigator.locks?.request) {
    return navigator.locks.request("nexora-refresh-token", { mode: "exclusive" }, operation);
  }
  // Older browsers still retain per-tab single-flight protection below.
  return operation();
}

let onSessionExpired: (() => void) | null = null;
export const setSessionExpiredHandler = (handler: (() => void) | null) => {
  onSessionExpired = handler;
};

type RequestOptions = {
  method?: string;
  body?: unknown;
  /** false for endpoints that do not use the Bearer token (login, register, refresh, logout). */
  auth?: boolean;
  signal?: AbortSignal;
};

async function send(path: string, { method = "GET", body, auth = true, signal }: RequestOptions) {
  const headers: Record<string, string> = {
    // Required by the API's CSRF defence on cookie endpoints; harmless elsewhere.
    "x-nexora-client": "web",
  };
  // Workspace selection is a UI preference, not an authorization boundary. The API
  // still verifies membership for every request that carries this identifier.
  if (typeof window !== "undefined") {
    try {
      const workspaceId = window.localStorage.getItem("nexora-workspace-id");
      if (workspaceId) headers["x-workspace-id"] = workspaceId;
    } catch { /* Storage may be unavailable; the API falls back to the personal workspace. */ }
  }
  if (body !== undefined) headers["content-type"] = "application/json";
  if (auth && accessToken) headers.authorization = `Bearer ${accessToken}`;

  try {
    return await fetch(`${BASE}${path}`, {
      method,
      headers,
      credentials: "same-origin",
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      ...(signal ? { signal } : {}),
    });
  } catch (error) {
    // Transport failure (API down/restarting, proxy 502 without a body,
    // connection reset): surface a typed error callers can localize instead
    // of a raw "Failed to fetch". User aborts keep their AbortError identity.
    if (signal?.aborted || (error instanceof Error && error.name === "AbortError")) throw error;
    throw new ApiError("Network request failed", 0, "NETWORK_ERROR");
  }
}

async function readBody<T>(res: Response): Promise<{ data: T; meta?: PageMeta }> {
  if (res.status === 204) return { data: undefined as T };
  const json = await res.json().catch(() => null);

  if (!res.ok || !json?.success) {
    const error = json?.error;
    throw new ApiError(
      error?.message ?? `Something went wrong (HTTP ${res.status}). Please try again.`,
      res.status,
      error?.code ?? "UNKNOWN",
      error?.details,
      typeof error?.requestId === "string" ? error.requestId : undefined,
    );
  }
  return { data: json.data as T, meta: json.meta };
}

/**
 * Refresh tokens are single-use. Requests are deduplicated within a tab and
 * serialized across tabs with Web Locks; BroadcastChannel shares only the
 * short-lived access token, never the HttpOnly refresh-token value.
 */
let refreshInFlight: Promise<Session> | null = null;

export function refreshSession(): Promise<Session> {
  // Start listening before entering the cross-tab lock so a sibling tab can
  // publish its freshly rotated access token while this tab is waiting.
  getAuthChannel();
  refreshInFlight ??= (async () => {
    const revisionAtRequest = sessionRevision;
    try {
      return await withRefreshLock(async () => {
        // A sibling tab may have refreshed while this tab waited for the lock.
        // Reuse its short-lived access token instead of rotating the cookie again.
        if (sessionRevision > revisionAtRequest && latestBroadcastSession) {
          accessToken = latestBroadcastSession.accessToken;
          return latestBroadcastSession;
        }

        const res = await send("/auth/refresh", { method: "POST", auth: false });
        const { data } = await readBody<Session>(res);
        publishSession(data);
        return data;
      });
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

async function sendWithRefresh(path: string, options: RequestOptions): Promise<Response> {
  let res = await send(path, options);

  // Expired access token: refresh once and retry the original request.
  if (res.status === 401 && options.auth !== false) {
    try {
      await refreshSession();
      res = await send(path, options);
      if (res.status === 401) {
        accessToken = null;
        onSessionExpired?.();
      }
    } catch (error) {
      // A 401 from refresh means the session is invalid. Network/5xx failures are
      // transient and must not erase a still-valid in-memory session.
      if (error instanceof ApiError && error.status === 401) {
        accessToken = null;
        onSessionExpired?.();
      } else {
        throw error;
      }
    }
  }
  return res;
}

async function request<T>(path: string, options: RequestOptions = {}) {
  return readBody<T>(await sendWithRefresh(path, options));
}

type SseEvent = { event: string; data: string };

function parseSseBlock(block: string): SseEvent | null {
  let event = "message";
  const data: string[] = [];
  for (const line of block.split("\n")) {
    if (line.startsWith("event:")) event = line.slice(6).trim();
    else if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
  }
  return data.length ? { event, data: data.join("\n") } : null;
}

/**
 * POST that answers with server-sent events: `delta` events carry text as it is generated and a
 * final `done` event carries the result. A plain JSON response (older server, proxy that buffers
 * or strips streaming) is accepted too, so callers get the same result either way.
 */
async function stream<T>(path: string, body: unknown, onDelta?: (text: string) => void, signal?: AbortSignal): Promise<T> {
  const res = await sendWithRefresh(path, { method: "POST", body, ...(signal ? { signal } : {}) });
  const type = res.headers.get("content-type") ?? "";
  if (!res.ok || !type.includes("text/event-stream") || !res.body) return (await readBody<T>(res)).data;

  const reader = res.body.getReader();
  const abortReader = () => { void reader.cancel(signal?.reason).catch(() => undefined); };
  if (signal?.aborted) abortReader();
  else signal?.addEventListener("abort", abortReader, { once: true });
  const decoder = new TextDecoder();
  let buffer = "";
  let result: T | undefined;
  try {
  for (;;) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value, { stream: !done }).replace(/\r\n/g, "\n");
    let boundary = buffer.indexOf("\n\n");
    while (boundary !== -1) {
      const parsed = parseSseBlock(buffer.slice(0, boundary));
      buffer = buffer.slice(boundary + 2);
      boundary = buffer.indexOf("\n\n");
      if (!parsed) continue;
      const payload = JSON.parse(parsed.data) as Record<string, unknown>;
      if (parsed.event === "delta" && typeof payload.text === "string") onDelta?.(payload.text);
      else if (parsed.event === "done") result = payload as T;
      else if (parsed.event === "error") {
        throw new ApiError(String(payload.message ?? "The assistant could not finish this reply."), 502, String(payload.code ?? "AI_PROVIDER_ERROR"), undefined, typeof payload.requestId === "string" ? payload.requestId : undefined);
      }
    }
    if (done) break;
  }
  if (signal?.aborted) throw new DOMException("The request was cancelled.", "AbortError");
  if (result === undefined) throw new ApiError("The reply was interrupted. Please try again.", 502, "STREAM_INTERRUPTED");
  return result;
  } catch (error) {
    if (signal?.aborted || (error instanceof Error && error.name === "AbortError")) throw error;
    if (error instanceof ApiError) throw error;
    throw new ApiError("Network request failed", 0, "NETWORK_ERROR");
  } finally {
    signal?.removeEventListener("abort", abortReader);
    if (signal?.aborted) await reader.cancel().catch(() => undefined);
  }
}

export const api = {
  stream,
  get: async <T>(path: string) => (await request<T>(path)).data,
  page: <T>(path: string) => request<T>(path),
  post: async <T>(path: string, body?: unknown, options: { auth?: boolean } = {}) =>
    (await request<T>(path, { method: "POST", body, ...options })).data,
  patch: async <T>(path: string, body: unknown) =>
    (await request<T>(path, { method: "PATCH", body })).data,
  delete: async (path: string) => {
    await request<void>(path, { method: "DELETE" });
  },
};
