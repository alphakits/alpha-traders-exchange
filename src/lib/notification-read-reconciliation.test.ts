import { describe, expect, it } from "vitest";
import type { AlphaExchangeNotification } from "@/types/alpha-exchange";
import { NotificationReadReconciler } from "@/lib/notification-read-reconciliation";

const createdAt = "2026-11-28T06:00:00.000Z";
const readAt = "2026-11-28T06:01:00.000Z";
const laterAt = "2026-11-28T06:02:00.000Z";
const item = (id: string, overrides: Partial<AlphaExchangeNotification> = {}): AlphaExchangeNotification => ({
  id, userId: "owner-1", category: "system", title: "An update", message: "An update is available.",
  createdAt, updatedAt: createdAt, isRead: false, state: "unread", ...overrides,
});

describe("saved notification acknowledgement reconciliation", () => {
  it.each(["read", "archived"] as const)("keeps a saved %s ahead of stale snapshots and limited pages", (state) => {
    const reconciler = new NotificationReadReconciler();
    const notification = item("old");
    const mutation = reconciler.begin([notification], state);
    reconciler.confirm(mutation, { notification: { ...notification, updatedAt: readAt } });
    expect(reconciler.reconcile([], 0).unreadCount).toBe(0);
    const result = reconciler.reconcile([notification], 1);
    expect(result.notifications[0]).toMatchObject({ isRead: true, state });
    expect(result.unreadCount).toBe(0);
    expect(reconciler.reconcile([notification], 1).unreadCount).toBe(0);
  });

  it("accepts an explicitly newer unread revision", () => {
    const reconciler = new NotificationReadReconciler();
    const notification = item("old");
    const mutation = reconciler.begin([notification], "read");
    reconciler.confirm(mutation, { notification: { ...notification, updatedAt: readAt } });
    const reopened = item("old", { updatedAt: laterAt });
    expect(reconciler.reconcile([reopened], 1)).toEqual({ notifications: [reopened], unreadCount: 1 });
  });

  it("uses exact bulk receipts for unloaded rows and preserves new IDs", () => {
    const reconciler = new NotificationReadReconciler();
    const ids = Array.from({ length: 37 }, (_, index) => "old-" + index);
    const mutation = reconciler.begin([item(ids[0])], "read", 37);
    reconciler.confirm(mutation, { updatedAt: readAt, notificationIds: ids });
    const fresh = item("new", { createdAt: laterAt, updatedAt: laterAt });
    const result = reconciler.reconcile([item(ids[20]), fresh], 38);
    expect(result.notifications[0].isRead).toBe(true);
    expect(result.notifications[1]).toEqual(fresh);
    expect(result.unreadCount).toBe(1);
  });

  it("does not acknowledge a newer generation excluded from the bulk receipt", () => {
    const reconciler = new NotificationReadReconciler();
    const original = item("updated");
    const mutation = reconciler.begin([original], "read", 1);
    reconciler.confirm(mutation, { updatedAt: readAt, notificationIds: [] });
    const fresh = item("updated", { updatedAt: laterAt });
    expect(reconciler.reconcile([fresh], 1)).toEqual({ notifications: [fresh], unreadCount: 1 });
  });

  it("keeps new IDs unread while a bulk write is pending", () => {
    const reconciler = new NotificationReadReconciler();
    const old = item("old"), fresh = item("new");
    reconciler.begin([old], "read", 37);
    const result = reconciler.reconcile([old, fresh], 38);
    expect(result.notifications[0].isRead).toBe(true);
    expect(result.notifications[1].isRead).toBe(false);
    expect(result.unreadCount).toBe(1);
  });

  it("does not invent confirmation in a nonoptimistic surface and restores failed writes", () => {
    const reconciler = new NotificationReadReconciler();
    const notification = item("old");
    const mutation = reconciler.begin([notification], "read");
    expect(reconciler.reconcile([notification], 1, false).notifications[0].isRead).toBe(false);
    expect(reconciler.reconcile([notification], 1).notifications[0].isRead).toBe(true);
    reconciler.fail(mutation);
    expect(reconciler.reconcile([notification], 1)).toEqual({ notifications: [notification], unreadCount: 1 });
  });

  it("does not let an older failed mutation undo a newer acknowledgement", () => {
    const reconciler = new NotificationReadReconciler();
    const notification = item("old");
    const first = reconciler.begin([notification], "read");
    const second = reconciler.begin([notification], "archived");
    reconciler.confirm(second, { notification: { ...notification, updatedAt: readAt } });
    reconciler.fail(first);
    expect(reconciler.reconcile([notification], 1).notifications[0].state).toBe("archived");
  });

  it("does not reuse another account's acknowledgement state", () => {
    const previousAccount = new NotificationReadReconciler();
    const notification = item("old");
    previousAccount.confirm(previousAccount.begin([notification], "read"), { updatedAt: readAt });
    const nextAccount = new NotificationReadReconciler();
    expect(nextAccount.reconcile([notification], 1).notifications[0].isRead).toBe(false);
  });
});

