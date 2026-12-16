import { isLifecycleTradeEmail, lifecycleTradeEmailStages } from "./trade-email-eligibility";
import { brandedTradeReceiptEmail, tradeReceiptDocument } from "@/lib/trade-receipt-render";
import { emailDisplayHtml, emailDisplayText, escapeHtml } from "@/lib/email-display-text";
import type { TradeCompletionReceipt } from "@alpha-traders/contracts";
import { randomUUID } from "node:crypto";
import { previewEmailSubject, previewPreparedEmailFailure } from "./email-preview-safety";
import { enqueueMarketplaceEmail, runMarketplaceEmailSweep, type PreparedMarketplaceEmail, type EmailProviderResult } from "@/lib/marketplace-email-outbox";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { redactPrivateContactDetails } from "@/lib/privacy-redaction";
import { getSiteUrl } from "@/lib/site-url";
import { tradeRoomRequestIdFromPage } from "@/lib/trade-room-entry-path";
import {
  BRAND_EMAIL_LOGO_SRC,
  BRAND_NAME,
  BRAND_NAME_HTML,
  buildBrandedEmailHeaders,
  buildBrandedEmailLogoAttachment,
  getBrandedEmailFrom,
} from "@/lib/brand";

export type MarketplaceEmailEvent =
  | "usdt_demand_published"
  | "usdt_demand_response"
  | "economic_news_released"
  | "new_buy_request"
  | "trade_accepted"
  | "trade_rejected"
  | "buyer_payment_sent"
  | "seller_funds_received"
  | "seller_usdt_release_started"
  | "seller_usdt_released"
  | "trade_completed"
  | "trade_cancelled"
  | "trade_terms_updated"
  | "trade_room_message"
  | "trade_room_poke"
  | "trade_action_reminder"
  | "listing_approved"
  | "listing_rejected"
  | "listing_submitted"
  | "listing_published"
  | "listing_expired"
  | "listing_renewed"
  | "new_listing_published"
  | "owner_listing_review_required"
  | "owner_seller_application_review_required"
  | "seller_application_approved"
  | "seller_prestige_promoted"
  | "commission_paid"
  | "marketplace_enforcement_fee_issued"
  | "marketplace_enforcement_fee_paid"
  | "marketplace_enforcement_seller_revoked";

export type MarketplaceEmailLocale = "ar" | "en";

export type MarketplaceEmailLocalizedText = Record<MarketplaceEmailLocale, string>;

export type MarketplaceEmailPayload = {
  event: MarketplaceEmailEvent;
  recipientName: string;
  title: MarketplaceEmailLocalizedText;
  message: MarketplaceEmailLocalizedText;
  actionLabel: MarketplaceEmailLocalizedText;
  /**
   * A language-neutral, internal path. The renderer prefixes it with the
   * recipient's interface locale so an Arabic email never points to English.
   */
  actionPath: string;
  /** Optional for renderer previews; required by sendMarketplaceEmail. */
  recipientLocale?: MarketplaceEmailLocale;
  referenceLabel?: string;
  completionReceipt?: TradeCompletionReceipt;
  tradeProposal?: { id: string; status: "pending" | "accepted" | "declined" | "withdrawn"; partialDelivery?: true };
  acceptedWithPreparedWithdrawal?: true;
};

export type MarketplaceEmailAttempt = {
  event: MarketplaceEmailEvent;
  to: string;
  referenceLabel?: string;
  createdAt: string;
};

const marketplaceEmailAttempts: MarketplaceEmailAttempt[] = [];
// Parallel unit-test workers must not read or clear each other's diagnostics.
// The normal dev/E2E server retains its shared file for cross-process probes.
const EMAIL_ATTEMPTS_WORKER_SUFFIX = process.env.VITEST_WORKER_ID
  ? "-" + process.env.VITEST_WORKER_ID + "-" + process.pid : "";
const MARKETPLACE_EMAIL_ATTEMPTS_FILE = join(process.cwd(), "tmp", "marketplace-email-attempts" + EMAIL_ATTEMPTS_WORKER_SUFFIX + ".jsonl");

