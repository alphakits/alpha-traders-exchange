import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const mocks = vi.hoisted(() => ({
  getWhatsAppAuthenticationReadiness: vi.fn(),
  sendWhatsAppAuthenticationCodeWithRetry: vi.fn(),
  sendTwilioMessageWithRetry: vi.fn(),
  getBilingualOtpSms: vi.fn((code: string) => `verification:${code}`),
  logEvent: vi.fn(),
}));

vi.mock("@/lib/structured-logging", () => ({ logEvent: mocks.logEvent }));

vi.mock("@/lib/notification-platform", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/notification-platform")>(),
  getBilingualOtpSms: mocks.getBilingualOtpSms,
  isTwilioOtpSendEnabled: (env: NodeJS.ProcessEnv = process.env) => (
    env.ALPHA_EXCHANGE_TWILIO_OTP_SEND_ENABLED?.trim().toLowerCase() === "true"
    ||
    env.ALPHA_EXCHANGE_TWILIO_SEND_ENABLED?.trim().toLowerCase() === "true"
  ),
  normalizeE164: (phone: string) => /^\+[1-9]\d{7,14}$/.test(phone) ? phone : null,
  sendTwilioMessageWithRetry: mocks.sendTwilioMessageWithRetry,
}));

vi.mock("@/lib/whatsapp-platform", () => ({
  getWhatsAppAuthenticationReadiness: mocks.getWhatsAppAuthenticationReadiness,
  sendWhatsAppAuthenticationCodeWithRetry: mocks.sendWhatsAppAuthenticationCodeWithRetry,
}));

import {
  getPhoneVerificationProvider,
  sendPhoneVerificationCode,
} from "@/lib/phone-verification-delivery";

