import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("server-only", () => ({}));

const mocks = vi.hoisted(() => ({
  requireApiUser: vi.fn(),
  beginProfilePhoneVerification: vi.fn(),
  sendPhoneVerificationCode: vi.fn(),
  recordWhatsAppOtpDispatch: vi.fn(),
  checkSharedRateLimit: vi.fn(),
  createRateLimitResponse: vi.fn(),
  phoneVerificationDeliveryPreflight: vi.fn(),
}));

vi.mock("@/lib/api-auth", () => ({ requireApiUser: mocks.requireApiUser }));
vi.mock("@/lib/alpha-exchange-store", () => ({
  beginProfilePhoneVerification: mocks.beginProfilePhoneVerification,
  recordWhatsAppOtpDispatch: mocks.recordWhatsAppOtpDispatch,
}));
vi.mock("@/lib/phone-verification-delivery", () => ({
  sendPhoneVerificationCode: mocks.sendPhoneVerificationCode,
  phoneVerificationDeliveryPreflight: mocks.phoneVerificationDeliveryPreflight,
  getPhoneVerificationChannels: () => ({ sms: true, whatsapp: true }),
}));
vi.mock("@/lib/rate-limit", () => ({
  checkSharedRateLimit: mocks.checkSharedRateLimit,
  createRateLimitResponse: mocks.createRateLimitResponse,
}));

import { GET, POST } from "./route";

