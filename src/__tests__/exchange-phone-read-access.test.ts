// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  currentUser: vi.fn(), listings: vi.fn(), profile: vi.fn(), pulse: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({
  getCurrentSessionUser: mocks.currentUser,
  getCurrentSessionUserForAuthorization: mocks.currentUser,
}));
vi.mock("@/lib/alpha-exchange-store", () => ({
  getMarketplaceListings: mocks.listings,
  getPremiumSellerProfile: mocks.profile,
  getMarketplacePulse: mocks.pulse,
}));
vi.mock("@/lib/structured-logging", () => ({ logEvent: vi.fn() }));
import { GET as listings } from "@/app/api/alpha-exchange/listings/route";
import { GET as profile } from "@/app/api/alpha-exchange/sellers/[sellerId]/profile/route";
import { GET as pulse } from "@/app/api/alpha-exchange/marketplace-pulse/route";
import { requireApiAdmin, requireApiOwner } from "@/lib/api-auth";

const base = { id: "test-account", email: "ordinary@example.test", role: "buyer", roles: ["buyer"], emailVerified: true };
async function reads() {
  return Promise.all([listings(), profile(new Request("https://example.test"), { params: Promise.resolve({ sellerId: "seller-test" }) }), pulse()]);
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("ALPHA_EXCHANGE_PHONE_VERIFICATION_ENABLED", "true");
  vi.stubEnv("ALPHA_EXCHANGE_PHONE_VERIFICATION_REQUIRED", "true");
  vi.stubEnv("ALPHA_EXCHANGE_SKIP_PHONE_VERIFICATION", "");
  vi.stubEnv("PHOTO_VERIFICATION_BYPASS_EMAILS", "");
  mocks.currentUser.mockResolvedValue(base);
  mocks.listings.mockResolvedValue([]);
  mocks.profile.mockResolvedValue({ sellerId: "seller-test" });
  mocks.pulse.mockResolvedValue({ activeTrades: 0 });
});
afterEach(() => vi.unstubAllEnvs());

describe("exchange reads enforce canonical phone verification", () => {
  it.each(["session", "listings"])("does not turn a failed %s read into a guest or an empty market", async stage => {
    const failure = new Error("private database details");
    mocks.currentUser.mockResolvedValue({ ...base, verifiedPhone: "+972521234567", phoneVerifiedAt: "2026-10-02T20:00:00Z" });
    if (stage === "session") mocks.currentUser.mockRejectedValueOnce(failure);
    else mocks.listings.mockRejectedValueOnce(failure);
    const unavailable = await listings();
    expect(unavailable.status).toBe(503);
    expect(unavailable.headers.get("cache-control")).toContain("private, no-store");
    expect(unavailable.headers.get("vary")).toBe("Cookie");
    expect(unavailable.headers.get("retry-after")).toBe("10");
    expect(await unavailable.json()).toEqual({ error: "Marketplace temporarily unavailable.", code: "MARKETPLACE_UNAVAILABLE" });
    expect(mocks.listings).toHaveBeenCalledTimes(stage === "session" ? 0 : 1);

    mocks.listings.mockResolvedValueOnce([{ id: "visible-listing" }]);
    expect(await (await listings()).json()).toEqual({ listings: [{ id: "visible-listing" }] });
    expect(mocks.listings).toHaveBeenLastCalledWith(undefined, undefined, base.id);
  });

  it.each(["buyer", "approved_seller", "pending_seller_approval", "admin", "owner"])("rejects an unverified %s before reading exchange data", async role => {
    mocks.currentUser.mockResolvedValue({ ...base, role, roles: [role] });
    for (const response of await reads()) {
      expect(response?.status).toBe(403);
      expect(await response?.json()).toMatchObject({ code: "PHONE_VERIFICATION_REQUIRED" });
    }
    expect(mocks.listings).not.toHaveBeenCalled();
    expect(mocks.profile).not.toHaveBeenCalled();
    expect(mocks.pulse).not.toHaveBeenCalled();
  });
  it.each([
    ["user-030c4619-e1a6-4147-9d91-a8bbd2e2db4a", "alphatradersai@gmail.com"],
    ["user-6f3a0120-5d36-423f-8dee-9a875e8e064e", "claudiahttps11@gmail.com"],
    ["user-cfa3bd2c-25e7-4a9e-9ae5-55ac4900846f", "jozenmark834@yahoo.com"],
  ])("allows exchange reads for the exact authorized account %s", async (id, email) => {
    mocks.currentUser.mockResolvedValue({ ...base, id, email });
    for (const response of await reads()) expect(response?.status).toBe(200);
  });
  it.each(["alphatradersai@gmail.com", "claudiahttps11@gmail.com", "jozenmark834@yahoo.com"])("blocks an authorized email with a different account ID %s", async email => {
    mocks.currentUser.mockResolvedValue({ ...base, email });
    for (const response of await reads()) expect(response?.status).toBe(403);
  });
  it("allows a genuinely verified number", async () => {
    mocks.currentUser.mockResolvedValue({ ...base, verifiedPhone: "+972521234567", phoneVerifiedAt: "2026-10-02T20:00:00Z" });
    for (const response of await reads()) expect(response?.status).toBe(200);
  });
  it.each(["admin", "owner"])("also protects the %s authorization helper", async role => {
    mocks.currentUser.mockResolvedValue({ ...base, role, roles: [role] });
    const result = role === "owner" ? await requireApiOwner() : await requireApiAdmin();
    expect(result.user).toBeNull();
    expect(await result.unauthorized?.json()).toMatchObject({ code: "PHONE_VERIFICATION_REQUIRED" });
  });
  it("keeps the owner's admin access with a genuinely verified phone", async () => {
    const owner = { ...base, email: "jozenmark834@yahoo.com", role: "owner", roles: ["owner"], verifiedPhone: "+972521234567", phoneVerifiedAt: "2026-10-02T20:00:00Z" };
    mocks.currentUser.mockResolvedValue(owner);
    expect((await requireApiOwner()).user).toEqual(owner);
    expect((await requireApiAdmin()).user).toEqual(owner);
  });
  it("keeps delivery testing possible while enforcement is off", async () => {
    vi.stubEnv("ALPHA_EXCHANGE_PHONE_VERIFICATION_REQUIRED", "false");
    for (const response of await reads()) expect(response?.status).toBe(200);
  });
});
