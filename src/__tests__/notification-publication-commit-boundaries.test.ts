// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AlphaExchangeDb, AlphaExchangeNotification } from "@/types/alpha-exchange";

vi.mock("@/lib/postgres-runtime", () => ({ getRuntimePostgresPool: () => null }));
vi.mock("@/lib/mobile-push", () => ({ scheduleMobilePushDelivery: vi.fn() }));
vi.mock("@/lib/browser-push", () => ({ scheduleBrowserPushDelivery: vi.fn() }));
vi.mock("@/lib/whatsapp-notifications", () => ({ scheduleWhatsAppNotificationDelivery: vi.fn() }));
vi.mock("@/lib/structured-logging", () => ({ logEvent: vi.fn(() => { throw new Error("Synthetic diagnostic failure"); }) }));

import { archiveReadNotifications, deleteNotification, invalidateAlphaExchangeStoreCache,
  markAllNotificationsRead, markNotificationReadState, updateNotificationState } from "@/lib/alpha-exchange-store";
import { getAlphaExchangeRepository } from "@/lib/alpha-exchange-repository";
import { subscribeRealtimeEvents, type RealtimeEvent } from "@/lib/realtime";
import { logEvent } from "@/lib/structured-logging";
import { demandTestDb } from "@/test-utils/usdt-demand-fixtures";

const at = "2026-11-30T12:00:00.000Z";
const stops: Array<() => void> = [];
function snapshot() { return globalThis.__alphaExchangeMemorySnapshot as AlphaExchangeDb; }
function notice(id: string, isRead = false, userId = "buyer"): AlphaExchangeNotification {
  return { id, userId, category: "account", title: "Synthetic account alert", message: "Synthetic update",
    state: isRead ? "read" : "unread", isRead, createdAt: at, updatedAt: at };
}
const actions = [
  { name: "single read", run: () => markNotificationReadState({ userId: "buyer", notificationId: "notice-unread", isRead: true }),
    verify: () => expect(snapshot().notifications.find(item => item.id === "notice-unread")).toMatchObject({ isRead: true, state: "read" }) },
  { name: "single archive", run: () => updateNotificationState({ userId: "buyer", notificationId: "notice-unread", state: "archived" }),
    verify: () => expect(snapshot().notifications.find(item => item.id === "notice-unread")).toMatchObject({ isRead: true, state: "archived" }) },
  { name: "bulk read", run: () => markAllNotificationsRead("buyer"),
    verify: () => expect(snapshot().notifications.find(item => item.id === "notice-unread")).toMatchObject({ isRead: true, state: "read" }) },
  { name: "archive read", run: () => archiveReadNotifications("buyer"),
    verify: () => expect(snapshot().notifications.find(item => item.id === "notice-read")).toMatchObject({ isRead: true, state: "archived" }) },
  { name: "delete", run: () => deleteNotification({ userId: "buyer", notificationId: "notice-unread" }),
    verify: () => expect(snapshot().notifications.some(item => item.id === "notice-unread")).toBe(false) },
];

beforeEach(() => {
  vi.clearAllMocks();
  const db = demandTestDb();
  for (const user of db.users) user.notificationPreferences = { inApp: true, email: false, sms: false };
  db.notifications = [notice("notice-unread"), notice("notice-read", true), notice("other-account", false, "buyer-two")];
  globalThis.__alphaExchangeMemorySnapshot = db;
  globalThis.__alphaExchangeRepositoryPromise = undefined;
  invalidateAlphaExchangeStoreCache();
});
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  vi.restoreAllMocks();
  invalidateAlphaExchangeStoreCache();
});

