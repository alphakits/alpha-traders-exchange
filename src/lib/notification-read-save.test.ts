import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { saveNotificationReadAction } from "@/lib/notification-read-reconciliation";
import { dismissConfirmedBrowserNotifications } from "@/lib/browser-notification-dismissal";

vi.mock("@/lib/browser-notification-dismissal", () => ({ dismissConfirmedBrowserNotifications: vi.fn(async () => {}) }));

const userId = "current-account";
const url = "/api/alpha-exchange/notifications/notice-1";
const createdAt = "2026-11-30T12:00:00.000Z";
const updatedAt = "2026-11-30T12:01:00.000Z";
const saved = { id: "notice-1", userId, createdAt, updatedAt, isRead: true, state: "read" };
const scope = { userId, isCurrent: () => true };
const response = (payload: unknown) => new Response(JSON.stringify(payload), { status: 200 });

beforeEach(() => vi.clearAllMocks());
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("notification read save confirmation", () => {
  it("sends the captured account intent and returns only the matching committed read", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response({ notification: saved }));
    vi.stubGlobal("fetch", fetcher);
    await expect(saveNotificationReadAction(url, { isRead: true }, scope)).resolves.toEqual({ notification: saved });
    const init = fetcher.mock.calls[0][1] as RequestInit;
    expect(new Headers(init.headers).get("x-alpha-expected-user-id")).toBe(userId);
    expect(init).toMatchObject({ method: "PATCH", body: JSON.stringify({ isRead: true }) });
    expect(dismissConfirmedBrowserNotifications).toHaveBeenCalledExactlyOnceWith({ notification: saved }, scope);
  });

  it.each([
    null,
    {},
    { success: true },
    { notification: { ...saved, userId: "another-account" } },
    { notification: { ...saved, id: "another-notification" } },
    { notification: { ...saved, isRead: false, state: "unread" } },
    { notification: { ...saved, isRead: true, state: "unread" } },
    { notification: { ...saved, updatedAt: "invalid-revision" } },
  ])("rejects an unconfirmed single-read response without authorizing tray dismissal: %j", async payload => {
    const fetcher = vi.fn(async () => response(payload));
    vi.stubGlobal("fetch", fetcher);
    await expect(saveNotificationReadAction(url, { isRead: true }, scope)).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledOnce();
    expect(dismissConfirmedBrowserNotifications).not.toHaveBeenCalled();
  });

  it("requires archived state for a dismiss action", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => response({ notification: saved })));
    await expect(saveNotificationReadAction(url, { action: "dismiss" }, scope)).rejects.toThrow();
    expect(dismissConfirmedBrowserNotifications).not.toHaveBeenCalled();
  });

  it("accepts a matching archived receipt", async () => {
    const receipt = { notification: { ...saved, state: "archived" } };
    vi.stubGlobal("fetch", vi.fn(async () => response(receipt)));
    await expect(saveNotificationReadAction(url, { action: "dismiss" }, scope)).resolves.toEqual(receipt);
  });

  it.each([
    { success: true, userId: "another-account", updatedAt, notificationIds: ["notice-1"] },
    { success: false, userId, updatedAt, notificationIds: ["notice-1"] },
    { success: true, userId, updatedAt: "invalid-revision", notificationIds: ["notice-1"] },
    { success: true, userId, updatedAt, notificationIds: ["notice-1", 1] },
    { success: true, userId, updatedAt, notificationIds: ["notice-1", "notice-1"] },
    { success: true, userId, updatedAt, notificationIds: ["notice-1"], visibleNotificationIds: ["unrelated-id"] },
    { success: true, userId, updatedAt, notificationIds: ["notice-1"], affectedUnreadCount: -1 },
  ])("rejects a foreign or malformed bulk confirmation: %j", async payload => {
    vi.stubGlobal("fetch", vi.fn(async () => response(payload)));
    await expect(saveNotificationReadAction("/api/alpha-exchange/notifications", { action: "mark_all_read" }, scope)).rejects.toThrow();
    expect(dismissConfirmedBrowserNotifications).not.toHaveBeenCalled();
  });

  it("accepts an exact bulk cutoff that preserved newer arrivals", async () => {
    const receipt = { success: true, userId, updatedAt, notificationIds: [], visibleNotificationIds: [], affectedUnreadCount: 0 };
    vi.stubGlobal("fetch", vi.fn(async () => response(receipt)));
    await expect(saveNotificationReadAction("/api/alpha-exchange/notifications", { action: "mark_all_read" }, scope)).resolves.toEqual(receipt);
  });

  it("does not write once the captured account is obsolete", async () => {
    const fetcher = vi.fn(async () => response({ notification: saved }));
    vi.stubGlobal("fetch", fetcher);
    await expect(saveNotificationReadAction(url, { isRead: true }, { userId, isCurrent: () => false })).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
    expect(dismissConfirmedBrowserNotifications).not.toHaveBeenCalled();
  });

  it("does not accept a response when the account changed during JSON parsing", async () => {
    let current = true;
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => { current = false; return { notification: saved }; } })));
    await expect(saveNotificationReadAction(url, { isRead: true }, { userId, isCurrent: () => current })).rejects.toThrow();
    expect(dismissConfirmedBrowserNotifications).not.toHaveBeenCalled();
  });

  it("rejects malformed JSON without retrying a possibly committed write", async () => {
    const fetcher = vi.fn(async () => new Response("broken", { status: 200 }));
    vi.stubGlobal("fetch", fetcher);
    await expect(saveNotificationReadAction(url, { isRead: true }, scope)).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledOnce();
    expect(dismissConfirmedBrowserNotifications).not.toHaveBeenCalled();
  });

  it("keeps body parsing bounded and never dismisses after the deadline", async () => {
    vi.useFakeTimers();
    let finish!: (value: unknown) => void;
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: () => new Promise(resolve => { finish = resolve; }) })));
    const pending = saveNotificationReadAction(url, { isRead: true }, scope);
    const failed = expect(pending).rejects.toThrow("could not be confirmed in time");
    await vi.advanceTimersByTimeAsync(15_001);
    await failed;
    finish({ notification: saved });
    await vi.advanceTimersByTimeAsync(1);
    expect(dismissConfirmedBrowserNotifications).not.toHaveBeenCalled();
  });
});
