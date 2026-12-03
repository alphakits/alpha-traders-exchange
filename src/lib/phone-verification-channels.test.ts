import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const mocks = vi.hoisted(() => ({ readiness: vi.fn(), whatsapp: vi.fn(), sms: vi.fn() }));
vi.mock("@/lib/whatsapp-platform", () => ({ getWhatsAppAuthenticationReadiness: mocks.readiness, sendWhatsAppAuthenticationCodeWithRetry: mocks.whatsapp }));
vi.mock("@/lib/notification-platform", async importOriginal => ({ ...await importOriginal<typeof import("@/lib/notification-platform")>(), sendTwilioMessageWithRetry: mocks.sms }));
import { getPhoneVerificationChannels, phoneVerificationDeliveryPreflight, resolvePhoneVerificationChannel, sendPhoneVerificationCode } from "./phone-verification-delivery";
import { getTwilioSmsSender } from "./notification-platform";
import { parsePhoneVerificationChannel } from "./phone-verification-channel";
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("ALPHA_EXCHANGE_PHONE_VERIFICATION_ENABLED", "true");
  vi.stubEnv("ALPHA_EXCHANGE_PHONE_VERIFICATION_PROVIDER", "twilio");
  vi.stubEnv("ALPHA_EXCHANGE_TWILIO_OTP_SEND_ENABLED", "true");
  vi.stubEnv("TWILIO_ACCOUNT_SID", "ACtest");
  vi.stubEnv("TWILIO_AUTH_TOKEN", "test-token");
  vi.stubEnv("TWILIO_PHONE_NUMBER", "+15551234567");
  mocks.readiness.mockReturnValue({ provider: "meta_whatsapp_cloud", readyToSend: true });
  mocks.sms.mockResolvedValue({ ok: true, attempts: 1 });
  mocks.whatsapp.mockResolvedValue({ ok: true, attempts: 1 });
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
describe("member-selected phone verification channels", () => {
  it.each([null, true, "email", "auto", {}, []])("rejects a supplied invalid channel %j", value => expect(parsePhoneVerificationChannel(value)).toBeNull());
  it("preserves omitted channels for older clients", () => expect(parsePhoneVerificationChannel(undefined)).toBeUndefined());
  it("sends SMS only and reports WhatsApp unavailable even if its provider is ready", async () => {
    expect(getPhoneVerificationChannels()).toEqual({ sms: true, whatsapp: false });
    expect(await sendPhoneVerificationCode({ phone: "+972501234567", code: "482901", channel: "sms" })).toMatchObject({ ok: true, channel: "sms" });
    expect(mocks.sms).toHaveBeenCalledTimes(1);
    expect(mocks.whatsapp).not.toHaveBeenCalled();
  });
  it("blocks explicit WhatsApp requests before any provider call", async () => {
    expect(await sendPhoneVerificationCode({ phone: "+972501234567", code: "482901", channel: "whatsapp" })).toMatchObject({ ok: false, supportCode: "OTP_PROVIDER_CONFIGURATION" });
    expect(mocks.sms).not.toHaveBeenCalled();
    expect(mocks.whatsapp).not.toHaveBeenCalled();
  });
  it("keeps both channels unavailable when SMS sending is disabled", async () => {
    vi.stubEnv("ALPHA_EXCHANGE_TWILIO_OTP_SEND_ENABLED", "false");
    vi.stubEnv("ALPHA_EXCHANGE_TWILIO_SEND_ENABLED", "false");
    expect(getPhoneVerificationChannels()).toEqual({ sms: false, whatsapp: false });
    expect(await sendPhoneVerificationCode({ phone: "+972501234567", code: "482901", channel: "whatsapp" })).toMatchObject({ ok: false });
    expect(mocks.sms).not.toHaveBeenCalled();
    expect(mocks.whatsapp).not.toHaveBeenCalled();
  });
  it.each([undefined, "sms", "whatsapp"] as const)("blocks %s OTP delivery in the production SMS-outage configuration", async channel => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("ALPHA_EXCHANGE_PHONE_VERIFICATION_ENABLED", "false");
    vi.stubEnv("ALPHA_EXCHANGE_PHONE_VERIFICATION_REQUIRED", "false");
    vi.stubEnv("ALPHA_EXCHANGE_PHONE_VERIFICATION_PROVIDER", "disabled");
    vi.stubEnv("ALPHA_EXCHANGE_TWILIO_OTP_SEND_ENABLED", "false");
    vi.stubEnv("ALPHA_EXCHANGE_TWILIO_SEND_ENABLED", "false");

    expect(getPhoneVerificationChannels()).toEqual({ sms: false, whatsapp: false });
    expect(await sendPhoneVerificationCode({ phone: "+972501234567", code: "482901", channel }))
      .toMatchObject({ ok: false, retryable: false, supportCode: "OTP_PROVIDER_CONFIGURATION" });
    expect(mocks.sms).not.toHaveBeenCalled();
    expect(mocks.whatsapp).not.toHaveBeenCalled();
  });
  it("checks unavailable channels and the self-sender configuration before generating a code", () => {
    mocks.readiness.mockReturnValue({ readyToSend: false });
    expect(phoneVerificationDeliveryPreflight("+972501234567", "whatsapp")).toMatchObject({ ok: false, supportCode: "OTP_PROVIDER_CONFIGURATION" });
    expect(phoneVerificationDeliveryPreflight("+15551234567", "sms")).toMatchObject({ ok: false, supportCode: "OTP_PROVIDER_CONFIGURATION" });
    vi.stubEnv("TWILIO_PHONE_NUMBER", "+972501234567");
    expect(phoneVerificationDeliveryPreflight("050-1234567", "sms")).toMatchObject({ ok: false, supportCode: "OTP_PROVIDER_CONFIGURATION" });
  });
  it("does not allow an explicit channel to bypass the master disable switch", async () => {
    vi.stubEnv("ALPHA_EXCHANGE_PHONE_VERIFICATION_ENABLED", "false");
    expect(getPhoneVerificationChannels()).toEqual({ sms: false, whatsapp: false });
    expect((await sendPhoneVerificationCode({ phone: "+972501234567", code: "482901", channel: "whatsapp" })).ok).toBe(false);
    expect(mocks.whatsapp).not.toHaveBeenCalled();
  });
  it("selects a deliberately configured SMS identity without changing the personal WhatsApp sender", () => {
    vi.stubEnv("TWILIO_SMS_FROM", "AlphaTrader");
    vi.stubEnv("TWILIO_WHATSAPP_FROM", "+15551234567");
    expect(getTwilioSmsSender()).toEqual({ From: "AlphaTrader" });
    expect(phoneVerificationDeliveryPreflight("+15551234567", "sms")).toBeNull();
    vi.stubEnv("TWILIO_SMS_FROM", "invalid sender exceeding length");
    expect(getTwilioSmsSender()).toBeNull();
    expect(getPhoneVerificationChannels().sms).toBe(false);
    vi.stubEnv("TWILIO_SMS_MESSAGING_SERVICE_SID", `MG${"a".repeat(32)}`);
    expect(getTwilioSmsSender()).toEqual({ MessagingServiceSid: `MG${"a".repeat(32)}` });
  });
  it("uses the same WhatsApp channel for older clients and challenges, without requiring the marketplace gate to be on", async () => {
    vi.stubEnv("ALPHA_EXCHANGE_PHONE_VERIFICATION_PROVIDER", "whatsapp");
    expect(resolvePhoneVerificationChannel()).toBe("whatsapp");
    expect(getPhoneVerificationChannels()).toEqual({ whatsapp: true, sms: false });
    expect(await sendPhoneVerificationCode({ phone: "+972501234567", code: "482901" })).toMatchObject({ ok: true, channel: "whatsapp", providerStatus: "accepted" });
    expect(mocks.whatsapp).toHaveBeenCalledTimes(1);
    expect(mocks.sms).not.toHaveBeenCalled();
  });

  it("refuses SMS even when Twilio is configured if proof must come from WhatsApp", async () => {
    vi.stubEnv("ALPHA_EXCHANGE_MARKETPLACE_WHATSAPP_VERIFICATION_REQUIRED", "true");
    expect(resolvePhoneVerificationChannel()).toBe("whatsapp");
    expect(getPhoneVerificationChannels()).toEqual({ sms: false, whatsapp: false });
    expect(await sendPhoneVerificationCode({ phone: "+972501234567", code: "482901", channel: "sms" })).toMatchObject({ ok: false });
    expect(mocks.sms).not.toHaveBeenCalled();
    expect(mocks.whatsapp).not.toHaveBeenCalled();
  });

  it("passes no destination or code into a public channel capability response", () => {
    expect(JSON.stringify(getPhoneVerificationChannels())).toBe('{"sms":true,"whatsapp":false}');
  });
});
