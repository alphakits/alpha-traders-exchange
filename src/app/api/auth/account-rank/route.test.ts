import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const mocks = vi.hoisted(() => ({ requireApiUser: vi.fn(), getAccountProfileData: vi.fn() }));
vi.mock("@/lib/api-auth", () => ({ requireApiUser: mocks.requireApiUser }));
vi.mock("@/lib/alpha-exchange-store", () => ({ getAccountProfileData: mocks.getAccountProfileData }));
import { GET } from "./route";

beforeEach(() => vi.resetAllMocks());

describe("current-account rank projection", () => {
  it("requires authentication and never reads an account for signed-out visitors", async () => {
    mocks.requireApiUser.mockResolvedValue({ user: null, unauthorized: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) });
    expect((await GET()).status).toBe(401);
    expect(mocks.getAccountProfileData).not.toHaveBeenCalled();
  });

  it.each([[14_999.999999, "bronze"], [15_000, "silver"], [50_000, "gold"], [150_000, "diamond"], [500_000, "elite"]])("projects buyer rank from canonical completed volume %s without exposing totals", async (volume, key) => {
    mocks.requireApiUser.mockResolvedValue({ user: { id: "buyer-1", role: "buyer", sellerStatus: "buyer" }, unauthorized: null });
    mocks.getAccountProfileData.mockResolvedValue({ profile: { id: "buyer-1", fullName: "Private Name", email: "private@example.test" }, stats: { kind: "buyer", buyerLevel: "elite", lifetimeCompletedVolumeUsdt: volume, activeTrades: 99 } });
    const response = await GET();
    expect(mocks.getAccountProfileData).toHaveBeenCalledWith("buyer-1");
    expect(await response.json()).toEqual({ userId: "buyer-1", rank: { audience: "buyer", key } });
    expect(response.headers.get("Cache-Control")).toContain("private, no-store");
    expect(response.headers.get("Vary")).toBe("Cookie");
  });

  it("uses the canonical seller service rank including authorized overrides", async () => {
    mocks.requireApiUser.mockResolvedValue({ user: { id: "seller-1", role: "approved_seller", sellerStatus: "approved_seller" }, unauthorized: null });
    mocks.getAccountProfileData.mockResolvedValue({ profile: { id: "seller-1" }, stats: { kind: "seller", sellerLevel: "diamond", lifetimeCompletedVolumeUsdt: 100 } });
    expect(await (await GET()).json()).toEqual({ userId: "seller-1", rank: { audience: "seller", key: "diamond" } });
  });

  it("does not let a stale seller role turn a buyer into a seller identity", async () => {
    mocks.requireApiUser.mockResolvedValue({ user: { id: "buyer-1", role: "approved_seller", roles: ["approved_seller", "buyer"], sellerStatus: "buyer" }, unauthorized: null });
    mocks.getAccountProfileData.mockResolvedValue({ profile: { id: "buyer-1" }, stats: { kind: "buyer", lifetimeCompletedVolumeUsdt: 50_000 } });
    expect(await (await GET()).json()).toEqual({ userId: "buyer-1", rank: { audience: "buyer", key: "gold" } });
  });

  it.each(["owner", "admin", "student", "guest"])("does not manufacture an earned rank or perform purchase aggregation for %s", async role => {
    mocks.requireApiUser.mockResolvedValue({ user: { id: "account-1", role, sellerStatus: "buyer" }, unauthorized: null });
    expect(await (await GET()).json()).toEqual({ userId: "account-1", rank: null });
    expect(mocks.getAccountProfileData).not.toHaveBeenCalled();
  });

  it("fails closed when the profile service returns a different account", async () => {
    mocks.requireApiUser.mockResolvedValue({ user: { id: "buyer-1", role: "buyer", sellerStatus: "buyer" }, unauthorized: null });
    mocks.getAccountProfileData.mockResolvedValue({ profile: { id: "other-user" }, stats: { kind: "buyer", lifetimeCompletedVolumeUsdt: 500_000 } });
    const response = await GET();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "ACCOUNT_RANK_UNAVAILABLE" });
  });
});
