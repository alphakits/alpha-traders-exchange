import "server-only";

import {
  getBilingualOtpSms,
  getTwilioSmsSender,
  isTwilioOtpSendEnabled,
  normalizeE164,
  sendTwilioMessageWithRetry,
} from "@/lib/notification-platform";
import { isMarketplacePhoneVerificationEnabled } from "@/lib/phone-verification";
import { logEvent } from "@/lib/structured-logging";
import { normalizeIsraeliPhone } from "@/lib/phone-number-normalization";
import { getVonageSmsReadiness, sendVonageVerificationCode, type VonageSmsSendResult } from "@/lib/vonage-sms";
import type { PhoneVerificationChannel, PhoneVerificationChannels } from "@/lib/phone-verification-channel";
export type { PhoneVerificationChannel } from "@/lib/phone-verification-channel";

export type PhoneVerificationProvider = "disabled" | "twilio" | "vonage" | "whatsapp";
export type PhoneVerificationSupportCode =
  | "OTP_PROVIDER_CONFIGURATION"
  | "OTP_PHONE_INVALID"
  | "OTP_PROVIDER_DELIVERY";

export type PhoneVerificationDeliveryResult =
  | {
    ok: true;
    provider: PhoneVerificationProvider;
    channel: PhoneVerificationChannel;
    /** Provider acceptance does not prove delivery or phone ownership. */
    deliveryStatus?: "queued";
  }
  | {
    ok: false;
    provider?: PhoneVerificationProvider;
    retryable: boolean;
    error: string;
    supportCode: PhoneVerificationSupportCode;
  };

export function getPhoneVerificationProvider(
  env: NodeJS.ProcessEnv = process.env,
): PhoneVerificationProvider | null {
  if (!isMarketplacePhoneVerificationEnabled(env)) return "disabled";
  const configured = env.ALPHA_EXCHANGE_PHONE_VERIFICATION_PROVIDER?.trim().toLowerCase();
  if (!configured || configured === "disabled") return "disabled";
  if (configured === "whatsapp") return "disabled";
  if (configured === "twilio") return isTwilioOtpSendEnabled(env) ? "twilio" : "disabled";
  if (configured === "vonage") return vonageIsConfigured(env) ? "vonage" : "disabled";
  return null;
}

function vonageIsConfigured(env: NodeJS.ProcessEnv = process.env) {
  // Production keeps the account-verification capability available. The new
  // transport still requires an explicit master opt-in, independently of that
  // security capability, plus every provider-side local configuration gate.
  return env.ALPHA_EXCHANGE_PHONE_VERIFICATION_ENABLED?.trim().toLowerCase() === "true"
    && getVonageSmsReadiness(env).readyToAttempt;
}

function twilioIsConfigured(env: NodeJS.ProcessEnv = process.env) {
  return Boolean(
    env.TWILIO_ACCOUNT_SID?.trim()
    && env.TWILIO_AUTH_TOKEN?.trim()
    && getTwilioSmsSender(env),
  );
}

export function getPhoneVerificationChannels(env: NodeJS.ProcessEnv = process.env): PhoneVerificationChannels {
  const provider = env.ALPHA_EXCHANGE_PHONE_VERIFICATION_PROVIDER?.trim().toLowerCase();
  if (!isMarketplacePhoneVerificationEnabled(env)) return { sms: false, whatsapp: false };
  if (provider === "vonage") return { sms: vonageIsConfigured(env), whatsapp: false };
  if (provider !== "twilio") return { sms: false, whatsapp: false };
  return { sms: isTwilioOtpSendEnabled(env) && twilioIsConfigured(env), whatsapp: false };
}

export function phoneVerificationDeliveryPreflight(phone: string, channel?: PhoneVerificationChannel): Extract<PhoneVerificationDeliveryResult, { ok: false }> | null {
  const selected = channel ?? "sms";
  const configured = process.env.ALPHA_EXCHANGE_PHONE_VERIFICATION_PROVIDER?.trim().toLowerCase();
  const provider = selected === "whatsapp" ? "whatsapp" : configured === "vonage" ? "vonage" : "twilio";
  if (!getPhoneVerificationChannels()[selected]) return unavailable(provider);
  const normalized = normalizeIsraeliPhone(phone) ?? normalizeE164(phone);
  if (provider === "vonage") {
    return normalized && /^\+9725\d{8}$/.test(normalized) ? null : {
      ok: false,
      provider,
      retryable: false,
      supportCode: "OTP_PHONE_INVALID",
      error: "SMS verification currently supports Israeli mobile numbers only.",
    };
  }
  const sender = selected === "sms" ? getTwilioSmsSender() : null;
  const sameSmsSender = sender && "From" in sender && normalized === sender.From;
  if (normalized && sameSmsSender) return unavailable(provider);
  return null;
}