describe("phone verification delivery selection", () => {
  beforeEach(() => {
    mocks.getWhatsAppAuthenticationReadiness.mockReset().mockReturnValue({ readyToSend: false });
    mocks.sendWhatsAppAuthenticationCodeWithRetry.mockReset();
    mocks.sendTwilioMessageWithRetry.mockReset();
    mocks.getBilingualOtpSms.mockClear();
    mocks.logEvent.mockReset();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("keeps phone delivery disabled when Twilio credentials exist without explicit enablement", async () => {
    vi.stubEnv("TWILIO_ACCOUNT_SID", "ACtest");
    vi.stubEnv("TWILIO_AUTH_TOKEN", "token");
    vi.stubEnv("TWILIO_PHONE_NUMBER", "+15551234567");

    expect(getPhoneVerificationProvider()).toBe("disabled");
    await expect(sendPhoneVerificationCode({
      phone: "+15557654321",
      code: "482901",
      locale: "en",
    })).resolves.toEqual(expect.objectContaining({
      ok: false,
      provider: "disabled",
      retryable: false,
      supportCode: "OTP_PROVIDER_CONFIGURATION",
    }));

    expect(mocks.sendTwilioMessageWithRetry).not.toHaveBeenCalled();
    expect(mocks.sendWhatsAppAuthenticationCodeWithRetry).not.toHaveBeenCalled();
  });

  it("uses Twilio only when phone verification, the provider, and the send gate are all explicitly enabled", async () => {
    vi.stubEnv("ALPHA_EXCHANGE_PHONE_VERIFICATION_ENABLED", "true");
    vi.stubEnv("ALPHA_EXCHANGE_PHONE_VERIFICATION_PROVIDER", "twilio");
    vi.stubEnv("ALPHA_EXCHANGE_TWILIO_SEND_ENABLED", "true");
    vi.stubEnv("TWILIO_ACCOUNT_SID", "ACtest");
    vi.stubEnv("TWILIO_AUTH_TOKEN", "token");
    vi.stubEnv("TWILIO_PHONE_NUMBER", "+15551234567");
    mocks.sendTwilioMessageWithRetry.mockResolvedValue({ ok: true, sid: "SM1", status: "queued", attempts: 1 });

    expect(getPhoneVerificationProvider()).toBe("twilio");
    await expect(sendPhoneVerificationCode({
      phone: "+15557654321",
      code: "482901",
      locale: "en",
    })).resolves.toEqual({ ok: true, provider: "twilio", channel: "sms" });

    expect(mocks.sendTwilioMessageWithRetry).toHaveBeenCalledWith({
      to: "+15557654321",
      body: "verification:482901",
      purpose: "verification",
      maxAttempts: 1,
    });
    expect(mocks.sendWhatsAppAuthenticationCodeWithRetry).not.toHaveBeenCalled();
  });

  it("records provider failure diagnostics without the recipient, OTP, credentials, or raw error", async () => {
    vi.stubEnv("ALPHA_EXCHANGE_PHONE_VERIFICATION_ENABLED", "true");
    vi.stubEnv("ALPHA_EXCHANGE_PHONE_VERIFICATION_PROVIDER", "twilio");
    vi.stubEnv("ALPHA_EXCHANGE_TWILIO_OTP_SEND_ENABLED", "true");
    vi.stubEnv("TWILIO_ACCOUNT_SID", "ACprivate");
    vi.stubEnv("TWILIO_AUTH_TOKEN", "private-token");
    vi.stubEnv("TWILIO_PHONE_NUMBER", "+15551234567");
    mocks.sendTwilioMessageWithRetry.mockResolvedValue({ ok: false, httpStatus: 401, providerCode: "20003", attempts: 1, retryable: false, error: "private provider message +972541234567 482901" });
    await sendPhoneVerificationCode({ phone: "+972541234567", code: "482901" });
    expect(mocks.logEvent).toHaveBeenCalledWith("warn", expect.objectContaining({ metadata: { provider: "twilio", httpStatus: 401, providerErrorNumber: 20003, attempts: 1, retryable: false } }));
    const logged = JSON.stringify(mocks.logEvent.mock.calls);
    for (const privateValue of ["+972541234567", "+15551234567", "482901", "ACprivate", "private-token", "private provider message"]) expect(logged).not.toContain(privateValue);
  });

  it("uses the reviewed authentication sender when WhatsApp is selected and ready", async () => {
    vi.stubEnv("ALPHA_EXCHANGE_PHONE_VERIFICATION_ENABLED", "true");
    vi.stubEnv("ALPHA_EXCHANGE_PHONE_VERIFICATION_PROVIDER", "whatsapp");
    mocks.getWhatsAppAuthenticationReadiness.mockReturnValue({ readyToSend: true });
    mocks.sendWhatsAppAuthenticationCodeWithRetry.mockResolvedValue({ ok: true, status: "accepted", messageId: "synthetic", attempts: 1 });
    expect(getPhoneVerificationProvider()).toBe("whatsapp");
    expect(await sendPhoneVerificationCode({ phone: "+972541234567", code: "482901", locale: "ar" }))
      .toEqual({ ok: true, provider: "whatsapp", channel: "whatsapp", providerStatus: "accepted" });
    expect(mocks.sendWhatsAppAuthenticationCodeWithRetry).toHaveBeenCalledExactlyOnceWith({ to: "+972541234567", code: "482901", locale: "ar", maxAttempts: 1 });
    expect(mocks.sendTwilioMessageWithRetry).not.toHaveBeenCalled();
  });
  it("does not switch to SMS or expose private details after an ambiguous WhatsApp result", async () => {
    vi.stubEnv("ALPHA_EXCHANGE_PHONE_VERIFICATION_ENABLED", "true");
    vi.stubEnv("ALPHA_EXCHANGE_PHONE_VERIFICATION_PROVIDER", "whatsapp");
    mocks.getWhatsAppAuthenticationReadiness.mockReturnValue({ readyToSend: true });
    mocks.sendWhatsAppAuthenticationCodeWithRetry.mockResolvedValue({ ok: false, retryable: true, reason: "timeout",
      error: "private details +972541234567 482901", attempts: 1 });
    const result = await sendPhoneVerificationCode({ phone: "+972541234567", code: "482901", channel: "whatsapp" });
    expect(result).toMatchObject({ ok: false, provider: "whatsapp", supportCode: "OTP_PROVIDER_DELIVERY", retryable: true });
    expect(mocks.sendTwilioMessageWithRetry).not.toHaveBeenCalled();
    const publicAndLogText = JSON.stringify([result, mocks.logEvent.mock.calls]);
    for (const hidden of ["+972541234567", "482901", "private details"]) expect(publicAndLogText).not.toContain(hidden);
  });

  it("fails closed without falling back when WhatsApp approval is not ready", async () => {
    vi.stubEnv("ALPHA_EXCHANGE_PHONE_VERIFICATION_ENABLED", "true");
    vi.stubEnv("ALPHA_EXCHANGE_PHONE_VERIFICATION_PROVIDER", "whatsapp");
    mocks.getWhatsAppAuthenticationReadiness.mockReturnValue({ readyToSend: false });

    const result = await sendPhoneVerificationCode({
      phone: "+972541234567",
      code: "482901",
      locale: "en",
    });

    expect(result).toEqual(expect.objectContaining({
      ok: false,
      provider: "disabled",
      retryable: false,
      supportCode: "OTP_PROVIDER_CONFIGURATION",
    }));
    expect(mocks.sendWhatsAppAuthenticationCodeWithRetry).not.toHaveBeenCalled();
    expect(mocks.sendTwilioMessageWithRetry).not.toHaveBeenCalled();
    expect(JSON.stringify(result)).not.toContain("482901");
  });

  it("rejects invalid provider configuration and malformed inputs without sending", async () => {
    vi.stubEnv("ALPHA_EXCHANGE_PHONE_VERIFICATION_ENABLED", "true");
    vi.stubEnv("ALPHA_EXCHANGE_PHONE_VERIFICATION_PROVIDER", "auto");
    expect(getPhoneVerificationProvider()).toBeNull();
    await expect(sendPhoneVerificationCode({
      phone: "+972541234567",
      code: "482901",
    })).resolves.toEqual(expect.objectContaining({
      ok: false,
      supportCode: "OTP_PROVIDER_CONFIGURATION",
    }));

    vi.stubEnv("ALPHA_EXCHANGE_PHONE_VERIFICATION_PROVIDER", "whatsapp");
    await expect(sendPhoneVerificationCode({
      phone: "+972541234567",
      code: "12345",
    })).resolves.toEqual(expect.objectContaining({
      ok: false,
      supportCode: "OTP_PROVIDER_CONFIGURATION",
    }));
    await expect(sendPhoneVerificationCode({
      phone: "0541234567",
      code: "482901",
    })).resolves.toEqual(expect.objectContaining({
      ok: false,
      supportCode: "OTP_PHONE_INVALID",
    }));
    expect(mocks.sendWhatsAppAuthenticationCodeWithRetry).not.toHaveBeenCalled();
    expect(mocks.sendTwilioMessageWithRetry).not.toHaveBeenCalled();
  });
});
