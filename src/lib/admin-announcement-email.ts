import { getSiteUrl } from "@/lib/site-url";
import { emailDisplayHtml, emailDisplayText, escapeHtml } from "@/lib/email-display-text";
import { previewEmailRecipientFailure, previewEmailSubject } from "./email-preview-safety";
import type { AdminAnnouncementAttachment } from "@/lib/admin-announcement-attachment";
import {
  BRAND_EMAIL_LOGO_URL,
  BRAND_NAME,
  BRAND_NAME_HTML,
  buildBrandedEmailHeaders,
  getBrandedEmailFrom,
} from "@/lib/brand";

export type AdminAnnouncementEmailContent = {
  subject: string;
  title: string;
  content: string;
  ctaText: string;
  ctaUrl: string;
};

export type AdminAnnouncementLocalizedDraft = {
  ar: Omit<AdminAnnouncementEmailContent, "ctaUrl">;
  en: Omit<AdminAnnouncementEmailContent, "ctaUrl">;
  ctaUrl: string;
};

const INLINE_LOCALE_SEPARATOR = " | ";
const CONTENT_LOCALE_SEPARATOR = "\n\n[[ALPHA-ANNOUNCEMENT-EN]]\n\n";

export function composeAdminAnnouncementEmailContent(
  input: AdminAnnouncementLocalizedDraft,
): AdminAnnouncementEmailContent {
  return {
    subject: `${input.ar.subject.trim()}${INLINE_LOCALE_SEPARATOR}${input.en.subject.trim()}`,
    title: `${input.ar.title.trim()}${INLINE_LOCALE_SEPARATOR}${input.en.title.trim()}`,
    content: `${input.ar.content.trim()}${CONTENT_LOCALE_SEPARATOR}${input.en.content.trim()}`,
    ctaText: `${input.ar.ctaText.trim()}${INLINE_LOCALE_SEPARATOR}${input.en.ctaText.trim()}`,
    ctaUrl: input.ctaUrl.trim(),
  };
}

function splitLocalizedInline(value: string, fieldName: string) {
  const separatorIndex = value.indexOf(INLINE_LOCALE_SEPARATOR);
  if (separatorIndex === -1) {
    throw new Error(`${fieldName} must include Arabic and English versions. | يجب أن يتضمن ${fieldName} نسختين بالعربية والإنجليزية.`);
  }
  return {
    ar: value.slice(0, separatorIndex).trim(),
    en: value.slice(separatorIndex + INLINE_LOCALE_SEPARATOR.length).trim(),
  };
}

function splitLocalizedContent(value: string) {
  const separatorIndex = value.indexOf(CONTENT_LOCALE_SEPARATOR);
  if (separatorIndex === -1) {
    throw new Error("Content must include Arabic and English versions. | يجب أن يتضمن المحتوى نسختين بالعربية والإنجليزية.");
  }
  return {
    ar: value.slice(0, separatorIndex).trim(),
    en: value.slice(separatorIndex + CONTENT_LOCALE_SEPARATOR.length).trim(),
  };
}

function hasArabic(value: string) {
  return /[\u0600-\u06ff]/.test(value);
}

function hasLatin(value: string) {
  return /[A-Za-z]/.test(value);
}

function assertExpectedScript(value: string, locale: "ar" | "en", fieldName: string) {
  if (locale === "ar" && !hasArabic(value)) {
    throw new Error(`${fieldName} Arabic version must contain Arabic text. | يجب أن تتضمن النسخة العربية من ${fieldName} نصًا عربيًا.`);
  }
  if (locale === "en" && !hasLatin(value)) {
    throw new Error(`${fieldName} English version must contain English text. | يجب أن تتضمن النسخة الإنجليزية من ${fieldName} نصًا إنجليزيًا.`);
  }
}

