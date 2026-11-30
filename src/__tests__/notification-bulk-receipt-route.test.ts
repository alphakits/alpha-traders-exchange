// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const mocks = vi.hoisted(() => ({
  requireApiUser: vi.fn(),
  markAllNotificationsRead: vi.fn(),
}));
vi.mock("@/lib/api-auth", () => ({ requireApiUser: mocks.requireApiUser }));
vi.mock("@/lib/alpha-exchange-store", () => ({
  getNotificationsForUser: vi.fn(),
  markAllNotificationsRead: mocks.markAllNotificationsRead,
}));
vi.mock("@/lib/rate-limit", () => ({
  checkSharedRateLimit: vi.fn(async () => ({ allowed: true })),
  createRateLimitResponse: vi.fn(),
}));
import { PATCH } from "@/app/api/alpha-exchange/notifications/route";

describe("notification bulk acknowledgement response", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireApiUser.mockResolvedValue({ user: { id: "owner-1" }, unauthorized: null });
  });

  it("returns the exact server cutoff and IDs for the authenticated recipient", async () => {
    const acknowledgement = { updatedAt: "2026-11-28T06:01:00.000Z", notificationIds: ["old-1", "old-2"] };
    mocks.markAllNotificationsRead.mockResolvedValue(acknowledgement);
    const response = await PATCH(new NextRequest("https://example.test/api/alpha-exchange/notifications", {
      method: "PATCH", body: JSON.stringify({ action: "mark_all_read", userId: "another-user" }),
      headers: { "Content-Type": "application/json" },
    }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, userId: "owner-1", ...acknowledgement });
    expect(mocks.markAllNotificationsRead).toHaveBeenCalledExactlyOnceWith("owner-1");
  });

  it("does not acknowledge a failed durable save", async () => {
    mocks.markAllNotificationsRead.mockRejectedValue(new Error("Save failed"));
    const response = await PATCH(new NextRequest("https://example.test/api/alpha-exchange/notifications", {
      method: "PATCH", body: JSON.stringify({ action: "mark_all_read" }),
    }));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Save failed" });
  });

  it("rejects unauthenticated writes without exposing a receipt", async () => {
    mocks.requireApiUser.mockResolvedValue({ user: null, unauthorized: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) });
    const response = await PATCH(new NextRequest("https://example.test/api/alpha-exchange/notifications", {
      method: "PATCH", body: JSON.stringify({ action: "mark_all_read" }),
    }));
    expect(response.status).toBe(401);
    expect(mocks.markAllNotificationsRead).not.toHaveBeenCalled();
  });
});
