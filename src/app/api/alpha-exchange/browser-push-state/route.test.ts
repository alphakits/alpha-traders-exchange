// @vitest-environment node
import { NextRequest, NextResponse } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ auth: vi.fn(), token: vi.fn(), states: vi.fn(), limit: vi.fn() }));
vi.mock("@/lib/api-auth", () => ({ requireApiUser: mocks.auth }));
vi.mock("@/lib/auth", () => ({ getCurrentSessionToken: mocks.token }));
vi.mock("@/lib/browser-push-state", () => ({ getBrowserPushNotificationStates: mocks.states }));
vi.mock("@/lib/rate-limit", () => ({ checkSharedRateLimit: mocks.limit, createRateLimitResponse: () => NextResponse.json({}, { status: 429 }) }));
import { POST } from "./route";
const request = (body: unknown, headers: Record<string, string> = {}) => new NextRequest("https://alpha.example/api/alpha-exchange/browser-push-state", {
  method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body),
});
beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockResolvedValue({ user: { id: "owner" }, unauthorized: null }); mocks.token.mockResolvedValue("session");
  mocks.limit.mockResolvedValue({ allowed: true });
  mocks.states.mockResolvedValue({ userId: "owner", sessionStartedAt: "2026-11-30T06:00:00Z", notifications: [] });
});
it("scopes deduplicated IDs to the authenticated user and current session", async () => {
  const response = await POST(request({ expectedUserId: "owner", notificationIds: ["one", "one", "two"] }));
  expect(response.status).toBe(200); expect(response.headers.get("cache-control")).toContain("no-store");
  expect(mocks.states).toHaveBeenCalledExactlyOnceWith({ userId: "owner", sessionToken: "session", notificationIds: ["one", "two"] });
});
it("supports queued legacy pushes without treating a supplied account as authority", async () => {
  expect((await POST(request({ notificationIds: ["one"], userId: "other" }))).status).toBe(200);
  expect(mocks.states).toHaveBeenCalledWith(expect.objectContaining({ userId: "owner" }));
});
it.each([{ expectedUserId: "other", notificationIds: ["one"] }, { expectedUserId: null, notificationIds: ["one"] }])("rejects a changed account", async body => {
  expect((await POST(request(body))).status).toBe(409); expect(mocks.states).not.toHaveBeenCalled();
});
it.each([null, {}, { notificationIds: [] }, { notificationIds: [1] }, { notificationIds: ["x".repeat(513)] }, { notificationIds: Array(201).fill("one") }])("rejects invalid or oversized IDs %j", async body => {
  expect((await POST(request(body))).status).toBe(400); expect(mocks.states).not.toHaveBeenCalled();
});
it.each<Record<string, string>>([{ origin: "https://other.example" }, { "sec-fetch-site": "cross-site" }])("rejects cross-origin state probes", async headers => {
  expect((await POST(request({ notificationIds: ["one"] }, headers))).status).toBe(403); expect(mocks.auth).not.toHaveBeenCalled();
});
it("does not claim confirmation when the session ends or storage fails", async () => {
  mocks.states.mockResolvedValueOnce(null);
  expect((await POST(request({ notificationIds: ["one"] }))).status).toBe(401);
  mocks.states.mockRejectedValueOnce(new Error("PRIVATE DATABASE DETAIL"));
  const response = await POST(request({ notificationIds: ["one"] }));
  expect(response.status).toBe(503); expect(await response.text()).not.toContain("PRIVATE");
});
it("enforces authentication and rate limiting before reading notification state", async () => {
  mocks.auth.mockResolvedValueOnce({ user: null, unauthorized: NextResponse.json({}, { status: 401 }) });
  expect((await POST(request({ notificationIds: ["one"] }))).status).toBe(401);
  mocks.limit.mockResolvedValueOnce({ allowed: false });
  expect((await POST(request({ notificationIds: ["one"] }))).status).toBe(429);
  expect(mocks.states).not.toHaveBeenCalled();
});