export function isValidAnnouncementCtaUrl(value: string) {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

export function validateAdminAnnouncementContent(input: AdminAnnouncementEmailContent) {
  const subject = splitLocalizedInline(input.subject.trim(), "Subject");
  const title = splitLocalizedInline(input.title.trim(), "Title");
  const content = splitLocalizedContent(input.content.trim());
  const ctaText = splitLocalizedInline(input.ctaText.trim(), "CTA button text");
  const normalized = composeAdminAnnouncementEmailContent({
    ar: { subject: subject.ar, title: title.ar, content: content.ar, ctaText: ctaText.ar },
    en: { subject: subject.en, title: title.en, content: content.en, ctaText: ctaText.en },
    ctaUrl: input.ctaUrl.trim(),
  });
  for (const locale of ["ar", "en"] as const) {
    assertExpectedScript(subject[locale], locale, "Subject");
    assertExpectedScript(title[locale], locale, "Title");
    assertExpectedScript(content[locale], locale, "Content");
    assertExpectedScript(ctaText[locale], locale, "CTA button text");
  }
  if ([subject.ar, subject.en].some((value) => value.length < 5 || value.length > 180)) {
    throw new Error("Each subject must be between 5 and 180 characters. | يجب أن يتراوح كل عنوان موضوع بين 5 و180 حرفًا.");
  }
  if ([title.ar, title.en].some((value) => value.length < 3 || value.length > 160)) {
    throw new Error("Each title must be between 3 and 160 characters. | يجب أن يتراوح كل عنوان بين 3 و160 حرفًا.");
  }
  if ([content.ar, content.en].some((value) => value.length < 10 || value.length > 8_000)) {
    throw new Error("Each content version must be between 10 and 8,000 characters. | يجب أن يتراوح محتوى كل نسخة بين 10 و8,000 حرف.");
  }
  if ([ctaText.ar, ctaText.en].some((value) => value.length < 2 || value.length > 80)) {
    throw new Error("Each CTA button text must be between 2 and 80 characters. | يجب أن يتراوح نص كل زر بين حرفين و80 حرفًا.");
  }
  if (normalized.ctaUrl.length > 2_048 || !isValidAnnouncementCtaUrl(normalized.ctaUrl)) {
    throw new Error("CTA button URL must be a valid HTTPS URL.");
  }
  return normalized;
}

export function isRetryableAnnouncementDeliveryFailure(input: {
  reason: string;
  providerStatus?: number;
}) {
  return input.reason === "resend_not_configured"
    || input.reason === "email_preview_not_configured"
    || input.reason === "resend_network_failed"
    || input.reason === "resend_timeout"
    || input.providerStatus === 429
    || (typeof input.providerStatus === "number" && input.providerStatus >= 500);
}

export function parseRetryAfterMs(value: string | null, now = Date.now()) {
  if (!value?.trim()) return 0;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds * 1_000);
  const retryAt = Date.parse(value);
  return Number.isFinite(retryAt) ? Math.max(0, retryAt - now) : 0;
}

function delay(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

const RESEND_MAX_ATTEMPTS = 2;
const RESEND_RETRY_BASE_MS = 750;
const RESEND_REQUEST_TIMEOUT_MS = 5_000;
const RESEND_MAX_INLINE_RETRY_DELAY_MS = 2_000;

function formatAnnouncementLine(value: string, html: boolean) {
  const links: string[] = [];
  const withLinkTokens = value.replace(/\[([^\]\n]{1,120})\]\((https:\/\/[^)\s]+)\)|https?:\/\/[^\s<>]+/g, (matched, label?: string, url?: string) => {
    let rendered = html ? escapeHtml(matched) : matched;
    if (label && url) {
      if (!isValidAnnouncementCtaUrl(url)) return label;
      rendered = html
        ? `<a href="${escapeHtml(url)}" style="color:#d6b84c;text-decoration:underline;">${emailDisplayHtml(label)}</a>`
        : `${emailDisplayText(label)} (${url})`;
    }
    return `ANNOUNCEMENTLINK${links.push(rendered) - 1}TOKEN`;
  });

  return (html ? emailDisplayHtml(withLinkTokens) : emailDisplayText(withLinkTokens))
    .replace(/\*\*([^*\n]+)\*\*/g, html ? "<strong style=\"color:#ffffff;\">$1</strong>" : "$1")
    .replace(/_([^_\n]+)_/g, html ? "<em>$1</em>" : "$1")
    .replace(/ANNOUNCEMENTLINK(\d+)TOKEN/g, (_match, index: string) => links[Number(index)] ?? "");
}

export function renderAnnouncementRichText(content: string, locale: "ar" | "en" = "en") {
  const renderInlineFormatting = (line: string) => formatAnnouncementLine(line, true);
  const lines = content.replace(/\r\n?/g, "\n").split("\n");
  const blocks: string[] = [];
  let paragraph: string[] = [];
  let bullets: string[] = [];

  const flushParagraph = () => {
    if (paragraph.length === 0) return;
    blocks.push(`<p dir="auto" style="margin:0 0 18px;color:#d1d5db;font-size:16px;line-height:1.75;">${paragraph.map(renderInlineFormatting).join("<br>")}</p>`);
    paragraph = [];
  };
  const flushBullets = () => {
    if (bullets.length === 0) return;
    const padding = locale === "ar" ? "padding-right:22px;padding-left:0;" : "padding-left:22px;";
    blocks.push(`<ul dir="${locale === "ar" ? "rtl" : "ltr"}" style="margin:0 0 20px;${padding}color:#d1d5db;font-size:16px;line-height:1.75;">${bullets.map((item) => `<li dir="auto" style="margin:0 0 6px;">${renderInlineFormatting(item)}</li>`).join("")}</ul>`);
    bullets = [];
  };

  for (const line of lines) {
    const bullet = line.match(/^\s*(?:[-*]|•)\s+(.+)$/);
    if (bullet) {
      flushParagraph();
      bullets.push(bullet[1]);
      continue;
    }
    flushBullets();
    if (!line.trim()) {
      flushParagraph();
      continue;
    }
    paragraph.push(line.trim());
  }
  flushParagraph();
  flushBullets();
  return blocks.join("");
}

