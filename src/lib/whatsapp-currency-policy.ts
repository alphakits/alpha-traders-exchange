import type { WhatsAppNotificationEvent } from "@/types/alpha-exchange";

/** Canonical authentication template name; the actual account approval must be verified separately. */
export const WHATSAPP_AUTHENTICATION_TEMPLATE_NAME = "alpha_phone_verification";

/**
 * These Alpha Exchange events facilitate a real/virtual-currency exchange.
 * WhatsApp Business Messaging Policy section 4 prohibits that use even when a
 * business has licenses or an approved template. Neutral copy is not an
 * exemption. This is a source-controlled restriction, never an environment flag.
 * Reviewed 2026-12-01: https://whatsappbusiness.com/policy/
 * Authentication and unrelated business templates are outside this event map;
 * their eligibility is not established by this module.
 */
export const CURRENCY_TRADE_WHATSAPP_TEMPLATES = Object.freeze({
  new_request: "alpha_new_request",
  request_accepted: "alpha_request_accepted",
  request_declined: "alpha_request_declined",
  trade_update: "alpha_trade_update",
  trade_room_message: "alpha_trade_room_message",
  trade_room_reminder: "alpha_trade_room_reminder",
  trade_completed: "alpha_request_completed",
  trade_cancelled: "alpha_request_cancelled",
} satisfies Record<WhatsAppNotificationEvent, string>);

const blockedTemplateNames = new Set<string>(Object.values(CURRENCY_TRADE_WHATSAPP_TEMPLATES));

export function isCurrencyTradeWhatsAppEvent(event: unknown): event is WhatsAppNotificationEvent {
  return typeof event === "string"
    && Object.prototype.hasOwnProperty.call(CURRENCY_TRADE_WHATSAPP_TEMPLATES, event);
}

export function isCurrencyTradeWhatsAppTemplate(templateName: unknown): boolean {
  return typeof templateName === "string" && blockedTemplateNames.has(templateName);
}

export function currencyTradeWhatsAppFailure() {
  return {
    ok: false,
    retryable: false,
    reason: "currency_trade_policy_block",
    error: "WhatsApp trade notifications are blocked by the currency-exchange messaging policy.",
  } as const;
}