describe("profile phone verification code delivery", () => {
  beforeEach(() => {
    vi.stubEnv("ALPHA_EXCHANGE_PHONE_VERIFICATION_ENABLED", "true");
    mocks.requireApiUser.mockReset().mockResolvedValue({
      user: { id: "user-1", role: "buyer" },
      unauthorized: null,
    });
    mocks.recordWhatsAppOtpDispatch.mockReset().mockResolvedValue(undefined);
    mocks.checkSharedRateLimit.mockReset().mockResolvedValue({ allowed: true });
    mocks.phoneVerificationDeliveryPreflight.mockReset().mockReturnValue(null);
    mocks.beginProfilePhoneVerification.mockReset().mockResolvedValue({
      phone: "+972541234567",
      code: "482901", challengeId: "fixture-challenge",
    });
    mocks.sendPhoneVerificationCode.mockReset().mockResolvedValue({
      ok: true,
      provider: "whatsapp",
      channel: "whatsapp",
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each(["GET", "POST"])("rejects an expected-account mismatch for %s before creating or sending a challenge", async method => {
    const request = new NextRequest("https://example.test/api/alpha-exchange/phone/send-code", {
      method, headers: { "Content-Type": "application/json", "x-alpha-expected-user-id": "previous-account" },
      ...(method === "POST" ? { body: JSON.stringify({ phone: "+972541234567" }) } : {}),
    });
    const response = method === "GET" ? await GET(request) : await POST(request);
    expect(response!.status).toBe(409);
    expect(response!.headers.get("cache-control")).toContain("private, no-store");
    expect(mocks.checkSharedRateLimit).not.toHaveBeenCalled();
    expect(mocks.phoneVerificationDeliveryPreflight).not.toHaveBeenCalled();
    expect(mocks.beginProfilePhoneVerification).not.toHaveBeenCalled();
    expect(mocks.sendPhoneVerificationCode).not.toHaveBeenCalled();
  });

  it("accepts a matching expected account without trusting a body-selected account", async () => {
    const response = await POST(new NextRequest("https://example.test/api/alpha-exchange/phone/send-code", {
      method: "POST", headers: { "Content-Type": "application/json", "x-alpha-expected-user-id": "user-1" },
      body: JSON.stringify({ phone: "+972541234567", userId: "other" }),
    }));
    expect(response.status).toBe(200);
    expect(mocks.beginProfilePhoneVerification).toHaveBeenCalledExactlyOnceWith({ userId: "user-1", phone: "+972541234567" });
    expect(await response.json()).toMatchObject({ ok: true, channel: "whatsapp" });
  });

  it.each(["sms", "whatsapp"])("binds the persisted challenge to the selected %s channel", async channel => {
    mocks.sendPhoneVerificationCode.mockResolvedValue({ ok: true, channel });
    const response = await POST(new NextRequest("https://example.test/api/alpha-exchange/phone/send-code", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone: "+972541234567", channel }),
    }));
    expect(response.status).toBe(200);
    expect(mocks.beginProfilePhoneVerification).toHaveBeenCalledExactlyOnceWith({ userId: "user-1", phone: "+972541234567", channel });
    expect(mocks.sendPhoneVerificationCode).toHaveBeenCalledWith(expect.objectContaining({ channel }));
    if (channel === "whatsapp") {
      expect(mocks.recordWhatsAppOtpDispatch).toHaveBeenCalledExactlyOnceWith({ userId: "user-1", phone: "+972541234567", code: "482901", challengeId: "fixture-challenge" });
    } else {
      expect(mocks.recordWhatsAppOtpDispatch).not.toHaveBeenCalled();
    }
  });

  it("rejects an invalid choice before creating an account challenge", async () => {
    const response = await POST(new NextRequest("https://example.test/api/alpha-exchange/phone/send-code", {
      method: "POST", body: JSON.stringify({ phone: "+972541234567", channel: "auto" }),
    }));
    expect(response.status).toBe(400);
    expect(mocks.beginProfilePhoneVerification).not.toHaveBeenCalled();
    expect(mocks.sendPhoneVerificationCode).not.toHaveBeenCalled();
  });

  it("does not replace a challenge or consume its send allowance when a channel is unavailable", async () => {
    mocks.phoneVerificationDeliveryPreflight.mockReturnValue({ ok: false, error: "Unavailable", supportCode: "OTP_PROVIDER_CONFIGURATION" });
    const response = await POST(new NextRequest("https://example.test/api/alpha-exchange/phone/send-code", {
      method: "POST", body: JSON.stringify({ phone: "+972541234567", channel: "whatsapp" }),
    }));
    expect(response.status).toBe(503);
    expect(mocks.beginProfilePhoneVerification).not.toHaveBeenCalled();
    expect(mocks.sendPhoneVerificationCode).not.toHaveBeenCalled();
  });

  it("returns authenticated, uncached channel capabilities", async () => {
    const response = await GET(new NextRequest("https://example.test/api/alpha-exchange/phone/send-code"));
    expect(response!.headers.get("cache-control")).toBe("no-store");
    expect(await response!.json()).toEqual({ channels: { sms: true, whatsapp: true } });
    const denied = new Response("Unauthorized", { status: 401 });
    mocks.requireApiUser.mockResolvedValue({ user: null, unauthorized: denied });
    expect(await GET(new NextRequest("https://example.test/api/alpha-exchange/phone/send-code"))).toBe(denied);
  });

  it("returns email-only mode without rate limiting, persisting, or sending a code", async () => {
    vi.stubEnv("ALPHA_EXCHANGE_PHONE_VERIFICATION_ENABLED", "false");
    const request = new NextRequest("https://example.test/api/alpha-exchange/phone/send-code", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone: "+972541234567" }),
    });

    const response = await POST(request);

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({
      error: "Phone verification is disabled. Email verification is the active verification method.",
      supportCode: "OTP_PROVIDER_CONFIGURATION",
    });
    expect(mocks.checkSharedRateLimit).not.toHaveBeenCalled();
    expect(mocks.beginProfilePhoneVerification).not.toHaveBeenCalled();
    expect(mocks.sendPhoneVerificationCode).not.toHaveBeenCalled();
  });

  it("passes the persisted code to the selected provider without returning it", async () => {
    const request = new NextRequest("https://example.test/api/alpha-exchange/phone/send-code", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Locale": "ar" },
      body: JSON.stringify({ phone: "+972541234567" }),
    });

    const response = await POST(request);
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(mocks.sendPhoneVerificationCode).toHaveBeenCalledWith({
      phone: "+972541234567",
      code: "482901",
      locale: "ar",
    });
    expect(payload).toEqual(expect.objectContaining({ ok: true, channel: "whatsapp" }));
    expect(JSON.stringify(payload)).not.toContain("fixture-challenge");
    expect(JSON.stringify(payload)).not.toContain("482901");
  });

  it("returns a controlled unavailable response when the selected provider gate is closed", async () => {
    mocks.sendPhoneVerificationCode.mockResolvedValue({
      ok: false,
      provider: "whatsapp",
      retryable: false,
      supportCode: "OTP_PROVIDER_CONFIGURATION",
      error: "Phone verification delivery is temporarily unavailable.",
    });
    const request = new NextRequest("https://example.test/api/alpha-exchange/phone/send-code", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone: "+972541234567" }),
    });

    const response = await POST(request);
    const payload = await response.json();

    expect(response.status).toBe(503);
    expect(mocks.recordWhatsAppOtpDispatch).not.toHaveBeenCalled();
    expect(payload).toEqual({
      error: "Phone verification delivery is temporarily unavailable.",
      supportCode: "OTP_PROVIDER_CONFIGURATION",
    });
    expect(JSON.stringify(payload)).not.toContain("482901");
  });
});
