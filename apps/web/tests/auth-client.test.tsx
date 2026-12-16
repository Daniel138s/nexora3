import { afterEach, describe, expect, it, vi } from "vitest";

let originalLocksDescriptor: PropertyDescriptor | undefined;

const channelPeers = new Map<string, Set<FakeBroadcastChannel>>();

class FakeBroadcastChannel extends EventTarget implements BroadcastChannel {
  readonly name: string;
  onmessage: ((this: BroadcastChannel, event: MessageEvent) => unknown) | null = null;
  onmessageerror: ((this: BroadcastChannel, event: MessageEvent) => unknown) | null = null;

  constructor(name: string) {
    super();
    this.name = name;
    const peers = channelPeers.get(name) ?? new Set<FakeBroadcastChannel>();
    peers.add(this);
    channelPeers.set(name, peers);
  }

  postMessage(message: unknown): void {
    for (const peer of channelPeers.get(this.name) ?? []) {
      if (peer === this) continue;
      queueMicrotask(() => peer.dispatchEvent(new MessageEvent("message", { data: message })));
    }
  }

  close(): void {
    channelPeers.get(this.name)?.delete(this);
  }

  addEventListener(
    type: string,
    callback: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ): void {
    super.addEventListener(type, callback, options);
  }

  removeEventListener(
    type: string,
    callback: EventListenerOrEventListenerObject | null,
    options?: boolean | EventListenerOptions,
  ): void {
    super.removeEventListener(type, callback, options);
  }
}

function createSharedLockManager(): LockManager {
  let tail: Promise<void> = Promise.resolve();

  const request = (
    _name: string,
    _options: LockOptions,
    callback: LockGrantedCallback<unknown>,
  ): Promise<unknown> => {
    const current = tail.then(() => callback(null));
    tail = current.then(() => undefined, () => undefined);
    return current;
  };

  return {
    request,
    query: async () => ({ held: [], pending: [] }),
  } as unknown as LockManager;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const peers of channelPeers.values()) {
    for (const peer of peers) peer.close();
  }
  channelPeers.clear();
  if (originalLocksDescriptor) Object.defineProperty(navigator, "locks", originalLocksDescriptor);
  else Reflect.deleteProperty(navigator, "locks");
  originalLocksDescriptor = undefined;
  vi.resetModules();
});

describe("cross-tab authentication coordination", () => {
  it("shares one refresh across two tabs using Web Locks and BroadcastChannel", async () => {
    originalLocksDescriptor = Object.getOwnPropertyDescriptor(navigator, "locks");
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: createSharedLockManager(),
    });
    vi.stubGlobal("BroadcastChannel", FakeBroadcastChannel);

    const session = {
      user: {
        id: "user-1",
        email: "ada@example.com",
        name: "Ada",
        timezone: "Europe/Berlin",
        role: "user",
        emailVerified: true,
        emailVerifiedAt: "2026-01-01T00:00:00.000Z",
        createdAt: "2026-01-01T00:00:00.000Z",
      },
      accessToken: "access-token-1",
    };

    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(JSON.stringify({ success: true, data: session }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    // Load the client module twice to model independent JavaScript contexts in
    // two browser tabs while sharing the browser's lock and BroadcastChannel.
    const tabA = await import("@/lib/api/client");
    vi.resetModules();
    const tabB = await import("@/lib/api/client");

    const first = tabA.refreshSession();
    const second = tabB.refreshSession();
    const [sessionA, sessionB] = await Promise.all([first, second]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sessionA.accessToken).toBe("access-token-1");
    expect(sessionB.accessToken).toBe("access-token-1");

    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe("/api/v1/auth/refresh");
    expect(init?.credentials).toBe("same-origin");
    expect((init?.headers as Record<string, string>)?.["x-nexora-client"]).toBe("web");

  });
});
