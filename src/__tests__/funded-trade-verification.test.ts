// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/alpha-exchange/trade-room/[requestId]/route";
import { GET as getActive } from "@/app/api/alpha-exchange/trade-room/active/route";
import { PATCH } from "@/app/api/alpha-exchange/purchase-requests/[requestId]/route";

const fixture = vi.hoisted(() => ({ user: vi.fn(), lookup: vi.fn(), room: vi.fn(), settle: vi.fn() }));
vi.mock("@/lib/auth", () => ({ getCurrentSessionUserForAuthorization: fixture.user }));
vi.mock("@/lib/alpha-exchange-store", () => ({
  getTradeRoomRequestForUserById: fixture.lookup, getTradeRoomData: fixture.room,
  updatePurchaseRequestStatus: fixture.settle, sanitizePurchaseRequestForActor: (value: unknown) => value,
}));
vi.mock("@/lib/marketplace-email-events", () => ({ tradeEmailEventForStatus: () => null }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: () => ({ allowed: true }) }));
vi.mock("@/lib/structured-logging", () => ({ logEvent: vi.fn() }));

const actor = { id: "seller", role: "approved_seller", emailVerified: true, disabled: false,
  ageEligibility: { method: "self_attestation_v1", confirmedAt: "2026-01-01T10:00:00Z" } };
const trade = { id: "funded-1", buyerId: "buyer", sellerId: "seller", status: "payment_sent" };
const context = { params: Promise.resolve({ requestId: trade.id }) };
function getRoom() {
  return GET(new NextRequest("http://localhost/api/alpha-exchange/trade-room/funded-1"), context);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("ALPHA_EXCHANGE_MARKETPLACE_WHATSAPP_VERIFICATION_REQUIRED", "true");
  vi.stubEnv("ALPHA_EXCHANGE_PHONE_VERIFICATION_REQUIRED", "true");
  vi.stubEnv("ALPHA_EXCHANGE_PHONE_VERIFICATION_ENABLED", "true");
  vi.stubEnv("ALPHA_AGE_ELIGIBILITY_TEST_REQUIRED", "1");
  fixture.user.mockResolvedValue(actor);
  fixture.lookup.mockResolvedValue(trade);
  fixture.room.mockResolvedValue({ request: trade, messages: [] });
  fixture.settle.mockResolvedValue({ request: { ...trade, status: "funds_received" },
    additionallyDeclinedRequests: [], statusChanged: false,
    metrics: { totalMs: 1, readDbMs: 0, writeDbMs: 1, timelineMs: 0, chatMs: 0, notificationMs: 0, sseMs: 0, trustMs: 0 } });
});
afterEach(() => vi.unstubAllEnvs());

describe("funded settlement during WhatsApp verification", () => {
  it("allows room access and a settlement action after the participant clears a verified number", async () => {
    expect((await getRoom()).status).toBe(200);
    const response = await PATCH(new NextRequest("http://localhost/api/alpha-exchange/purchase-requests/funded-1", {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "funds_received" }),
    }), context);
    expect(response.status).toBe(200);
    expect(fixture.settle).toHaveBeenCalledWith(expect.objectContaining({ requestId: trade.id, actorUserId: actor.id, nextStatus: "funds_received" }));
  });

  it("resolves only the specific funded room from a notification after a number change", async () => {
    const activeUrl = "http://localhost/api/alpha-exchange/trade-room/active?includePending=1&notificationId=note";
    const response = await getActive(new NextRequest(activeUrl + "&requestId=funded-1"));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ activeRequestId: trade.id });
    expect(fixture.lookup).toHaveBeenCalledTimes(1);
    expect((await getActive(new NextRequest(activeUrl))).status).toBe(403);
    fixture.lookup.mockResolvedValueOnce(null);
    expect((await getActive(new NextRequest(activeUrl + "&requestId=missing"))).status).toBe(403);
  });

  it.each(["wrong-participant", "wrong-room", "pending", "accepted", "cancelled", "completed", "closed", "timed-out", "unverified-email", "unconfirmed-age", "rollout-off", "lookup-error"])("denies %s without loading the room", async reason => {
    if (reason === "wrong-participant") fixture.user.mockResolvedValue({ ...actor, id: "another" });
    if (reason === "wrong-room") fixture.lookup.mockResolvedValue({ ...trade, id: "other-room" });
    if (["pending", "accepted", "cancelled", "completed"].includes(reason)) fixture.lookup.mockResolvedValue({ ...trade, status: reason });
    if (reason === "closed") fixture.lookup.mockResolvedValue({ ...trade, closedAt: "2026-02-01T00:00:00Z" });
    if (reason === "timed-out") fixture.lookup.mockResolvedValue({ ...trade, timedOutAt: "2026-02-01T00:00:00Z" });
    if (reason === "unverified-email") fixture.user.mockResolvedValue({ ...actor, emailVerified: false });
    if (reason === "unconfirmed-age") fixture.user.mockResolvedValue({ ...actor, ageEligibility: undefined });
    if (reason === "rollout-off") vi.stubEnv("ALPHA_EXCHANGE_MARKETPLACE_WHATSAPP_VERIFICATION_REQUIRED", "false");
    if (reason === "lookup-error") fixture.lookup.mockRejectedValue(new Error("storage unavailable"));
    expect((await getRoom()).status).toBe(403);
    expect(fixture.room).not.toHaveBeenCalled();
  });
});
