import type { AlphaExchangeNotification, NotificationState } from "@/types/alpha-exchange";
import { runClientRequest } from "@/lib/client-request-deadline";
import { dismissConfirmedBrowserNotifications } from "./browser-notification-dismissal";

type SavedState = Extract<NotificationState, "read" | "archived">;
type Acknowledgement = { version: number; state: SavedState; updatedAt: number; confirmed: boolean; previous?: Acknowledgement };
type BulkAcknowledgement = { ids: Set<string>; countedIds: Set<string>; unreadCount: number; confirmed: boolean };

export type NotificationReadReceipt = {
  notification?: Pick<AlphaExchangeNotification, "id" | "updatedAt" | "createdAt"> & Partial<Pick<AlphaExchangeNotification, "userId" | "isRead" | "state">>;
  success?: boolean;
  userId?: string;
  updatedAt?: string;
  notificationIds?: string[];
  visibleNotificationIds?: string[];
  affectedUnreadCount?: number;
};

export type NotificationReadMutation = {
  version: number;
  ids: Set<string>;
  state: SavedState;
};

function notificationRevision(notification: Pick<AlphaExchangeNotification, "updatedAt" | "createdAt">) {
  const value = Date.parse(notification.updatedAt ?? notification.createdAt);
  return Number.isFinite(value) ? value : 0;
}

function readState(notification: AlphaExchangeNotification): NotificationState {
  return notification.state === "archived" ? "archived" : notification.isRead || notification.state === "read" ? "read" : "unread";
}

/**
 * Account-scoped acknowledgements outlive limited or delayed snapshots.
 * Only a newer server revision may explicitly reopen an acknowledged item.
 * The owner notification record remains the durable source across page loads.
 */
export class NotificationReadReconciler {
  private sequence = 0;
  private acknowledgements = new Map<string, Acknowledgement>();
  private bulkAcknowledgements = new Map<number, BulkAcknowledgement>();

  begin(notifications: AlphaExchangeNotification[], state: SavedState, unreadCount?: number): NotificationReadMutation {
    const version = ++this.sequence;
    const ids = new Set(notifications.map((item) => item.id));
    for (const notification of notifications) {
      this.acknowledgements.set(notification.id, {
        version, state, confirmed: false, updatedAt: notificationRevision(notification),
        previous: this.acknowledgements.get(notification.id),
      });
    }
    if (unreadCount !== undefined) {
      this.bulkAcknowledgements.set(version, { ids, countedIds: new Set(ids), unreadCount: Math.max(0, unreadCount), confirmed: false });
    }
    return { version, ids, state };
  }

  confirm(mutation: NotificationReadMutation, receipt?: NotificationReadReceipt | null) {
    const exactIds = Array.isArray(receipt?.notificationIds)
      ? new Set(receipt.notificationIds.filter((id): id is string => typeof id === "string" && id.length > 0))
      : null;
    // A bulk receipt omits an item updated after its server cutoff. Restore its
    // prior acknowledgement instead of swallowing that newer generation.
    if (exactIds) {
      for (const id of mutation.ids) {
        if (!exactIds.has(id)) this.restore(mutation, id);
      }
    }
    const ids = exactIds ?? mutation.ids;
    const serverTimestamp = receipt?.updatedAt ? Date.parse(receipt.updatedAt) : 0;
    for (const id of ids) {
      // Preserve confirmations beneath a newer pending action. If that later
      // action fails, rollback must reveal the earlier successful save.
      let parent: Acknowledgement | undefined;
      let current = this.acknowledgements.get(id);
      while (current && current.version > mutation.version) { parent = current; current = current.previous; }
      const itemTimestamp = receipt?.notification?.id === id ? notificationRevision(receipt.notification) : 0;
      const acknowledgement: Acknowledgement = current?.version === mutation.version
        ? current : { version: mutation.version, state: mutation.state, confirmed: false, updatedAt: 0, previous: current };
      acknowledgement.state = mutation.state;
      acknowledgement.confirmed = true;
      acknowledgement.updatedAt = Math.max(acknowledgement.updatedAt, Number.isFinite(serverTimestamp) ? serverTimestamp : 0, itemTimestamp);
      if (parent) parent.previous = acknowledgement;
      else this.acknowledgements.set(id, acknowledgement);
    }
    const bulk = this.bulkAcknowledgements.get(mutation.version);
    if (bulk) {
      bulk.ids = new Set(ids);
      const visibleIds = Array.isArray(receipt?.visibleNotificationIds)
        ? receipt.visibleNotificationIds.filter((id) => typeof id === "string" && ids.has(id))
        : [...ids];
      bulk.countedIds = new Set(visibleIds);
      if (exactIds) {
        bulk.unreadCount = typeof receipt?.affectedUnreadCount === "number" && Number.isSafeInteger(receipt.affectedUnreadCount)
          ? Math.max(0, receipt.affectedUnreadCount) : bulk.countedIds.size;
      }
      bulk.confirmed = true;
    }
  }

