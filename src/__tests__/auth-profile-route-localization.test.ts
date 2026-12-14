import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const mocks = vi.hoisted(() => ({
  requireApiUser: vi.fn(),
  checkSharedRateLimit: vi.fn(),
  updateAccountProfileData: vi.fn(),
  getAccountProfileData: vi.fn(),
}));

vi.mock("@/lib/api-auth", () => ({ requireApiUser: mocks.requireApiUser }));
vi.mock("@/lib/rate-limit", () => ({ checkSharedRateLimit: mocks.checkSharedRateLimit }));
vi.mock("@/lib/alpha-exchange-store", () => ({
  updateAccountProfileData: mocks.updateAccountProfileData,
  getAccountProfileData: mocks.getAccountProfileData,
}));

import { PrivateContactError } from "@/lib/buyer-contact";
import { ProfileNameCooldownError } from "@/lib/profile-name-policy";
import { GET, PATCH } from "@/app/api/auth/profile/route";

function request(locale: "ar" | "en", body: unknown) {
  return new NextRequest("http://localhost/api/auth/profile", {
    method: "PATCH",
    headers: { "Content-Type": "application/json", "X-Locale": locale },
    body: JSON.stringify(body),
  });
}

describe("auth profile route privacy and localization", () => {
  beforeEach(() => {
    for (const mock of Object.values(mocks)) mock.mockReset();
    mocks.requireApiUser.mockResolvedValue({
      user: { id: "user-1", role: "buyer", roles: ["buyer"], sellerStatus: "buyer" },
      unauthorized: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    });
    mocks.checkSharedRateLimit.mockResolvedValue({ allowed: true, retryAfterSeconds: 0 });
    mocks.updateAccountProfileData.mockResolvedValue({});
    mocks.getAccountProfileData.mockResolvedValue({ profile: {}, stats: {} });
  });

  it("returns the real name only through the authenticated user's private, uncached profile", async () => {
    mocks.getAccountProfileData.mockResolvedValue({ profile: { id: "user-1", fullName: "Maya Chen" }, stats: {} });
    const response = await GET(new NextRequest("http://localhost/api/auth/profile"));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store, max-age=0");
    expect(mocks.getAccountProfileData).toHaveBeenCalledWith("user-1");
    expect((await response.json()).profile.fullName).toBe("Maya Chen");
  });

  it("does not read or return a private name without authentication", async () => {
    mocks.requireApiUser.mockResolvedValue({ user: null, unauthorized: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) });
    const response = await GET(new NextRequest("http://localhost/api/auth/profile"));
    expect(response.status).toBe(401);
    expect(mocks.getAccountProfileData).not.toHaveBeenCalled();
    expect(await response.json()).toEqual({ error: "Unauthorized" });
  });

  it.each(["GET", "PATCH"])("rejects a queued %s for the previous account before reading or saving", async method => {
    const incoming = method === "GET" ? new NextRequest("http://localhost/api/auth/profile") : request("en", { showTradeStats: false });
    incoming.headers.set("x-alpha-expected-user-id", "previous-account");
    const response = method === "GET" ? await GET(incoming) : await PATCH(incoming);
    expect(response.status).toBe(409);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(mocks.getAccountProfileData).not.toHaveBeenCalled();
    expect(mocks.updateAccountProfileData).not.toHaveBeenCalled();
    expect(mocks.checkSharedRateLimit).not.toHaveBeenCalled();
  });

  it.each(["GET", "PATCH"])("allows matching-account %s and keeps the session as authority", async method => {
    mocks.getAccountProfileData.mockResolvedValue({ profile: { id: "user-1", isProfileHidden: true }, stats: {} });
    const incoming = method === "GET" ? new NextRequest("http://localhost/api/auth/profile?userId=other") : request("en", { userId: "other", showTradeStats: false });
    incoming.headers.set("x-alpha-expected-user-id", "user-1");
    const response = method === "GET" ? await GET(incoming) : await PATCH(incoming);
    expect(response.status).toBe(200);
    expect(mocks.getAccountProfileData).toHaveBeenCalledExactlyOnceWith("user-1");
    if (method === "PATCH") expect(mocks.updateAccountProfileData).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ userId: "user-1", showTradeStats: false }));
    expect((await response.json()).profile.isProfileHidden).toBe(true);
  });

  it("localizes the private contact requirement without disclosing submitted data", async () => {
    mocks.updateAccountProfileData.mockRejectedValue(new PrivateContactError());
    for (const locale of ["ar", "en"] as const) {
      const response = await PATCH(request(locale, { whatsappNumber: "invalid" }));
      expect(response.status).toBe(400);
      expect(response.headers.get("cache-control")).toContain("no-store");
      expect(await response.json()).toMatchObject({ code: "PRIVATE_CONTACT_REQUIRED", error: expect.stringMatching(locale === "ar" ? /خاص/ : /Only you and the owner/) });
      expect(mocks.updateAccountProfileData).toHaveBeenCalledWith(expect.objectContaining({ userId: "user-1", whatsappNumber: "invalid" }));
    }
  });

  it("never exposes provider errors in Arabic or English", async () => {
    mocks.updateAccountProfileData.mockRejectedValue(new Error("private database connection details"));

    for (const locale of ["ar", "en"] as const) {
      const response = await PATCH(request(locale, { fullName: "Alpha User" }));
      const payload = await response.json() as { code?: string; error?: string };
      expect(response.status).toBe(400);
      expect(payload.code).toBe("PROFILE_UPDATE_FAILED");
      expect(JSON.stringify(payload)).not.toContain("private database connection details");
      expect(payload.error).toMatch(locale === "ar" ? /تعذر/ : /Failed/);
    }
  });

  it("returns a localized weekly limit and the next allowed date", async () => {
    mocks.updateAccountProfileData.mockRejectedValue(new ProfileNameCooldownError("2026-09-28T12:00:00.000Z"));
    for (const locale of ["ar", "en"] as const) {
      const response = await PATCH(request(locale, { fullName: "New Name" }));
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ code: "PROFILE_NAME_COOLDOWN", nextNameChangeAt: "2026-09-28T12:00:00.000Z", error: expect.stringContaining("7") });
    }
  });

  it("localizes validation and rate-limit responses", async () => {
    const invalidResponse = await PATCH(request("ar", { fullName: "" }));
    expect(await invalidResponse.json()).toEqual({ code: "FULL_NAME_REQUIRED", error: "الاسم الكامل مطلوب." });

    mocks.checkSharedRateLimit.mockResolvedValue({ allowed: false, retryAfterSeconds: 30 });
    const limitedResponse = await PATCH(request("en", { fullName: "Alpha User" }));
    expect(limitedResponse.status).toBe(429);
    expect(await limitedResponse.json()).toEqual({
      code: "PROFILE_RATE_LIMITED",
      error: "Too many profile update requests. Please wait and try again.",
    });
  });
});
