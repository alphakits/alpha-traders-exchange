import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { sendTwilioWhatsAppTemplate } from "@/lib/twilio-whatsapp";
import { getWhatsAppAuthenticationReadiness, getWhatsAppCloudReadiness, sendWhatsAppAuthenticationCode, sendWhatsAppTemplate, WHATSAPP_EVENT_TEMPLATES } from "@/lib/whatsapp-platform";

const account = `AC${"a".repeat(32)}`;
const message = `SM${"b".repeat(32)}`;
const enSid = `HX${"c".repeat(32)}`;
const arSid = `HX${"d".repeat(32)}`;
function configure() {
  vi.stubEnv("ALPHA_EXCHANGE_WHATSAPP_PROVIDER", "twilio");
  vi.stubEnv("ALPHA_EXCHANGE_WHATSAPP_SEND_ENABLED", "true");
  vi.stubEnv("ALPHA_EXCHANGE_WHATSAPP_AUTH_SEND_ENABLED", "true");
  vi.stubEnv("ALPHA_EXCHANGE_WHATSAPP_AUTH_TEMPLATE_APPROVED", "true");
  vi.stubEnv("ALPHA_EXCHANGE_WHATSAPP_POLICY_APPROVED", "true");
  vi.stubEnv("ALPHA_EXCHANGE_WHATSAPP_POLICY_APPROVAL_REFERENCE", "unit-test-approval");
  vi.stubEnv("TWILIO_ACCOUNT_SID", account);
  vi.stubEnv("TWILIO_AUTH_TOKEN", "unit-test-token");
  vi.stubEnv("TWILIO_WHATSAPP_FROM", "+15551234567");
  vi.stubEnv("TWILIO_WHATSAPP_CONTENT_SIDS", JSON.stringify(Object.fromEntries([
    ...Object.values(WHATSAPP_EVENT_TEMPLATES).map(template => [template.name, { en: enSid, ar: arSid }]),
    ["alpha_phone_verification", { en: enSid, ar: arSid }],
  ])));
}
beforeEach(configure);
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("Twilio WhatsApp templates", () => {
  it("keeps authentication independent from the utility-notification send switch", async () => {
    vi.stubEnv("ALPHA_EXCHANGE_WHATSAPP_SEND_ENABLED", "false");
    expect(getWhatsAppCloudReadiness().readyToSend).toBe(false);
    expect(getWhatsAppAuthenticationReadiness()).toMatchObject({ provider: "twilio_whatsapp", readyToSend: true });
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ sid: message, status: "queued" }, { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await sendWhatsAppAuthenticationCode({ to: "+972501234567", code: "482901", locale: "ar" });
    expect(result).toEqual({ ok: true, messageId: message, status: "accepted" });
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ redirect: "error" });
    const payload = new URLSearchParams(String(fetchMock.mock.calls[0][1].body));
    expect(payload.get("To")).toBe("whatsapp:+972501234567");
    expect(payload.get("From")).toBe("whatsapp:+15551234567");
    expect(payload.get("ContentSid")).toBe(arSid);
    expect(JSON.parse(payload.get("ContentVariables")!)).toEqual({ "1": "482901" });
    expect(payload.has("Body")).toBe(false);
    expect(payload.get("StatusCallback")).toMatch(/\/api\/twilio\/whatsapp\/webhook$/);
    expect(JSON.stringify(result)).not.toMatch(/482901|unit-test-token|972501234567/);
  });
  it.each(["ALPHA_EXCHANGE_WHATSAPP_AUTH_SEND_ENABLED", "ALPHA_EXCHANGE_WHATSAPP_AUTH_TEMPLATE_APPROVED", "ALPHA_EXCHANGE_WHATSAPP_POLICY_APPROVED"])("fails closed when %s is off", async flag => {
    vi.stubEnv(flag, "false");
    const fetchMock = vi.fn(); vi.stubGlobal("fetch", fetchMock);
    expect((await sendWhatsAppAuthenticationCode({ to: "+972501234567", code: "482901" })).ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("requires both approved language mappings and rejects malformed configuration", () => {
    vi.stubEnv("TWILIO_WHATSAPP_CONTENT_SIDS", JSON.stringify({ alpha_phone_verification: { en: enSid } }));
    expect(getWhatsAppAuthenticationReadiness().readyToSend).toBe(false);
    vi.stubEnv("TWILIO_WHATSAPP_CONTENT_SIDS", "invalid JSON");
    expect(getWhatsAppCloudReadiness().readyToSend).toBe(false);
  });
  it("rejects sending a code to its own WhatsApp sender before making a request", async () => {
    const fetchMock = vi.fn(); vi.stubGlobal("fetch", fetchMock);
    expect(await sendWhatsAppAuthenticationCode({ to: "+15551234567", code: "482901" })).toMatchObject({ ok: false, reason: "not_ready", retryable: false });
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it.each(Object.entries(WHATSAPP_EVENT_TEMPLATES))(
    "blocks currency-trade event %s through both the wrapper and direct Twilio helper", async (event, definition) => {
      const fetchMock = vi.fn().mockResolvedValue(Response.json({ sid: message, status: "queued" }, { status: 201 }));
      vi.stubGlobal("fetch", fetchMock);
      expect(getWhatsAppCloudReadiness()).toMatchObject({
        configured: true, readyToSend: false, state: "blocked_by_policy",
        missingRequirements: ["currency_trade_policy"],
      });
      expect(await sendWhatsAppTemplate({
        to: "+972501234567", event: event as keyof typeof WHATSAPP_EVENT_TEMPLATES, locale: "en",
      })).toMatchObject({ ok: false, retryable: false, reason: "currency_trade_policy_block" });
      expect(await sendTwilioWhatsAppTemplate({
        to: "+972501234567", templateName: definition.name, locale: "en",
      })).toMatchObject({ ok: false, retryable: false, reason: "currency_trade_policy_block" });
      // Adding an OTP-shaped argument cannot reclassify a trade template.
      expect(await sendTwilioWhatsAppTemplate({
        to: "+972501234567", templateName: definition.name, locale: "ar", code: "482901",
      })).toMatchObject({ ok: false, retryable: false, reason: "currency_trade_policy_block" });
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );
  it("rejects non-string template names before object-key coercion can bypass the guard", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    for (const templateName of [["alpha_new_request"], { toString: () => "alpha_new_request" }]) {
      expect(await sendTwilioWhatsAppTemplate({
        to: "+972501234567", templateName: templateName as unknown as string,
      })).toMatchObject({ ok: false, retryable: false, reason: "invalid_event" });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("rejects configured arbitrary aliases and malformed authentication codes before any request", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("TWILIO_WHATSAPP_CONTENT_SIDS", JSON.stringify({
      alpha_phone_verification: { en: enSid, ar: arSid },
      unreviewed_alias: { en: enSid, ar: arSid },
    }));
    expect(await sendTwilioWhatsAppTemplate({
      to: "+972501234567", templateName: "unreviewed_alias", code: "482901",
    })).toMatchObject({ ok: false, retryable: false, reason: "invalid_event" });
    for (const code of [undefined, "", "12345", "1234567", "12a456", " 123456"]) {
      expect(await sendTwilioWhatsAppTemplate({
        to: "+972501234567", templateName: "alpha_phone_verification", code,
      })).toMatchObject({ ok: false, retryable: false, reason: "invalid_otp" });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("does not report a failed or incomplete provider response as successful delivery", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ sid: message, status: "failed" }, { status: 201 })));
    expect(await sendWhatsAppAuthenticationCode({ to: "+972501234567", code: "482901" })).toMatchObject({ ok: false, reason: "provider_rejected", retryable: false });
  });
});
