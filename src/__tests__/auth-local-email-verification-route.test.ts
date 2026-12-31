import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  checkSharedRateLimit: vi.fn(),
  consumeEmailVerificationToken: vi.fn(),
  verifyOtp: vi.fn(),
}));

vi.mock("@/lib/rate-limit", () => ({
  checkSharedRateLimit: mocks.checkSharedRateLimit,
}));

vi.mock("@/lib/alpha-exchange-store", () => ({
  consumeEmailVerificationToken: mocks.consumeEmailVerificationToken,
}));

vi.mock("@/lib/supabase-auth-provider", () => ({
  createSupabaseAuthClient: vi.fn(() => ({
    auth: { verifyOtp: mocks.verifyOtp },
  })),
}));

import { POST } from "@/app/api/auth/verify-email/route";

describe("local legacy email verification route", () => {
  beforeEach(() => {
    mocks.checkSharedRateLimit.mockReset();
    mocks.consumeEmailVerificationToken.mockReset();
    mocks.verifyOtp.mockReset();
    mocks.checkSharedRateLimit.mockResolvedValue({ allowed: true, retryAfterSeconds: 0 });
    mocks.consumeEmailVerificationToken.mockResolvedValue({ status: "verified" });
    mocks.verifyOtp.mockResolvedValue({ error: null });
  });

  it("consumes a bounded local raw token without sending it to Supabase", async () => {
    const response = await POST(new NextRequest("http://localhost/api/auth/verify-email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: "a".repeat(64) }),
    }));

    expect(response.status).toBe(200);
    expect(mocks.consumeEmailVerificationToken).toHaveBeenCalledWith("a".repeat(64));
    expect(mocks.verifyOtp).not.toHaveBeenCalled();
  });

  it("keeps local tokens single-use at the route boundary", async () => {
    mocks.consumeEmailVerificationToken
      .mockResolvedValueOnce({ status: "verified" })
      .mockResolvedValueOnce({ status: "invalid" });
    const request = () => new NextRequest("http://localhost/api/auth/verify-email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: "b".repeat(64) }),
    });

    expect((await POST(request())).status).toBe(200);
    expect((await POST(request())).status).toBe(400);
  });

  it("returns an expiry error for expired local tokens", async () => {
    mocks.consumeEmailVerificationToken.mockResolvedValue({ status: "expired" });
    const response = await POST(new NextRequest("http://localhost/api/auth/verify-email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: "c".repeat(64) }),
    }));

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "This verification link has expired. Please request a new verification email." });
  });

  it("routes Supabase token hashes exclusively to Supabase", async () => {
    const response = await POST(new NextRequest("http://localhost/api/auth/verify-email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tokenHash: "supabase-token-hash", type: "signup" }),
    }));

    expect(response.status).toBe(200);
    expect(mocks.consumeEmailVerificationToken).not.toHaveBeenCalled();
    expect(mocks.verifyOtp).toHaveBeenCalledWith({ token_hash: "supabase-token-hash", type: "signup" });
  });

  it.each(["limiter", "local", "provider", "throttled"])("does not label a %s failure an invalid link or replay it", async failure => {
    if (failure === "limiter") mocks.checkSharedRateLimit.mockResolvedValueOnce({
      allowed: false, reason: "limiter_unavailable", retryAfterSeconds: 30,
    });
    mocks.consumeEmailVerificationToken.mockRejectedValueOnce(new Error("private storage detail"));
    mocks.verifyOtp.mockResolvedValueOnce({ error: { status: failure === "throttled" ? 429 : 503, message: "private provider detail" } });
    const response = await POST(new NextRequest("http://localhost/api/auth/verify-email", {
      method: "POST", headers: { "X-Locale": "ar" },
      body: JSON.stringify(failure === "local" ? { token: "a".repeat(64) } : { tokenHash: "test-link" }),
    }));
    expect(response.status).toBe(failure === "throttled" ? 429 : 503);
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    const payload = await response.json();
    expect(payload.error).toMatch(/[\u0600-\u06ff]/);
    expect(payload.error).not.toContain("private");
    expect(mocks.consumeEmailVerificationToken).toHaveBeenCalledTimes(failure === "local" ? 1 : 0);
    expect(mocks.verifyOtp).toHaveBeenCalledTimes(failure === "provider" || failure === "throttled" ? 1 : 0);
  });

  it("returns Arabic verification copy for direct Arabic API clients", async () => {
    mocks.consumeEmailVerificationToken.mockResolvedValueOnce({ status: "expired" });
    const expired = await POST(new NextRequest("http://localhost/api/auth/verify-email", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Locale": "ar" },
      body: JSON.stringify({ token: "d".repeat(64) }),
    }));
    expect(await expired.json()).toMatchObject({
      error: "انتهت صلاحية رابط التحقق. يُرجى طلب رسالة تحقق جديدة.",
    });

    const invalid = await POST(new NextRequest("http://localhost/api/auth/verify-email", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Locale": "ar" },
      body: JSON.stringify({ token: "short" }),
    }));
    expect(await invalid.json()).toMatchObject({ error: "رابط التحقق غير صالح." });
  });
});