describe("overlapping acknowledgement rollback", () => {
  it.each(["read", "archived"] as const)("retains an earlier successful %s when a later bulk write fails", (state) => {
    const reconciler = new NotificationReadReconciler();
    const notification = item("overlap");
    const first = reconciler.begin([notification], state);
    const bulk = reconciler.begin([notification], "read", 1);
    reconciler.confirm(first, { notification: { ...notification, updatedAt: readAt } });
    expect(reconciler.reconcile([notification], 1, false).notifications[0].state).toBe(state);
    reconciler.fail(bulk);
    const result = reconciler.reconcile([notification], 1, false);
    expect(result.notifications[0].state).toBe(state);
    expect(result.unreadCount).toBe(0);
  });

  it("retains an unloaded row acknowledged by bulk when a newer single write fails", () => {
    const reconciler = new NotificationReadReconciler();
    const bulk = reconciler.begin([item("loaded")], "read", 2);
    const notification = item("unloaded");
    const later = reconciler.begin([notification], "archived");
    reconciler.confirm(bulk, { updatedAt: readAt, notificationIds: ["loaded", "unloaded"] });
    reconciler.fail(later);
    expect(reconciler.reconcile([notification], 1, false).notifications[0].state).toBe("read");
  });
});

describe("canonical notification count receipts", () => {
  it("counts duplicate owner rows once and preserves new off-page unread items", () => {
    const reconciler = new NotificationReadReconciler();
    const canonical = item("canonical");
    const mutation = reconciler.begin([canonical], "read", 1);
    reconciler.confirm(mutation, {
      updatedAt: readAt, notificationIds: ["canonical", "legacy-sibling"],
      visibleNotificationIds: ["canonical"], affectedUnreadCount: 1,
    });
    const result = reconciler.reconcile([canonical], 6);
    expect(result.notifications[0].isRead).toBe(true);
    expect(result.unreadCount).toBe(5);
    expect(reconciler.reconcile([item("legacy-sibling")], 6).unreadCount).toBe(5);
  });
});

describe("consecutive bulk acknowledgement revisions", () => {
  it("does not reuse an earlier bulk count after a new event reopens the same row", () => {
    const reconciler = new NotificationReadReconciler();
    const firstA = item("bulk-a"), firstB = item("bulk-b");
    const first = reconciler.begin([firstA, firstB], "read", 2);
    reconciler.confirm(first, {
      updatedAt: readAt, notificationIds: ["bulk-a", "bulk-b"],
      visibleNotificationIds: ["bulk-a", "bulk-b"], affectedUnreadCount: 2,
    });
    const readA = item("bulk-a", { isRead: true, state: "read", updatedAt: readAt });
    const reopenedB = item("bulk-b", { updatedAt: laterAt });
    expect(reconciler.reconcile([readA, reopenedB], 6).unreadCount).toBe(6);
    const second = reconciler.begin([reopenedB], "read", 6);
    reconciler.confirm(second, {
      updatedAt: "2026-11-28T06:03:00.000Z", notificationIds: ["bulk-b"],
      visibleNotificationIds: ["bulk-b"], affectedUnreadCount: 1,
    });
    const result = reconciler.reconcile([readA, reopenedB], 6);
    expect(result.notifications.every((notification) => notification.isRead)).toBe(true);
    expect(result.unreadCount).toBe(5);
  });
});