function isNonProductionRuntime() {
  return process.env.NODE_ENV !== "production";
}

function appendMarketplaceEmailAttemptToDisk(attempt: MarketplaceEmailAttempt) {
  if (!isNonProductionRuntime()) return;
  try {
    mkdirSync(dirname(MARKETPLACE_EMAIL_ATTEMPTS_FILE), { recursive: true });
    appendFileSync(MARKETPLACE_EMAIL_ATTEMPTS_FILE, `${JSON.stringify(attempt)}\n`, "utf8");
  } catch {
    // Test harness persistence must never break notification delivery flow.
  }
}

function readMarketplaceEmailAttemptsFromDisk() {
  if (!isNonProductionRuntime()) {
    return [...marketplaceEmailAttempts];
  }
  try {
    const content = readFileSync(MARKETPLACE_EMAIL_ATTEMPTS_FILE, "utf8");
    if (!content.trim()) return [] as MarketplaceEmailAttempt[];
    const attempts: MarketplaceEmailAttempt[] = [];
    for (const line of content.split(/\r?\n/)) {
      const nextLine = line.trim();
      if (!nextLine) continue;
      const parsed = JSON.parse(nextLine) as MarketplaceEmailAttempt;
      if (!parsed || typeof parsed !== "object") continue;
      if (typeof parsed.event !== "string" || typeof parsed.to !== "string" || typeof parsed.createdAt !== "string") continue;
      if (parsed.referenceLabel != null && typeof parsed.referenceLabel !== "string") continue;
      attempts.push(parsed);
    }
    return attempts;
  } catch {
    return [] as MarketplaceEmailAttempt[];
  }
}

function clearMarketplaceEmailAttemptsFromDisk() {
  if (!isNonProductionRuntime()) return;
  try {
    mkdirSync(dirname(MARKETPLACE_EMAIL_ATTEMPTS_FILE), { recursive: true });
    writeFileSync(MARKETPLACE_EMAIL_ATTEMPTS_FILE, "", "utf8");
  } catch {
    // Best effort clear for test-only observability.
  }
}

export function recordMarketplaceEmailAttempt(input: {
  event: MarketplaceEmailEvent;
  to: string;
  referenceLabel?: string;
}) {
  const attempt: MarketplaceEmailAttempt = {
    event: input.event,
    to: input.to,
    referenceLabel: input.referenceLabel,
    createdAt: new Date().toISOString(),
  };
  marketplaceEmailAttempts.push(attempt);
  appendMarketplaceEmailAttemptToDisk(attempt);
}

export function listMarketplaceEmailAttempts() {
  return readMarketplaceEmailAttemptsFromDisk();
}

export function clearMarketplaceEmailAttempts() {
  marketplaceEmailAttempts.length = 0;
  clearMarketplaceEmailAttemptsFromDisk();
}

function localizedActionUrl(locale: MarketplaceEmailLocale, actionPath: string) {
  const normalizedPath = actionPath.startsWith("/") ? actionPath : `/${actionPath}`;
  return new URL(`/${locale}${normalizedPath}`, getSiteUrl()).toString();
}

