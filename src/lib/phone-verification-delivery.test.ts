import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const mocks = vi.hoisted(() => ({
  getWhatsAppAuthenticationReadiness: vi.fn(),
  sendWhatsAppAuthenticationCodeWithRetry: vi.fn(),
  sendTwilioMessageWithRetry: vi.fn(),
  sendVonageVerificationCode: vi.fn(),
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

vi.mock("@/lib/vonage-sms", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/vonage-sms")>(),
  sendVonageVerificationCode: mocks.sendVonageVerificationCode,
}));

import {
  getPhoneVerificationProvider,
  getPhoneVerificationChannels,
  phoneVerificationDeliveryPreflight,
  sendPhoneVerificationCode,
} from "@/lib/phone-verification-delivery";

describe("phone verification delivery selection", () => {
  beforeEach(() => {
    mocks.getWhatsAppAuthenticationReadiness.mockReset().mockReturnValue({ readyToSend: false });
    mocks.sendWhatsAppAuthenticationCodeWithRetry.mockReset();
    mocks.sendTwilioMessageWithRetry.mockReset();
    mocks.sendVonageVerificationCode.mockReset();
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

  it("keeps legacy WhatsApp configuration unavailable even when its provider is ready", async () => {
    vi.stubEnv("ALPHA_EXCHANGE_PHONE_VERIFICATION_ENABLED", "true");
    vi.stubEnv("ALPHA_EXCHANGE_PHONE_VERIFICATION_PROVIDER", "whatsapp");
    mocks.getWhatsAppAuthenticationReadiness.mockReturnValue({ readyToSend: true });
    expect(getPhoneVerificationProvider()).toBe("disabled");
    expect(await sendPhoneVerificationCode({ phone: "+972541234567", code: "482901", locale: "ar" })).toMatchObject({ ok: false });
    expect(mocks.sendWhatsAppAuthenticationCodeWithRetry).not.toHaveBeenCalled();
    expect(mocks.sendTwilioMessageWithRetry).not.toHaveBeenCalled();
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

  describe("explicitly selected Vonage draft transport", () => {
    beforeEach(() => {
      // Synthetic local configuration only. The actual provider call is mocked.
      vi.stubEnv("ALPHA_EXCHANGE_PHONE_VERIFICATION_ENABLED", "true");
      vi.stubEnv("ALPHA_EXCHANGE_PHONE_VERIFICATION_PROVIDER", "vonage");
      vi.stubEnv("ALPHA_EXCHANGE_VONAGE_OTP_SEND_ENABLED", "true");
      vi.stubEnv("VONAGE_API_KEY", "abcd1234");
      vi.stubEnv("VONAGE_API_SECRET", "fixture-vonage-secret");
      vi.stubEnv("ALPHA_EXCHANGE_VONAGE_IL_ALPHA_TRADER_SENDER_REVIEW_REFERENCE", "fixture-sender-review");
      vi.stubEnv("ALPHA_EXCHANGE_VONAGE_IL_OTP_USE_CASE_REVIEW_REFERENCE", "fixture-use-case-review");
      // Even a ready legacy provider must never be an implicit fallback.
      vi.stubEnv("ALPHA_EXCHANGE_TWILIO_OTP_SEND_ENABLED", "true");
      vi.stubEnv("TWILIO_ACCOUNT_SID", "ACfixture");
      vi.stubEnv("TWILIO_AUTH_TOKEN", "fixture-twilio-token");
      vi.stubEnv("TWILIO_PHONE_NUMBER", "+15551234567");
      mocks.sendVonageVerificationCode.mockResolvedValue({ ok: true, provider: "vonage", channel: "sms", outcome: "accepted", deliveryConfirmed: false, attempts: 1 });
    });

    it.each([undefined, "sms"] as const)("delegates the persisted code once for channel %s and reports only queued acceptance", async (channel) => {
      expect(getPhoneVerificationProvider()).toBe("vonage");
      expect(getPhoneVerificationChannels()).toEqual({ sms: true, whatsapp: false });
      expect(phoneVerificationDeliveryPreflight("+972541234567", channel)).toBeNull();
      const result = await sendPhoneVerificationCode({ phone: "+972541234567", code: "000012", channel, locale: "ar" });
      expect(result).toEqual({ ok: true, provider: "vonage", channel: "sms", deliveryStatus: "queued" });
      expect(mocks.sendVonageVerificationCode).toHaveBeenCalledExactlyOnceWith({ phone: "+972541234567", code: "000012" });
      expect(mocks.sendTwilioMessageWithRetry).not.toHaveBeenCalled();
      expect(mocks.sendWhatsAppAuthenticationCodeWithRetry).not.toHaveBeenCalled();
      expect(result).not.toHaveProperty("phoneVerifiedAt");
      expect(result).not.toHaveProperty("verifiedPhone");
    });

    it.each([
      "ALPHA_EXCHANGE_PHONE_VERIFICATION_ENABLED",
      "ALPHA_EXCHANGE_VONAGE_OTP_SEND_ENABLED",
      "VONAGE_API_KEY",
      "VONAGE_API_SECRET",
      "ALPHA_EXCHANGE_VONAGE_IL_ALPHA_TRADER_SENDER_REVIEW_REFERENCE",
      "ALPHA_EXCHANGE_VONAGE_IL_OTP_USE_CASE_REVIEW_REFERENCE",
    ])("fails closed before any provider call without %s", async (key) => {
      vi.stubEnv(key, undefined);
      expect(getPhoneVerificationProvider()).toBe("disabled");
      expect(getPhoneVerificationChannels()).toEqual({ sms: false, whatsapp: false });
      expect(phoneVerificationDeliveryPreflight("+972541234567", "sms")).toMatchObject({ ok: false, provider: "vonage", supportCode: "OTP_PROVIDER_CONFIGURATION" });
      await expect(sendPhoneVerificationCode({ phone: "+972541234567", code: "482901", channel: "sms" })).resolves.toMatchObject({ ok: false, retryable: false, supportCode: "OTP_PROVIDER_CONFIGURATION" });
      expect(mocks.sendVonageVerificationCode).not.toHaveBeenCalled();
      expect(mocks.sendTwilioMessageWithRetry).not.toHaveBeenCalled();
    });

    it.each([undefined, "false", "1", "yes"])("requires an explicit master opt-in even in production: %s", async (flag) => {
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("VERCEL", "1");
      vi.stubEnv("ALPHA_EXCHANGE_PHONE_VERIFICATION_ENABLED", flag);
      expect(getPhoneVerificationProvider()).toBe("disabled");
      expect(getPhoneVerificationChannels()).toEqual({ sms: false, whatsapp: false });
      await expect(sendPhoneVerificationCode({ phone: "+972541234567", code: "482901", channel: "sms" })).resolves.toMatchObject({ ok: false, retryable: false, supportCode: "OTP_PROVIDER_CONFIGURATION" });
      expect(mocks.sendVonageVerificationCode).not.toHaveBeenCalled();
      expect(mocks.sendTwilioMessageWithRetry).not.toHaveBeenCalled();
    });

    it.each([undefined, "disabled", "auto", "nexmo", "whatsapp"])("does not infer Vonage from its credentials when provider is %s", async (provider) => {
      vi.stubEnv("ALPHA_EXCHANGE_PHONE_VERIFICATION_PROVIDER", provider);
      expect(getPhoneVerificationChannels()).toEqual({ sms: false, whatsapp: false });
      await expect(sendPhoneVerificationCode({ phone: "+972541234567", code: "482901", channel: "sms" })).resolves.toMatchObject({ ok: false, retryable: false });
      expect(mocks.sendVonageVerificationCode).not.toHaveBeenCalled();
      expect(mocks.sendTwilioMessageWithRetry).not.toHaveBeenCalled();
    });

    it("keeps an explicit Twilio selection unchanged when Vonage is also configured", async () => {
      vi.stubEnv("ALPHA_EXCHANGE_PHONE_VERIFICATION_PROVIDER", "twilio");
      mocks.sendTwilioMessageWithRetry.mockResolvedValue({ ok: true, sid: "SMfixture", status: "queued", attempts: 1 });
      expect(getPhoneVerificationProvider()).toBe("twilio");
      await expect(sendPhoneVerificationCode({ phone: "+15557654321", code: "482901", channel: "sms" })).resolves.toEqual({ ok: true, provider: "twilio", channel: "sms" });
      expect(mocks.sendTwilioMessageWithRetry).toHaveBeenCalledTimes(1);
      expect(mocks.sendVonageVerificationCode).not.toHaveBeenCalled();
    });

    it("does not route a WhatsApp channel request to Vonage", async () => {
      await expect(sendPhoneVerificationCode({ phone: "+972541234567", code: "482901", channel: "whatsapp" })).resolves.toMatchObject({ ok: false, provider: "whatsapp", supportCode: "OTP_PROVIDER_CONFIGURATION" });
      expect(mocks.sendVonageVerificationCode).not.toHaveBeenCalled();
      expect(mocks.sendTwilioMessageWithRetry).not.toHaveBeenCalled();
      expect(mocks.sendWhatsAppAuthenticationCodeWithRetry).not.toHaveBeenCalled();
    });

    it.each(["+15557654321", "+8613812345678", "+447700900000", "+97221234567"])("rejects destination %s in preflight before challenge issuance or sending", async (phone) => {
      expect(phoneVerificationDeliveryPreflight(phone, "sms")).toMatchObject({ ok: false, provider: "vonage", retryable: false, supportCode: "OTP_PHONE_INVALID" });
      await expect(sendPhoneVerificationCode({ phone, code: "482901", channel: "sms" })).resolves.toMatchObject({ ok: false, provider: "vonage", retryable: false, supportCode: "OTP_PHONE_INVALID" });
      expect(mocks.sendVonageVerificationCode).not.toHaveBeenCalled();
      expect(mocks.sendTwilioMessageWithRetry).not.toHaveBeenCalled();
    });

    it("preserves existing local-number normalization during preflight without broadening the Israeli mobile scope", () => {
      expect(phoneVerificationDeliveryPreflight("054-1234567", "sms")).toBeNull();
      expect(phoneVerificationDeliveryPreflight("+972541234567", "sms")).toBeNull();
      expect(phoneVerificationDeliveryPreflight("not-a-phone", "sms")).toMatchObject({ ok: false, supportCode: "OTP_PHONE_INVALID" });
      expect(mocks.sendVonageVerificationCode).not.toHaveBeenCalled();
    });

    it("rejects malformed OTPs before calling Vonage", async () => {
      await expect(sendPhoneVerificationCode({ phone: "+972541234567", code: "12345", channel: "sms" })).resolves.toMatchObject({ ok: false, supportCode: "OTP_PROVIDER_CONFIGURATION" });
      expect(mocks.sendVonageVerificationCode).not.toHaveBeenCalled();
      expect(mocks.sendTwilioMessageWithRetry).not.toHaveBeenCalled();
    });

    it("sanitizes an unknown delivery outcome and never falls back to another provider", async () => {
      mocks.sendVonageVerificationCode.mockResolvedValue({
        ok: false, provider: "vonage", outcome: "unknown", reason: "http_outcome_unknown", retryable: false, attempts: 1,
        httpStatus: 503, providerStatus: "fixture-vonage-secret +972541234567 482901", error: "private provider text",
      });
      const result = await sendPhoneVerificationCode({ phone: "+972541234567", code: "482901", channel: "sms" });
      expect(result).toMatchObject({ ok: false, provider: "vonage", retryable: false, supportCode: "OTP_PROVIDER_DELIVERY" });
      expect(mocks.logEvent).toHaveBeenCalledWith("warn", expect.objectContaining({ metadata: {
        provider: "vonage", httpStatus: 503, providerErrorNumber: null, attempts: 1, retryable: false, deliveryOutcome: "unknown",
      } }));
      const exposed = JSON.stringify({ result, logs: mocks.logEvent.mock.calls });
      for (const privateValue of ["+972541234567", "482901", "abcd1234", "fixture-vonage-secret", "private provider text"]) expect(exposed).not.toContain(privateValue);
      expect(mocks.sendVonageVerificationCode).toHaveBeenCalledTimes(1);
      expect(mocks.sendTwilioMessageWithRetry).not.toHaveBeenCalled();
      expect(mocks.sendWhatsAppAuthenticationCodeWithRetry).not.toHaveBeenCalled();
    });

    it.each(["4", "8", "9", "15", "17", "29"])("reports provider configuration rejection %s without fallback or verification", async (providerStatus) => {
      mocks.sendVonageVerificationCode.mockResolvedValue({ ok: false, provider: "vonage", outcome: "rejected", reason: "provider_rejected", retryable: false, attempts: 1, httpStatus: 200, providerStatus });
      await expect(sendPhoneVerificationCode({ phone: "+972541234567", code: "482901", channel: "sms" })).resolves.toMatchObject({ ok: false, provider: "vonage", retryable: false, supportCode: "OTP_PROVIDER_CONFIGURATION" });
      expect(mocks.sendVonageVerificationCode).toHaveBeenCalledTimes(1);
      expect(mocks.sendTwilioMessageWithRetry).not.toHaveBeenCalled();
    });

    it("handles a gate closing at the transport boundary without switching providers", async () => {
      mocks.sendVonageVerificationCode.mockResolvedValue({ ok: false, provider: "vonage", outcome: "not_sent", reason: "send_disabled", retryable: false, attempts: 0 });
      await expect(sendPhoneVerificationCode({ phone: "+972541234567", code: "482901", channel: "sms" })).resolves.toMatchObject({ ok: false, provider: "vonage", retryable: false, supportCode: "OTP_PROVIDER_CONFIGURATION" });
      expect(mocks.sendVonageVerificationCode).toHaveBeenCalledTimes(1);
      expect(mocks.sendTwilioMessageWithRetry).not.toHaveBeenCalled();
    });

    it("contains unexpected adapter exceptions without exposing secrets or retrying", async () => {
      mocks.sendVonageVerificationCode.mockRejectedValue(new Error("fixture-vonage-secret +972541234567 482901 private provider text"));
      const result = await sendPhoneVerificationCode({ phone: "+972541234567", code: "482901", channel: "sms" });
      expect(result).toMatchObject({ ok: false, provider: "vonage", retryable: false, supportCode: "OTP_PROVIDER_DELIVERY" });
      const exposed = JSON.stringify({ result, logs: mocks.logEvent.mock.calls });
      for (const privateValue of ["fixture-vonage-secret", "+972541234567", "482901", "private provider text"]) expect(exposed).not.toContain(privateValue);
      expect(mocks.sendVonageVerificationCode).toHaveBeenCalledTimes(1);
      expect(mocks.sendTwilioMessageWithRetry).not.toHaveBeenCalled();
    });
  });
});
