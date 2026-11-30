/* Notification-only worker: no fetch interception or authenticated-page cache. */
self.addEventListener("install", event => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));

async function committedState(id, expectedUserId) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch("/api/alpha-exchange/browser-push-state", {
      method: "POST", credentials: "same-origin", cache: "no-store", signal: controller.signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ notificationIds: [id], ...(expectedUserId ? { expectedUserId } : {}) }),
    });
    if ([401, 403, 409].includes(response.status)) return { revoked: true };
    if (!response.ok) return null;
    const body = await response.json();
    if (!body || typeof body.userId !== "string" || (expectedUserId && body.userId !== expectedUserId)
      || !Number.isFinite(Date.parse(body.sessionStartedAt)) || !Array.isArray(body.notifications)) return null;
    const notice = body.notifications.find(item => item.id === id && item.userId === body.userId);
    if (!notice) return { revoked: true };
    if (typeof notice.isRead !== "boolean" || !Number.isFinite(Date.parse(notice.revision))) return null;
    return { ...notice, sessionStartedAt: body.sessionStartedAt };
  } catch { return null; }
  finally { clearTimeout(timer); }
}

async function displayPush(payload) {
  const id = typeof payload.notificationId === "string" ? payload.notificationId : payload.tag;
  const tag = typeof payload.tag === "string" ? payload.tag.slice(0, 120) : "alpha-update";
  const modern = typeof id === "string" && id.length > 0 && id.length <= 512
    && typeof payload.userId === "string" && typeof payload.notificationRevision === "string"
    && Number.isFinite(Date.parse(payload.notificationRevision));
  const data = modern ? { url: payload.url, notificationId: id, userId: payload.userId, notificationRevision: payload.notificationRevision }
    : { url: payload.url };
  let title = typeof payload.title === "string" ? payload.title.slice(0, 150) : "Alpha Traders update";
  let options = {
    body: typeof payload.body === "string" ? payload.body.slice(0, 300) : "Open Alpha Traders to see your update.",
    icon: "/images/brand/alpha-traders-logo-192.png", badge: "/images/brand/alpha-traders-logo-192.png",
    tag, data, renotify: modern,
    ...(modern ? { timestamp: Date.parse(payload.notificationRevision) } : {}),
  };
  // Safari requires a visible notification for EVERY received push. Never wait
  // for an API, silently suppress delivery, or immediately close it on receipt.
  // A duplicate keeps the newer visible content and avoids another sound/banner.
  const existing = modern ? await self.registration.getNotifications({ tag }).catch(() => []) : [];
  const newest = existing.filter(notification => notification.data?.notificationId === id && notification.data?.userId === payload.userId
    && Date.parse(notification.data?.notificationRevision) >= Date.parse(payload.notificationRevision))
    .sort((left, right) => Date.parse(right.data.notificationRevision) - Date.parse(left.data.notificationRevision))[0];
  if (newest) {
    title = newest.title;
    options = { ...options, body: newest.body, data: newest.data, timestamp: Date.parse(newest.data.notificationRevision), renotify: false };
  }
  await self.registration.showNotification(title, options);
}

// Serialize local tray updates so an older handler cannot replace a newer generation.
let pushQueue = Promise.resolve();
self.addEventListener("push", event => {
  let payload = {};
  try { payload = event.data ? event.data.json() : {}; } catch { /* Safe fallback. */ }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) payload = {};
  pushQueue = pushQueue.catch(() => undefined).then(() => displayPush(payload));
  event.waitUntil(pushQueue.catch(() => undefined));
});

self.addEventListener("notificationclick", event => {
  const clicked = event.notification;
  const confirmRead = (async () => {
    const id = typeof clicked.data?.notificationId === "string" ? clicked.data.notificationId : clicked.tag;
    if (typeof id !== "string" || !id || id.length > 512) return;
    const owner = typeof clicked.data?.userId === "string" ? clicked.data.userId : undefined;
    const state = await committedState(id, owner);
    const revision = typeof clicked.data?.notificationRevision === "string"
      ? Date.parse(clicked.data.notificationRevision) : clicked.timestamp;
    if (state && !state.revoked && state.isRead && Number.isFinite(revision) && revision > 0
      && revision <= Date.parse(state.revision)) clicked.close();
  })();
  event.waitUntil(confirmRead.catch(() => undefined));
  let destination = new URL("/en/notifications", self.location.origin);
  try {
    const candidate = new URL(event.notification.data?.url, self.location.origin);
    if (candidate.origin === self.location.origin && /^\/(en|ar)\//.test(candidate.pathname)) destination = candidate;
  } catch { /* Never navigate to an external push payload destination. */ }
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of windows) {
      try {
        if (new URL(client.url).origin !== self.location.origin) continue;
        if (client.url === destination.href) { await client.focus(); return; }
        if ("navigate" in client) {
          const navigated = await client.navigate(destination.href);
          if (navigated) { await navigated.focus(); return; }
        }
      } catch { /* A closing tab must not lose the notification click. */ }
    }
    await self.clients.openWindow(destination.href);
  })());
});