export function buildMarketplaceEmail(input: MarketplaceEmailPayload) {
  if (input.event === "trade_completed" && input.completionReceipt && input.recipientLocale) {
    const receipt = input.completionReceipt;
    // Use the stored receipt's internal trade ID, never a contact-redacted URL or share token.
    const tradeId = receipt.receiptNumber.slice("ATR-".length);
    return brandedTradeReceiptEmail(receipt, input.recipientLocale, localizedActionUrl(input.recipientLocale, `/trade-room/${encodeURIComponent(tradeId)}#trade-receipt`));
  }
  const safeRecipientName = redactPrivateContactDetails(input.recipientName.trim());
  const recipientName = {
    ar: escapeHtml(safeRecipientName || "المتداول"),
    en: escapeHtml(safeRecipientName || "Trader"),
  };
  const safeTitle = {
    ar: redactPrivateContactDetails(input.title.ar),
    en: redactPrivateContactDetails(input.title.en),
  };
  const title = { ar: emailDisplayHtml(safeTitle.ar), en: emailDisplayHtml(safeTitle.en) };
  const safeMessage = {
    ar: redactPrivateContactDetails(input.message.ar),
    en: redactPrivateContactDetails(input.message.en),
  };
  const message = { ar: emailDisplayHtml(safeMessage.ar), en: emailDisplayHtml(safeMessage.en) };
  const actionLabel = {
    ar: emailDisplayHtml(input.actionLabel.ar, "onGold"),
    en: emailDisplayHtml(input.actionLabel.en, "onGold"),
  };
  // Random purchase IDs can contain digits that resemble a phone number.
  // Keep the exception limited to generated room links with known fragments.
  const generatedRoom = /^\/trade-room\/purchase-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}(?:#chat|#trade-receipt)?$/.test(input.actionPath);
  const localize = (locale: MarketplaceEmailLocale) => generatedRoom
    ? localizedActionUrl(locale, input.actionPath)
    : redactPrivateContactDetails(localizedActionUrl(locale, redactPrivateContactDetails(input.actionPath)));
  const safeActionUrl = { ar: localize("ar"), en: localize("en") };
  const actionUrl = {
    ar: escapeHtml(safeActionUrl.ar),
    en: escapeHtml(safeActionUrl.en),
  };
  const safeReferenceLabel = input.referenceLabel ? redactPrivateContactDetails(input.referenceLabel) : "";
  const referenceLabel = safeReferenceLabel ? escapeHtml(safeReferenceLabel) : "";
  const includedLocales: MarketplaceEmailLocale[] = input.recipientLocale
    ? [input.recipientLocale]
    : ["ar", "en"];
  const subject = `${includedLocales.map((locale) => emailDisplayText(safeTitle[locale])).join(" | ")} | ${BRAND_NAME}`;

  const textSections: Record<MarketplaceEmailLocale, string[]> = {
    ar: [
      `مرحبًا ${safeRecipientName || "المتداول"}،`,
      "",
      emailDisplayText(safeTitle.ar),
      emailDisplayText(safeMessage.ar),
      safeReferenceLabel ? `المرجع: ${safeReferenceLabel}` : "",
      "",
      `${emailDisplayText(input.actionLabel.ar)}: ${safeActionUrl.ar}`,
      "",
      "هذه رسالة مرتبطة بحسابك وتكمّل الإشعار الموجود في حسابك على Alpha Exchange.",
    ],
    en: [
      `Hello ${safeRecipientName || "Trader"},`,
      "",
      emailDisplayText(safeTitle.en),
      emailDisplayText(safeMessage.en),
      safeReferenceLabel ? `Reference: ${safeReferenceLabel}` : "",
      "",
      `${emailDisplayText(input.actionLabel.en)}: ${safeActionUrl.en}`,
      "",
      "This transactional email complements the notification in your Alpha Exchange account.",
    ],
  };

  const htmlSections: Record<MarketplaceEmailLocale, string> = {
    ar: `<div lang="ar" dir="rtl" style="text-align:right;">
                  <p style="margin:0 0 16px;color:#e5e7eb;line-height:1.8;">مرحبًا <span dir="auto">${recipientName.ar}</span>،</p>
                  <p style="margin:0 0 8px;color:#ffffff;font-size:18px;font-weight:700;line-height:1.6;">${title.ar}</p>
                  <p style="margin:0 0 18px;color:#d1d5db;line-height:1.8;">${message.ar}</p>
                  ${referenceLabel ? `<p style="margin:0 0 18px;color:#9ca3af;font-size:13px;">المرجع: <span dir="ltr">${referenceLabel}</span></p>` : ""}
                  <a href="${actionUrl.ar}" style="display:inline-block;box-sizing:border-box;max-width:100%;padding:13px 18px;background:#c9a227;color:#111111;text-decoration:none;border-radius:10px;font-weight:700;">${actionLabel.ar}</a>
                  <p style="margin:22px 0 0;color:#6b7280;font-size:12px;line-height:1.8;">هذه رسالة مرتبطة بحسابك وتكمّل الإشعار الموجود في حسابك على Alpha Exchange.</p>
                </div>`,
    en: `<div lang="en" dir="ltr" style="text-align:left;">
                  <p style="margin:0 0 16px;color:#e5e7eb;line-height:1.6;">Hello ${recipientName.en},</p>
                  <p style="margin:0 0 8px;color:#ffffff;font-size:18px;font-weight:700;line-height:1.5;">${title.en}</p>
                  <p style="margin:0 0 18px;color:#d1d5db;line-height:1.7;">${message.en}</p>
                  ${referenceLabel ? `<p style="margin:0 0 18px;color:#9ca3af;font-size:13px;">Reference: ${referenceLabel}</p>` : ""}
                  <a href="${actionUrl.en}" style="display:inline-block;box-sizing:border-box;max-width:100%;padding:13px 18px;background:#c9a227;color:#111111;text-decoration:none;border-radius:10px;font-weight:700;">${actionLabel.en}</a>
                  <p style="margin:22px 0 0;color:#6b7280;font-size:12px;line-height:1.6;">This transactional email complements the notification in your Alpha Exchange account.</p>
                </div>`,
  };

  const bilingualDivider = `<div role="separator" style="height:1px;background:#2b2b2b;margin:26px 0;"></div>`;
  const renderedHtmlSections = includedLocales.map((locale) => htmlSections[locale]).join(bilingualDivider);
  const primaryLocale = includedLocales[0];
  const secondaryLocale = includedLocales[1];

  return {
    subject,
    text: includedLocales
      .map((locale) => textSections[locale].filter(Boolean).join("\n"))
      .join("\n\n---\n\n"),
    html: `<!doctype html>
<html lang="${primaryLocale}" dir="${primaryLocale === "ar" ? "rtl" : "ltr"}">
  <body style="margin:0;background:#070707;color:#f9fafb;font-family:Arial,sans-serif;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#070707;padding:24px 12px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#111111;border:1px solid #2b2b2b;border-radius:18px;overflow:hidden;">
            <tr>
              <td align="center" style="padding:24px;background:linear-gradient(135deg,#1c1708,#111111);border-bottom:1px solid #3f3513;">
                <img src="${BRAND_EMAIL_LOGO_SRC}" width="120" height="120" alt="${BRAND_NAME_HTML}" style="display:block;width:120px;height:120px;max-width:120px;margin:0 auto;border:1px solid #5f4916;border-radius:24px;background:#050505;object-fit:cover;" />
                <div style="margin-top:12px;font-size:12px;letter-spacing:2px;color:#d6b84c;text-transform:uppercase;">${BRAND_NAME_HTML}</div>
                <h1 lang="${primaryLocale}" dir="${primaryLocale === "ar" ? "rtl" : "ltr"}" style="margin:10px 0 0;font-size:24px;line-height:1.4;color:#ffffff;">${title[primaryLocale]}</h1>
                ${secondaryLocale ? `<p lang="${secondaryLocale}" dir="${secondaryLocale === "ar" ? "rtl" : "ltr"}" style="margin:7px 0 0;color:#d1d5db;font-size:14px;line-height:1.5;">${title[secondaryLocale]}</p>` : ""}
              </td>
            </tr>
            <tr>
              <td style="padding:24px;">
                ${renderedHtmlSections}
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`,
  };
}

