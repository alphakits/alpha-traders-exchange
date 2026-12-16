// No fetch interception, offline cache or links supplied by publishers.
self.addEventListener("install", event => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));

function reminder(at) {
  // A retry or late wake-up may arrive well past the original threshold.
  if (typeof at === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(at)) {
    try {
      const local = new Intl.DateTimeFormat("en-GB", {
        month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", timeZoneName: "short",
      }).format(new Date(at));
      return "Scheduled release · " + local;
    } catch { /* Invalid dates or unsupported formatter. */ }
  }
  return "Scheduled release reminder.";
}

self.addEventListener("push", event => {
  let payload = {};
  try { payload = event.data.json() || {}; } catch { /* Still display on Safari. */ }
  const tag = typeof payload.tag === "string" && /^[a-f0-9]{32}$/.test(payload.tag) ? payload.tag : "update";
  const body = payload.kind === "test" ? "Test alert. Confirm receipt on this device."
    : payload.kind === "health" ? "A monitored source needs attention."
    : [5,15,60].includes(payload.minutes) ? reminder(payload.scheduledAt)
    : "A new market update is available.";
  event.waitUntil(self.registration.showNotification("Alpha Intelligence", {
    tag: "intel-" + tag, renotify: false, body, icon: "/images/brand/alpha-traders-logo-192.png"
  }));
});
self.addEventListener("notificationclick", event => {
  event.notification.close();
  event.waitUntil(self.clients.openWindow("/en/admin/intelligence"));
});