function unavailable(provider?: PhoneVerificationProvider): Extract<PhoneVerificationDeliveryResult, { ok: false }> {
  return {
    ok: false,
    provider,
    retryable: false,
    supportCode: "OTP_PROVIDER_CONFIGURATION",
    error: "Phone verification delivery is temporarily unavailable.",
  };
}

/**
 * SMS is the only available verification transport. WhatsApp requests fail
 * before a provider call, including requests from older app clients.
 */
export async function sendPhoneVerificationCode(input: {
  phone: string;
  code: string;
  locale?: "en" | "ar";
  channel?: PhoneVerificationChannel;
}): Promise<PhoneVerificationDeliveryResult> {
  const phone = normalizeE164(input.phone);
  if (!phone) {
    return {
      ok: false,
      retryable: false,
      supportCode: "OTP_PHONE_INVALID",
      error: "Enter a valid international phone number.",
    };
  }
  if (!/^\d{6}$/.test(input.code)) return unavailable();

  const configuredProvider = getPhoneVerificationProvider();
  if (!input.channel && (!configuredProvider || configuredProvider === "disabled")) return unavailable(configuredProvider ?? undefined);
  const provider = input.channel === "whatsapp" ? "whatsapp" : configuredProvider!;
  const preflight = phoneVerificationDeliveryPreflight(phone, input.channel);
  if (preflight) return preflight;

  if (provider === "vonage") {
    let result: VonageSmsSendResult;
    try {
      result = await sendVonageVerificationCode({ phone, code: input.code });
    } catch {
      // An unexpected transport error is ambiguous; never expose its contents
      // or resend through Twilio. The persisted challenge remains authoritative.
      result = { ok: false, provider: "vonage", outcome: "unknown", reason: "network_outcome_unknown", retryable: false, attempts: 1 };
    }
    if (result.ok) return { ok: true, provider, channel: "sms", deliveryStatus: "queued" };
    logEvent("warn", {
      event: "phone_verification_delivery_failed",
      outcome: "failed",
      reason: "Vonage verification message rejected or unavailable",
      metadata: {
        provider: "vonage",
        httpStatus: Number.isInteger(result.httpStatus) && result.httpStatus! >= 100 && result.httpStatus! <= 599 ? result.httpStatus : null,
        providerErrorNumber: /^\d{1,2}$/.test(result.providerStatus ?? "") ? Number(result.providerStatus) : null,
        attempts: result.attempts === 1 ? 1 : 0,
        retryable: false,
        deliveryOutcome: result.outcome === "rejected" || result.outcome === "not_sent" ? result.outcome : "unknown",
      },
    });
    const configurationFailure = result.outcome === "not_sent"
      || result.httpStatus === 401 || result.httpStatus === 403
      || ["4", "8", "9", "11", "15", "17", "29", "32"].includes(result.providerStatus ?? "");
    if (configurationFailure) return unavailable(provider);
    return {
      ok: false,
      provider,
      retryable: false,
      supportCode: "OTP_PROVIDER_DELIVERY",
      error: result.outcome === "unknown"
        ? "SMS delivery could not be confirmed. Please wait before requesting a new code."
        : "The verification code could not be delivered. Please try again.",
    };
  }

  if (provider !== "twilio" || !twilioIsConfigured()) return unavailable(provider);
  const result = await sendTwilioMessageWithRetry({
    to: phone,
    body: getBilingualOtpSms(input.code),
    purpose: "verification",
    // A timeout may happen after Twilio accepted the message. Resend only on
    // the user's explicit request, avoiding duplicate SMS charges and codes.
    maxAttempts: 1,
  });
  if (result.ok) return { ok: true, provider, channel: "sms" };
  logEvent("warn", {
    event: "phone_verification_delivery_failed",
    outcome: "failed",
    reason: "Twilio verification message rejected or unavailable",
    metadata: {
      provider: "twilio",
      httpStatus: result.httpStatus ?? null,
      providerErrorNumber: /^\d{1,6}$/.test(result.providerCode ?? "") ? Number(result.providerCode) : null,
      attempts: result.attempts,
      retryable: result.retryable,
    },
  });
  return {
    ok: false,
    provider,
    retryable: result.retryable,
    supportCode: result.providerCode === "21266" ? "OTP_PROVIDER_CONFIGURATION" : "OTP_PROVIDER_DELIVERY",
    error: result.providerCode === "21266" ? "SMS verification is temporarily unavailable. Please contact support." : "The verification code could not be delivered. Please try again.",
  };
}