// Keep inline retries bounded while respecting the provider's cooldown. A
// longer Retry-After must be reported as a failure, never retried early.
const MAX_INLINE_RETRY_DELAY_MS = 2_000;

function retryAfterMs(value: string | null) {
  const normalized = value?.trim();
  if (!normalized) return 0;
  if (/^\d+(?:\.\d+)?$/.test(normalized)) return Math.ceil(Number(normalized) * 1_000);
  const date = Date.parse(normalized);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : 0;
}

export async function sendMarketplaceEmail(
  input: MarketplaceEmailPayload & {
    to: string;
    recipientId?: string;
    recipientLocale: MarketplaceEmailLocale;
    idempotencyKey?: string;
    maxAttempts?: number;
    retryDelayMs?: number;
    timeoutMs?: number;
  },
) {
  recordMarketplaceEmailAttempt({
    event: input.event,
    to: input.to,
    referenceLabel: input.referenceLabel,
  });
  const apiKey = process.env.RESEND_API_KEY?.trim() ?? "";
  const from = getBrandedEmailFrom(process.env.EMAIL_FROM ?? "");
  if (!apiKey || !from) {
    return { ok: false as const, reason: "resend_not_configured" as const };
  }

  const email = buildMarketplaceEmail(input);
  const activeStatuses = ["pending", "accepted", "payment_sent", "funds_received", "usdt_release_pending", "usdt_sent"];
  const requiredStatuses = isLifecycleTradeEmail(input.event)
    ? lifecycleTradeEmailStages(input.event, input.acceptedWithPreparedWithdrawal)
    : input.event === "trade_terms_updated"
      ? input.tradeProposal?.partialDelivery ? ["funds_received", "usdt_release_pending", "usdt_sent"] : ["pending", "accepted"]
      : ["trade_room_message", "trade_room_poke", "trade_action_reminder"].includes(input.event) ? activeStatuses : undefined;
  const requestId = tradeRoomRequestIdFromPage(input.actionPath);
  if (requiredStatuses && (!requestId ||
      !["", "#chat", "#trade-receipt"].some(suffix => input.actionPath === `/trade-room/${requestId}${suffix}`))) {
    return { ok: false as const, reason: "invalid_trade_destination" as const };
  }
  if (input.completionReceipt && (input.event !== "trade_completed" || !requestId || input.completionReceipt.receiptNumber !== `ATR-${requestId}` || !input.recipientId ||
    input.idempotencyKey !== `trade-lifecycle:${requestId}:trade_completed:${input.recipientId}`)) {
    return { ok: false as const, reason: "invalid_receipt_recipient" as const };
  }
  if (input.event === "trade_terms_updated" && (!requestId || !input.recipientId || !input.tradeProposal?.id
      || input.idempotencyKey !== `trade-terms:${requestId}:${input.tradeProposal.id}:${input.tradeProposal.status}:${input.recipientId}`)) {
    return { ok: false as const, reason: "invalid_trade_proposal_recipient" as const };
  }
  const prepared: PreparedMarketplaceEmail = {
    event: input.event,
    recipientEmail: input.to,
    ...(input.recipientId ? { recipientId: input.recipientId } : {}),
    idempotencyKey: input.idempotencyKey ?? `marketplace:${randomUUID()}`,
    ...(requestId && requiredStatuses ? { requestId, requiredTradeStatuses: requiredStatuses } : {}),
    body: JSON.stringify({
      from, to: [input.to], subject: previewEmailSubject(email.subject), html: email.html, text: email.text,
      headers: buildBrandedEmailHeaders(), attachments: [buildBrandedEmailLogoAttachment(),
        ...(input.completionReceipt ? [{ filename: "Alpha-Traders-trade-receipt.html", content: Buffer.from(tradeReceiptDocument(input.completionReceipt, input.recipientLocale), "utf8").toString("base64") }] : []),
      ],
    }),
  };
  const queued = await enqueueMarketplaceEmail(prepared, (message) => sendPreparedMarketplaceEmail(message, { maxAttempts: 1 }));
  if (queued) return queued;
  const result = await sendPreparedMarketplaceEmail(prepared, input);
  if (result.ok) return { ok: true as const };
  // Keep the established local/test transport contract; recovery metadata is
  // server-internal and is consumed only by the durable worker.
  return { ok: false as const, reason: result.reason,
    ...(result.providerStatus !== undefined ? { providerStatus: result.providerStatus } : {}),
    ...(result.providerMessage !== undefined ? { providerMessage: result.providerMessage } : {}),
  };
}