describe("committed notification state publication", () => {
  it.each(actions)("keeps committed $name successful with a broken subscriber and logger while healthy listeners receive it", async action => {
    const received: RealtimeEvent[] = [];
    stops.push(subscribeRealtimeEvents(() => { throw new Error("Synthetic private subscriber details"); }));
    stops.push(subscribeRealtimeEvents(event => { action.verify(); received.push(event); }));
    let failure: unknown;
    try { await action.run(); } catch (error) { failure = error; }
    action.verify();
    expect(failure).toBeUndefined();
    expect(received).toHaveLength(1);
    expect(received[0].type).toBe(action.name === "delete" ? "notification.deleted" : "notification.updated");
    expect(snapshot().notifications.find(item => item.id === "other-account")).toMatchObject({ isRead: false, state: "unread" });
    expect(logEvent).toHaveBeenCalledWith("warn", {
      event: "notification_state_realtime_publication", outcome: "failed", reason: "delivery_failed",
      metadata: { eventType: received[0].type },
    });
  });

  it.each(actions)("does not publish or report success for $name when persistence fails", async action => {
    const repository = await getAlphaExchangeRepository();
    const before = structuredClone(snapshot());
    vi.spyOn(repository, "saveSnapshot").mockRejectedValue(new Error("Synthetic durable failure"));
    const receive = vi.fn();
    stops.push(subscribeRealtimeEvents(receive));
    await expect(action.run()).rejects.toThrow("Synthetic durable failure");
    expect(snapshot()).toEqual(before);
    expect(receive).not.toHaveBeenCalled();
  });

  it.each(actions.filter(action => action.name !== "delete"))("keeps an exact $name repeat idempotent after subscriber failure", async action => {
    stops.push(subscribeRealtimeEvents(() => { throw new Error("Synthetic subscriber failure"); }));
    const receive = vi.fn();
    stops.push(subscribeRealtimeEvents(receive));
    const repository = await getAlphaExchangeRepository();
    const save = vi.spyOn(repository, "saveSnapshot");
    await action.run();
    const before = structuredClone(snapshot().notifications);
    const saveCount = save.mock.calls.length;
    const eventCount = receive.mock.calls.length;
    const result = await action.run();
    expect(snapshot().notifications).toEqual(before);
    expect(save).toHaveBeenCalledTimes(saveCount);
    expect(receive).toHaveBeenCalledTimes(eventCount);
    if (action.name.startsWith("single")) expect(result).toMatchObject(before.find(item => item.id === "notice-unread")!);
  });

  it("preserves the missing-target contract on a repeated deletion without another event or write", async () => {
    const repository = await getAlphaExchangeRepository();
    const save = vi.spyOn(repository, "saveSnapshot");
    const receive = vi.fn();
    stops.push(subscribeRealtimeEvents(receive));
    const run = () => deleteNotification({ userId: "buyer", notificationId: "notice-unread" });
    await run();
    const saveCount = save.mock.calls.length;
    const eventCount = receive.mock.calls.length;
    await expect(run()).rejects.toThrow("Notification not found");
    expect(save).toHaveBeenCalledTimes(saveCount);
    expect(receive).toHaveBeenCalledTimes(eventCount);
  });

  it.each(["read", "archived"] as const)("persists the first explicit acknowledgement of a legacy %s row", async state => {
    const target = snapshot().notifications.find(item => item.id === "notice-unread")!;
    Object.assign(target, { state, isRead: true, archivedAt: state === "archived" ? at : undefined,
      reason: "owner_follow_up_v1:commission:synthetic:failed:" });
    const result = state === "read"
      ? await markNotificationReadState({ userId: "buyer", notificationId: target.id, isRead: true })
      : await updateNotificationState({ userId: "buyer", notificationId: target.id, state });
    expect(result.acknowledgedAt).toBeTruthy();
    expect(snapshot().notifications.find(item => item.id === target.id)?.acknowledgedAt).toBe(result.acknowledgedAt);
  });

  it("acknowledges an unread sibling when the selected owner episode row is already read", async () => {
    const selected = snapshot().notifications.find(item => item.id === "notice-read")!;
    Object.assign(selected, { acknowledgedAt: at, reason: "owner_follow_up_v1:commission:synthetic:failed:" });
    const sibling = snapshot().notifications.find(item => item.id === "notice-unread")!;
    sibling.reason = "owner_follow_up_v1:commission:synthetic:undefined:";
    const receive = vi.fn();
    stops.push(subscribeRealtimeEvents(receive));
    const result = await markNotificationReadState({ userId: "buyer", notificationId: selected.id, isRead: true });
    expect(result.updatedAt).toBe(at);
    expect(snapshot().notifications.find(item => item.id === sibling.id)).toMatchObject({ isRead: true, state: "read" });
    expect(receive).toHaveBeenCalledOnce();
    expect(receive.mock.calls[0][0].payload.notification.id).toBe(sibling.id);
  });

  it("preserves an owner deletion tombstone on an exact repeat without another event or write", async () => {
    snapshot().notifications[0].reason = "owner_follow_up_v1:commission:synthetic:failed:";
    const repository = await getAlphaExchangeRepository();
    const save = vi.spyOn(repository, "saveSnapshot");
    const receive = vi.fn();
    stops.push(subscribeRealtimeEvents(receive));
    const run = () => deleteNotification({ userId: "buyer", notificationId: "notice-unread" });
    await run();
    const before = structuredClone(snapshot().notifications);
    const saveCount = save.mock.calls.length;
    const eventCount = receive.mock.calls.length;
    await run();
    expect(snapshot().notifications).toEqual(before);
    expect(save).toHaveBeenCalledTimes(saveCount);
    expect(receive).toHaveBeenCalledTimes(eventCount);
  });
});
