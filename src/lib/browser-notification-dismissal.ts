"use client";

import type { NotificationReadReceipt } from "./notification-read-reconciliation";

type ReadScope = { userId: string; isCurrent?: () => boolean };
type PushState = { userId?: string; notifications?: { id: string; userId: string; revision: string; isRead: boolean }[] };
export type ConfirmedNotificationReads = { userId: string; notifications: { id: string; revision: string }[] };
export const CONFIRMED_NOTIFICATION_READS_EVENT = "alpha:notification-read-confirmed";

function committedReads(receipt: NotificationReadReceipt | null | undefined, userId: string) {
  const notification = receipt?.notification;
  if (notification?.userId === userId && (notification.isRead === true || notification.state === "read" || notification.state === "archived")) {
    const revision = notification.updatedAt ?? notification.createdAt;
    return typeof notification.id === "string" && Number.isFinite(Date.parse(revision))
      ? [{ id: notification.id, revision }] : [];
  }
  if (receipt?.success === true && receipt.userId === userId && typeof receipt.updatedAt === "string"
    && Number.isFinite(Date.parse(receipt.updatedAt)) && Array.isArray(receipt.notificationIds)) {
    return [...new Set(receipt.notificationIds.filter(id => typeof id === "string" && id.length > 0 && id.length <= 512))]
      .map(id => ({ id, revision: receipt.updatedAt! }));
  }
  return [];
}

function ownsWorker(registration: ServiceWorkerRegistration) {
  const worker = registration.active ?? registration.waiting ?? registration.installing;
  if (!worker) return false;
  try {
    const url = new URL(worker.scriptURL, window.location.origin);
    return url.origin === window.location.origin && url.pathname === "/alpha-push-sw.js";
  } catch { return false; }
}

function displayedIdentity(notification: Notification, userId: string) {
  const data = notification.data as { notificationId?: unknown; userId?: unknown; notificationRevision?: unknown } | null;
  const modern = typeof data?.notificationId === "string";
  if (modern && data?.userId !== userId) return null;
  const id = modern ? data.notificationId as string : notification.tag;
  // Old workers retained only the exact tag. Never use a truncated-prefix match,
  // or guess a generation when the browser does not expose its timestamp.
  const revision = modern && typeof data?.notificationRevision === "string"
    ? Date.parse(data.notificationRevision) : !modern ? (notification as Notification & { timestamp?: number }).timestamp : NaN;
  return typeof id === "string" && id.length > 0 && id.length <= 512
    && typeof revision === "number" && Number.isFinite(revision) && revision > 0 ? { id, revision } : null;
}

async function reconcileBrowserNotifications(scope: ReadScope, reads?: { id: string; revision: string }[]) {
  const current = () => Boolean(scope.userId) && scope.isCurrent?.() !== false;
  try {
    if (!current() || typeof navigator === "undefined" || !navigator.serviceWorker?.getRegistrations) return;
    if (reads && !reads.length) return;
    const registrations = (await navigator.serviceWorker.getRegistrations()).filter(ownsWorker);
    if (!current() || !registrations.length) return;
    for (const registration of registrations) {
      // Upgrade the notification-only worker without replacing its subscription.
      if (typeof registration.update === "function") void registration.update().catch(() => undefined);
    }
    const requested = new Map(reads?.map(read => [read.id, Date.parse(read.revision)]));
    if (!reads) {
      // On an existing inbox refresh, reconcile a bounded snapshot of this
      // device's tray. This is an authenticated read, never a fabricated PATCH.
      for (const registration of registrations) {
        if (!current() || requested.size >= 200) break;
        if (typeof registration.getNotifications !== "function") continue;
        const displayed = await registration.getNotifications();
        if (!current()) return;
        for (const notification of displayed) {
          const identity = displayedIdentity(notification, scope.userId);
          if (identity) requested.set(identity.id, Infinity);
          if (requested.size >= 200) break;
        }
      }
    }
    const ids = [...requested.keys()];
    for (let start = 0; start < ids.length; start += 200) {
      const batch = ids.slice(start, start + 200);
      if (!current()) return;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5_000);
      let state: PushState;
      try {
        const response = await fetch("/api/alpha-exchange/browser-push-state", {
          method: "POST", credentials: "same-origin", cache: "no-store", signal: controller.signal,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ expectedUserId: scope.userId, notificationIds: batch }),
        });
        if (!response.ok || !current()) return;
        state = await response.json() as PushState;
      } finally { clearTimeout(timer); }
      if (!current() || state.userId !== scope.userId || !Array.isArray(state.notifications)) return;
      const cutoffs = new Map<string, number>();
      for (const item of state.notifications) {
        const revision = Date.parse(item.revision);
        const acknowledgedAt = requested.get(item.id);
        if (!batch.includes(item.id) || acknowledgedAt === undefined || item.userId !== scope.userId
          || item.isRead !== true || !Number.isFinite(revision)) continue;
        if (reads && revision < acknowledgedAt) continue;
        cutoffs.set(item.id, Math.min(revision, acknowledgedAt));
      }
      if (!cutoffs.size) continue;
      for (const registration of registrations) {
        if (!current() || typeof registration.getNotifications !== "function") return;
        const displayed = await registration.getNotifications();
        if (!current()) return;
        for (const notification of displayed) {
          if (!current()) return;
          const identity = displayedIdentity(notification, scope.userId);
          if (!identity) continue;
          const cutoff = cutoffs.get(identity.id);
          if (cutoff !== undefined && identity.revision <= cutoff) notification.close();
        }
      }
    }
  } catch { /* A tray/API failure must not undo a successful in-app read. */ }
}

/** A device tray is changed only after a matching committed acknowledgement. */
export async function dismissConfirmedBrowserNotifications(receipt: NotificationReadReceipt | null | undefined, scope: ReadScope) {
  const reads = committedReads(receipt, scope.userId);
  if (reads.length && scope.userId && scope.isCurrent?.() !== false && typeof window !== "undefined") {
    // Installed native shells do not necessarily support service workers. The
    // bridge may use this receipt hint, but must independently verify the current
    // authenticated read state before closing anything in the OS tray.
    window.dispatchEvent(new CustomEvent<ConfirmedNotificationReads>(CONFIRMED_NOTIFICATION_READS_EVENT, {
      detail: { userId: scope.userId, notifications: reads },
    }));
  }
  await reconcileBrowserNotifications(scope, reads);
}

/** Clear previously read tray entries when the existing inbox fetch resumes. */
export async function reconcilePresentedBrowserNotifications(scope: ReadScope) {
  await reconcileBrowserNotifications(scope);
}