export async function deliverMarketplaceEmailQueue() {
  return runMarketplaceEmailSweep((email) => sendPreparedMarketplaceEmail(email, { maxAttempts: 1 }));
}

async function sendPreparedMarketplaceEmail(
  prepared: PreparedMarketplaceEmail,
  input: { maxAttempts?: number; retryDelayMs?: number; timeoutMs?: number } = {},
): Promise<EmailProviderResult> {
  const apiKey = process.env.RESEND_API_KEY?.trim() ?? "";
  if (!apiKey) return { ok: false, reason: "resend_not_configured", retryable: true };
  const maxAttempts = Math.max(1, Math.min(3, Math.floor(input.maxAttempts ?? 3)));
  const retryDelayMs = Math.max(0, Math.min(1_000, Math.floor(input.retryDelayMs ?? 100)));
  const timeoutMs = Math.max(250, Math.min(15_000, Math.floor(input.timeoutMs ?? 5_000)));
  let latestFailure: Extract<EmailProviderResult, { ok: false }>
    = { ok: false, reason: "resend_network_failed", providerMessage: "Email request did not run.", retryable: true };

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const previewFailure = previewPreparedEmailFailure(prepared);
    if (previewFailure) return previewFailure;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    let retryable = true;
    let providerRetryDelayMs = 0;
    try {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          "Idempotency-Key": prepared.idempotencyKey,
        },
        body: prepared.body,
        signal: controller.signal,
      });

      if (response.ok) {
        let receipt: unknown;
        try { receipt = await response.json(); } catch { /* Ambiguous acceptance is retried with the same key. */ }
        const id = typeof receipt === "object" && receipt !== null && "id" in receipt ? receipt.id : undefined;
        if (typeof id === "string" && /^[a-zA-Z0-9_-]{1,256}$/.test(id)) {
          return { ok: true, providerReceiptId: id };
        }
        return { ok: false, reason: "resend_invalid_response", providerStatus: response.status, retryable: true };
      }

      const responseBody = await response.text();
      let providerMessage = responseBody;
      let quotaExceeded = false;
      let concurrentIdempotentRequest = false;
      try {
        const parsed = JSON.parse(responseBody) as { message?: unknown; name?: unknown };
        providerMessage = typeof parsed.message === "string" ? parsed.message : responseBody;
        quotaExceeded = parsed.name === "daily_quota_exceeded" || parsed.name === "monthly_quota_exceeded";
        concurrentIdempotentRequest = parsed.name === "concurrent_idempotent_requests";
      } catch {
        // Keep the raw response when Resend does not return JSON.
      }
      latestFailure = {
        ok: false,
        reason: "resend_request_failed",
        providerStatus: response.status,
        providerMessage: providerMessage.slice(0, 500),
      };
      retryable = !quotaExceeded && (response.status === 408 || response.status === 425 || response.status === 429 || response.status >= 500
        || (response.status === 409 && concurrentIdempotentRequest));
      providerRetryDelayMs = retryAfterMs(response.headers?.get("Retry-After") ?? null);
      // Avoid exhausting every attempt within the same rate-limit window when
      // a throttled response omits its Retry-After header.
      if (response.status === 429) providerRetryDelayMs = Math.max(1_000, providerRetryDelayMs);
      latestFailure.retryAfterMs = providerRetryDelayMs;
      latestFailure.retryable = retryable;
      latestFailure.quotaExceeded = quotaExceeded;
    } catch (error) {
      const timedOut = controller.signal.aborted || (error instanceof Error && error.name === "AbortError");
      latestFailure = {
        ok: false,
        reason: timedOut ? "resend_timeout" : "resend_network_failed",
        retryable: true,
        providerMessage: timedOut
          ? "Resend request timed out."
          : error instanceof Error
            ? error.message.slice(0, 500)
            : "Unknown network error",
      };
    } finally {
      clearTimeout(timeout);
    }

    if (!retryable || attempt === maxAttempts) return latestFailure;
    const waitMs = Math.max(providerRetryDelayMs, retryDelayMs * 2 ** (attempt - 1));
    if (waitMs > MAX_INLINE_RETRY_DELAY_MS) return latestFailure;
    if (waitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }

  return latestFailure;
}