function toPlainText(content: string) {
  return formatAnnouncementLine(content, false);
}

function localizedAnnouncementCtaUrl(value: string, locale: "ar" | "en") {
  const requested = new URL(value);
  const site = new URL(getSiteUrl());
  const requestedHost = requested.hostname.replace(/^www\./i, "").toLowerCase();
  const siteHost = site.hostname.replace(/^www\./i, "").toLowerCase();
  if (requestedHost !== siteHost) return requested.toString();
  const neutralPath = requested.pathname.replace(/^\/(?:ar|en)(?=\/|$)/, "") || "/";
  const localized = new URL(`/${locale}${neutralPath === "/" ? "" : neutralPath}`, site);
  localized.search = requested.search;
  localized.hash = requested.hash;
  return localized.toString();
}

export function buildAdminAnnouncementEmail(input: AdminAnnouncementEmailContent) {
  const normalized = validateAdminAnnouncementContent(input);
  const siteUrl = getSiteUrl();
  const logoUrl = escapeHtml(BRAND_EMAIL_LOGO_URL);
  const subject = splitLocalizedInline(normalized.subject, "Subject");
  const title = splitLocalizedInline(normalized.title, "Title");
  const content = splitLocalizedContent(normalized.content);
  const ctaText = splitLocalizedInline(normalized.ctaText, "CTA button text");
  const safeTitle = { ar: emailDisplayHtml(title.ar), en: emailDisplayHtml(title.en) };
  const safeCtaText = { ar: emailDisplayHtml(ctaText.ar, "onGold"), en: emailDisplayHtml(ctaText.en, "onGold") };
  const ctaUrl = {
    ar: escapeHtml(localizedAnnouncementCtaUrl(normalized.ctaUrl, "ar")),
    en: escapeHtml(localizedAnnouncementCtaUrl(normalized.ctaUrl, "en")),
  };
  const body = {
    ar: renderAnnouncementRichText(content.ar, "ar"),
    en: renderAnnouncementRichText(content.en, "en"),
  };

  return {
    subject: `${emailDisplayText(subject.ar)} | ${emailDisplayText(subject.en)}`,
    text: [
      emailDisplayText(title.ar),
      "",
      toPlainText(content.ar),
      "",
      `${emailDisplayText(ctaText.ar)}: ${localizedAnnouncementCtaUrl(normalized.ctaUrl, "ar")}`,
      "",
      `${BRAND_NAME}: ${siteUrl}/ar`,
      "الدعم: support@alphatraders.co.il",
      "",
      "--- English ---",
      "",
      emailDisplayText(title.en),
      "",
      toPlainText(content.en),
      "",
      `${emailDisplayText(ctaText.en)}: ${localizedAnnouncementCtaUrl(normalized.ctaUrl, "en")}`,
      "",
      `${BRAND_NAME}: ${siteUrl}/en`,
      "Support: support@alphatraders.co.il",
    ].join("\n"),
    html: `<!doctype html>
<html lang="ar" dir="rtl">
  <body style="margin:0;background:#050505;color:#f9fafb;font-family:Arial,Helvetica,sans-serif;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#050505;padding:24px 12px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:620px;background:#101010;border:1px solid #332b12;border-radius:20px;overflow:hidden;">
            <tr>
              <td align="center" style="padding:28px 24px;background:#171308;border-bottom:1px solid #453914;">
                <img src="${logoUrl}" width="128" height="128" alt="${BRAND_NAME_HTML}" style="display:block;width:128px;height:128px;max-width:128px;margin:0 auto;border:1px solid #5f4916;border-radius:26px;background:#050505;object-fit:cover;" />
                <div style="margin-top:12px;font-size:12px;letter-spacing:2.4px;color:#d6b84c;text-transform:uppercase;">${BRAND_NAME_HTML}</div>
                <h1 lang="ar" dir="rtl" style="margin:12px auto 0;max-width:520px;color:#ffffff;font-size:28px;line-height:1.4;">${safeTitle.ar}</h1>
                <p lang="en" dir="ltr" style="margin:8px auto 0;max-width:520px;color:#d1d5db;font-size:15px;line-height:1.5;">${safeTitle.en}</p>
              </td>
            </tr>
            <tr>
              <td style="padding:30px 26px;">
                <div lang="ar" dir="rtl" style="text-align:right;">
                  ${body.ar}
                  <table role="presentation" cellspacing="0" cellpadding="0" style="margin:26px 0 8px auto;">
                    <tr>
                      <td style="border-radius:10px;background:#c9a227;">
                        <a href="${ctaUrl.ar}" style="display:inline-block;padding:14px 22px;color:#090909;text-decoration:none;font-size:16px;font-weight:800;">${safeCtaText.ar}</a>
                      </td>
                    </tr>
                  </table>
                </div>
                <div role="separator" style="height:1px;background:#2b2b2b;margin:30px 0;"></div>
                <div lang="en" dir="ltr" style="text-align:left;">
                  ${body.en}
                <table role="presentation" cellspacing="0" cellpadding="0" style="margin:26px 0 8px;">
                  <tr>
                    <td style="border-radius:10px;background:#c9a227;">
                      <a href="${ctaUrl.en}" style="display:inline-block;padding:14px 22px;color:#090909;text-decoration:none;font-size:16px;font-weight:800;">${safeCtaText.en}</a>
                    </td>
                  </tr>
                </table>
                </div>
              </td>
            </tr>
            <tr>
              <td style="padding:22px 26px;border-top:1px solid #2b2b2b;background:#0a0a0a;color:#8f8f8f;font-size:12px;line-height:1.8;text-align:center;">
                <span lang="ar" dir="rtl">الموقع: <a href="${escapeHtml(`${siteUrl}/ar`)}" style="color:#d6b84c;text-decoration:none;">${BRAND_NAME_HTML}</a> &nbsp;•&nbsp; الدعم: <a href="mailto:support@alphatraders.co.il" style="color:#d6b84c;text-decoration:none;">support@alphatraders.co.il</a></span>
                <br />
                <span lang="en" dir="ltr">Website: <a href="${escapeHtml(`${siteUrl}/en`)}" style="color:#d6b84c;text-decoration:none;">${BRAND_NAME_HTML}</a> &nbsp;•&nbsp; Support: <a href="mailto:support@alphatraders.co.il" style="color:#d6b84c;text-decoration:none;">support@alphatraders.co.il</a></span>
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

export async function sendAdminAnnouncementBatch(input: AdminAnnouncementEmailContent & {
  recipients: Array<{ userId: string; email: string }>;
  idempotencyKey: string;
  attachment?: AdminAnnouncementAttachment;
}) {
  const apiKey = process.env.RESEND_API_KEY?.trim() ?? "";
  const from = getBrandedEmailFrom(process.env.EMAIL_FROM ?? "");
  if (!apiKey || !from) {
    return { ok: false as const, reason: "resend_not_configured" as const };
  }
  if (input.recipients.length === 0 || input.recipients.length > 100) {
    throw new Error("Announcement batches must contain between 1 and 100 recipients.");
  }
  if (input.attachment && input.recipients.length !== 1) {
    throw new Error("Announcements with a PDF must be delivered to one recipient at a time.");
  }

  const email = buildAdminAnnouncementEmail(input);
  // Resend's batch endpoint does not support attachments. Attached campaigns
  // persist one recipient per batch and use the same retry/idempotency contract.
  const endpoint = input.attachment ? "https://api.resend.com/emails" : "https://api.resend.com/emails/batch";
  const invalidResponseReason = input.attachment ? "resend_invalid_response" as const : "resend_invalid_batch_response" as const;
  let lastRetryAfterMs = 0;
  for (let attempt = 1; attempt <= RESEND_MAX_ATTEMPTS; attempt += 1) {
    const previewFailure = previewEmailRecipientFailure(input.recipients.map(recipient => recipient.email));
    if (previewFailure) return previewFailure;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), RESEND_REQUEST_TIMEOUT_MS);
    try {
      const messages = input.recipients.map((recipient) => ({
        from,
        to: [recipient.email],
        subject: previewEmailSubject(email.subject),
        html: email.html,
        text: email.text,
        headers: buildBrandedEmailHeaders(),
        tags: [
          { name: "campaign", value: input.idempotencyKey.replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 256) },
        ],
        ...(input.attachment ? {
          attachments: [{
            filename: input.attachment.filename,
            content: input.attachment.contentBase64,
            content_type: input.attachment.contentType,
          }],
        } : {}),
      }));
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          "Idempotency-Key": input.idempotencyKey,
        },
        body: JSON.stringify(input.attachment ? messages[0] : messages),
        signal: controller.signal,
      });
      clearTimeout(timeout);

      if (response.ok) {
        let responseBody: { data?: Array<{ id?: unknown }> };
        try {
          const payload = await response.json() as { id?: unknown; data?: Array<{ id?: unknown }> } | null;
          responseBody = input.attachment ? { data: [{ id: payload?.id }] } : (payload ?? {});
        } catch {
          return {
            ok: false as const,
            reason: invalidResponseReason,
            attempts: attempt,
            retryCount: attempt - 1,
            retryAfterMs: lastRetryAfterMs,
            lastAttemptAt: new Date().toISOString(),
          };
        }
        if (
          !Array.isArray(responseBody.data)
          || responseBody.data.length !== input.recipients.length
          || responseBody.data.some((delivery) => typeof delivery.id !== "string" || !delivery.id)
        ) {
          return {
            ok: false as const,
            reason: invalidResponseReason,
            attempts: attempt,
            retryCount: attempt - 1,
            retryAfterMs: lastRetryAfterMs,
            lastAttemptAt: new Date().toISOString(),
          };
        }
        return {
          ok: true as const,
          deliveries: input.recipients.map((recipient, index) => ({
            userId: recipient.userId,
            providerEmailId: typeof responseBody.data?.[index]?.id === "string"
              ? responseBody.data[index].id
              : undefined,
          })),
          attempts: attempt,
          retryCount: attempt - 1,
          ...(lastRetryAfterMs > 0 ? { retryAfterMs: lastRetryAfterMs } : {}),
          lastAttemptAt: new Date().toISOString(),
        };
      }

      const retryAfterMs = parseRetryAfterMs(response.headers.get("Retry-After"));
      const retryable = response.status === 429 || response.status >= 500;
      if (!retryable || attempt === RESEND_MAX_ATTEMPTS) {
        return {
          ok: false as const,
          reason: "resend_request_failed" as const,
          providerStatus: response.status,
          attempts: attempt,
          retryCount: attempt - 1,
          retryAfterMs,
          lastAttemptAt: new Date().toISOString(),
        };
      }

      lastRetryAfterMs = retryAfterMs;
      const exponentialBackoffMs = RESEND_RETRY_BASE_MS * (2 ** (attempt - 1));
      if (Math.max(exponentialBackoffMs, lastRetryAfterMs) > RESEND_MAX_INLINE_RETRY_DELAY_MS) {
        return {
          ok: false as const,
          reason: "resend_request_failed" as const,
          providerStatus: response.status,
          attempts: attempt,
          retryCount: attempt - 1,
          retryAfterMs,
          lastAttemptAt: new Date().toISOString(),
        };
      }

    } catch (error) {
      clearTimeout(timeout);
      const timedOut = error instanceof Error && error.name === "AbortError";
      if (attempt === RESEND_MAX_ATTEMPTS) {
        return {
          ok: false as const,
          reason: timedOut ? "resend_timeout" as const : "resend_network_failed" as const,
          attempts: attempt,
          retryCount: attempt - 1,
          retryAfterMs: lastRetryAfterMs,
          lastAttemptAt: new Date().toISOString(),
        };
      }
    }

    const exponentialBackoffMs = RESEND_RETRY_BASE_MS * (2 ** (attempt - 1));
    await delay(Math.max(exponentialBackoffMs, lastRetryAfterMs));
  }

  return {
    ok: false as const,
    reason: "resend_network_failed" as const,
    attempts: RESEND_MAX_ATTEMPTS,
    retryCount: RESEND_MAX_ATTEMPTS - 1,
    retryAfterMs: lastRetryAfterMs,
    lastAttemptAt: new Date().toISOString(),
  };
}

export async function sendAdminAnnouncementEmail(input: AdminAnnouncementEmailContent & {
  to: string;
  idempotencyKey: string;
  attachment?: AdminAnnouncementAttachment;
}) {
  const result = await sendAdminAnnouncementBatch({
    ...input,
    recipients: [{ userId: "test-recipient", email: input.to }],
  });
  if (!result.ok) return result;
  return {
    ok: true as const,
    attempts: result.attempts,
    retryCount: result.retryCount,
    retryAfterMs: result.retryAfterMs,
    lastAttemptAt: result.lastAttemptAt,
    providerEmailId: result.deliveries[0]?.providerEmailId,
  };
}
