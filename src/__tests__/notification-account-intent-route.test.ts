// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(), rate: vi.fn(), markAll: vi.fn(), markOne: vi.fn(), archive: vi.fn(), remove: vi.fn(),
}));
vi.mock("@/lib/api-auth", () => ({ requireApiUser: mocks.auth }));
vi.mock("@/lib/rate-limit", () => ({ checkSharedRateLimit: mocks.rate, createRateLimitResponse: vi.fn() }));
vi.mock("@/lib/alpha-exchange-store", () => ({
  getNotificationsForUser: vi.fn(), markAllNotificationsRead: mocks.markAll,
  markNotificationReadState: mocks.markOne, updateNotificationState: mocks.archive,
  deleteNotification: mocks.remove, sanitizeNotificationForClient: (value: unknown) => value,
}));
import { PATCH as markAll } from "@/app/api/alpha-exchange/notifications/route";
import { PATCH as markOne, DELETE as remove } from "@/app/api/alpha-exchange/notifications/[notificationId]/route";

const userId = "current-account";
const stamp = "2026-11-30T12:00:00.000Z";
const context = { params: Promise.resolve({ notificationId: "notice-1" }) };
const receipt = { updatedAt: stamp, notificationIds: ["notice-1"], visibleNotificationIds: ["notice-1"], affectedUnreadCount: 1 };
const calls = [
  { name: "mark all", method: "PATCH", body: { action: "mark_all_read" }, run: (request: NextRequest) => markAll(request) },
  { name: "mark one", method: "PATCH", body: { isRead: true }, run: (request: NextRequest) => markOne(request, context) },
  { name: "archive", method: "PATCH", body: { action: "dismiss" }, run: (request: NextRequest) => markOne(request, context) },
  { name: "delete", method: "DELETE", body: undefined, run: (request: NextRequest) => remove(request, context) },
];

beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockResolvedValue({ user: { id: userId }, unauthorized: null });
  mocks.rate.mockResolvedValue({ allowed: true });
  mocks.markAll.mockResolvedValue(receipt);
  mocks.markOne.mockResolvedValue({ id: "notice-1", userId, isRead: true, state: "read", createdAt: stamp, updatedAt: stamp });
  mocks.archive.mockResolvedValue({ id: "notice-1", userId, isRead: true, state: "archived", createdAt: stamp, updatedAt: stamp });
  mocks.remove.mockResolvedValue(undefined);
});

describe("notification account intent", () => {
  it.each(calls)("rejects stale-account $name before rate accounting, body parsing or mutation", async operation => {
    const request = new NextRequest("https://example.test/api/alpha-exchange/notifications", {
      method: operation.method, headers: { "x-alpha-expected-user-id": "previous-account", "Content-Type": "application/json" },
      ...(operation.body ? { body: JSON.stringify(operation.body) } : {}),
    });
    const parse = vi.spyOn(request, "json");
    const response = await operation.run(request);
    expect(response.status).toBe(409);
    expect(response.headers.get("cache-control")).toContain("private");
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(parse).not.toHaveBeenCalled();
    for (const fn of [mocks.rate, mocks.markAll, mocks.markOne, mocks.archive, mocks.remove]) expect(fn).not.toHaveBeenCalled();
  });

  it.each([undefined, userId])("keeps session authority for a compatible bulk read with intent %s", async intendedUser => {
    const response = await markAll(new NextRequest("https://example.test/api/alpha-exchange/notifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...(intendedUser ? { "x-alpha-expected-user-id": intendedUser } : {}) },
      body: JSON.stringify({ action: "mark_all_read", userId: "untrusted-body-account" }),
    }));
    expect(response.status).toBe(200);
    expect(mocks.markAll).toHaveBeenCalledExactlyOnceWith(userId);
    expect(await response.json()).toEqual({ success: true, userId, ...receipt });
  });
});