  fail(mutation: NotificationReadMutation) {
    for (const id of mutation.ids) this.restore(mutation, id);
    this.bulkAcknowledgements.delete(mutation.version);
  }

  private restore(mutation: NotificationReadMutation, id: string) {
    let parent: Acknowledgement | undefined;
    let current = this.acknowledgements.get(id);
    while (current && current.version > mutation.version) { parent = current; current = current.previous; }
    if (current?.version !== mutation.version) return;
    if (parent) parent.previous = current.previous;
    else if (current.previous) this.acknowledgements.set(id, current.previous);
    else this.acknowledgements.delete(id);
  }

  private effectiveAcknowledgement(id: string, includePending: boolean) {
    let acknowledgement = this.acknowledgements.get(id);
    while (acknowledgement && !includePending && !acknowledgement.confirmed) acknowledgement = acknowledgement.previous;
    return acknowledgement;
  }

  private discardThrough(id: string, acknowledgement: Acknowledgement) {
    const latest = this.acknowledgements.get(id);
    if (latest === acknowledgement) { this.acknowledgements.delete(id); return; }
    let parent = latest;
    while (parent && parent.previous !== acknowledgement) parent = parent.previous;
    if (parent) parent.previous = undefined;
  }

  reconcile(notifications: AlphaExchangeNotification[], unreadCount: number, includePending = true) {
    const suppressedUnreadIds = new Set<string>();
    const reconciled = notifications.map((notification) => {
      const acknowledgement = this.effectiveAcknowledgement(notification.id, includePending);
      if (!acknowledgement) return notification;
      const incomingState = readState(notification);
      const revision = notificationRevision(notification);
      if (acknowledgement.confirmed && revision > acknowledgement.updatedAt) {
        if (incomingState === "unread" || (acknowledgement.state === "archived" && incomingState === "read")) {
          this.discardThrough(notification.id, acknowledgement);
          return notification;
        }
        acknowledgement.updatedAt = revision;
        if (incomingState === "archived") acknowledgement.state = "archived";
      }
      if (incomingState === "unread") suppressedUnreadIds.add(notification.id);
      return { ...notification, isRead: true, state: acknowledgement.state };
    });

    // A snapshot page may hold only 20 of the rows cleared by mark-all. Its
    // total still needs the complete receipt adjustment, without hiding new IDs.
    const correctedIds = new Set<string>();
    const coveredRawIds = new Set<string>();
    let legacyBulkCorrection = 0;
    for (const [version, bulk] of this.bulkAcknowledgements) {
      const belongsToBulk = (id: string) => this.effectiveAcknowledgement(id, includePending)?.version === version;
      // A later real event may reopen and then acknowledge the same row again.
      // Its newer acknowledgement cannot reactivate an older bulk's count.
      if ((!bulk.confirmed && !includePending)
        || ![...bulk.ids].some((id) => suppressedUnreadIds.has(id) && belongsToBulk(id))) continue;
      for (const id of bulk.ids) if (belongsToBulk(id)) coveredRawIds.add(id);
      for (const id of bulk.countedIds) {
        if (belongsToBulk(id)) correctedIds.add(id);
      }
      legacyBulkCorrection = Math.max(legacyBulkCorrection, Math.max(0, bulk.unreadCount - bulk.countedIds.size));
    }
    // Raw sibling rows are all acknowledged, but the API counts their one
    // canonical visible event once. Do not subtract each raw row from the badge.
    for (const id of suppressedUnreadIds) if (!coveredRawIds.has(id)) correctedIds.add(id);
    const visibleUnread = reconciled.filter((notification) => readState(notification) === "unread").length;
    const serverUnread = Number.isFinite(unreadCount) ? Math.max(0, Math.trunc(unreadCount)) : visibleUnread;
    return {
      notifications: reconciled,
      unreadCount: Math.max(visibleUnread, serverUnread - correctedIds.size - legacyBulkCorrection, 0),
    };
  }
}

/** Never retry a write automatically: a timeout may follow a committed save. */
export async function saveNotificationReadAction(url: string, body: { isRead?: boolean; action?: string }, scope?: { userId: string; isCurrent?: () => boolean }) {
  return runClientRequest(new AbortController(), 15_000, async (signal) => {
    const response = await fetch(url, {
      method: "PATCH", signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error("notification_save_failed");
    // Older servers return success without a receipt; preserve compatibility
    // while preferring the current server's exact acknowledgement revision.
    if (typeof response.json !== "function") return null;
    try {
      const receipt = await response.json() as NotificationReadReceipt;
      if (scope && (body.isRead === true || body.action === "dismiss" || body.action === "mark_all_read")) {
        void dismissConfirmedBrowserNotifications(receipt, scope);
      }
      return receipt;
    } catch { return null; }
  });
}
