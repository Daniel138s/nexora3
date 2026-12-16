/* NEXORA Web Push service worker. No third-party scripts or cached auth data. */
self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { title: "NEXORA", body: event.data?.text?.() ?? "You have an update." };
  }

  if (!payload || typeof payload !== "object" || Array.isArray(payload)) payload = {};
  const title = typeof payload.title === "string" ? payload.title : "NEXORA";
  const options = {
    body: typeof payload.body === "string" ? payload.body : "You have an update.",
    tag: typeof payload.tag === "string" ? payload.tag : undefined,
    renotify: false,
    data: {
      url: typeof payload.url === "string" && payload.url.startsWith("/") ? payload.url : "/assistant",
      kind: typeof payload.kind === "string" ? payload.kind : "update",
    },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const requested = new URL(event.notification.data?.url ?? "/assistant", self.location.origin);
  const target = (requested.origin === self.location.origin ? requested : new URL("/assistant", self.location.origin)).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of windows) {
      let sameOrigin = false;
      try { sameOrigin = new URL(client.url).origin === self.location.origin; } catch { sameOrigin = false; }
      if (sameOrigin && "focus" in client) {
        await client.focus();
        if ("navigate" in client) await client.navigate(target);
        return;
      }
    }
    await self.clients.openWindow(target);
  })());
});

self.addEventListener("pushsubscriptionchange", (event) => {
  // The server keeps subscriptions by endpoint. Browsers that rotate a
  // subscription require the user to re-enable notifications in Settings.
  event.waitUntil(self.registration.showNotification("NEXORA", {
    body: "Your notification connection changed. Open NEXORA Settings to reconnect this device.",
    tag: "nexora-subscription-changed",
    data: { url: "/settings" },
  }));
});
