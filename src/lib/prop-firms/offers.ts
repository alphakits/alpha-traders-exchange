import { PARTNER_URL_POLICY, type DirectoryLanguage, type DirectoryText, type PartnerId, type PropFirmPartner } from "./partners";

export type PropFirmOffer = {
  id: string;
  partnerId: PartnerId;
  status: "draft" | "published" | "paused";
  kind: "discount" | "referral";
  title: DirectoryText;
  terms: DirectoryText;
  couponCode: string | null;
  affiliateUrl: string;
  sourceUrl: string;
  verifiedAt: string;
  startsAt: string;
  /** Null means the source gives no fixed deadline; freshness still expires. */
  expiresAt: string | null;
};

// No company has issued an approved Alpha offer in this release.
export const propFirmOffers: readonly PropFirmOffer[] = [];
export const MAX_OFFER_REVIEW_AGE_MS = 72 * 60 * 60 * 1000;
export const PROP_FIRM_OFFERS_PATH = "/prop-firm-offers";

export function parseOfferUtc(value: unknown): number | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)) return null;
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return null;
  // Reject normalized impossible calendar dates (for example February 30).
  const canonical = value.includes(".") ? value : value.replace("Z", ".000Z");
  return new Date(parsed).toISOString() === canonical ? parsed : null;
}

export function isAllowedPartnerUrl(partnerId: PartnerId, candidate: unknown, use: "affiliate" | "source"): candidate is string {
  if (typeof candidate !== "string" || candidate.length > 2000 || /[\s\\\u0000-\u001f\u007f]/.test(candidate)) return false;
  const policy = PARTNER_URL_POLICY[partnerId];
  if (!policy) return false;
  try {
    const url = new URL(candidate);
    if (url.protocol !== "https:" || url.username || url.password || url.port || !policy[use].includes(url.hostname.toLowerCase())) return false;
    // Provider-issued links should not contain an arbitrary nested destination.
    for (const [key, value] of url.searchParams) {
      if (/^(?:url|redirect(?:_uri|_url|url)?|next|return(?:to|_url)?|continue|target|destination)$/i.test(key)
        && /^(?:[a-z][a-z\d+.-]*:|\/\/|\\)/i.test(value)) return false;
    }
    return true;
  } catch { return false; }
}

function isDirectoryText(value: unknown): value is DirectoryText {
  if (!value || typeof value !== "object") return false;
  return (["ar", "en", "he"] as const).every(language => {
    const text = (value as Record<string, unknown>)[language];
    return typeof text === "string" && text.trim().length > 0 && text.length <= 900;
  });
}

/** Fail closed: a published label cannot override approval, URL or time checks. */
export function getActivePropOffer(partner: PropFirmPartner, candidate: unknown, now = Date.now()): PropFirmOffer | null {
  if (!Number.isFinite(now) || partner.affiliateStatus !== "approved" || !candidate || typeof candidate !== "object") return null;
  const offer = candidate as Partial<PropFirmOffer>;
  if (offer.partnerId !== partner.id || offer.status !== "published" || typeof offer.id !== "string" || !/^[a-z0-9][a-z0-9_-]{0,79}$/i.test(offer.id)) return null;
  if (offer.kind !== "discount" && offer.kind !== "referral") return null;
  if (!isDirectoryText(offer.title) || !isDirectoryText(offer.terms)) return null;
  if (offer.couponCode !== null && (typeof offer.couponCode !== "string" || !/^[A-Za-z0-9_-]{2,64}$/.test(offer.couponCode))) return null;
  if (offer.couponCode !== partner.approvedCode || offer.affiliateUrl !== partner.affiliateUrl) return null;
  if (!isAllowedPartnerUrl(partner.id, offer.affiliateUrl, "affiliate") || !isAllowedPartnerUrl(partner.id, offer.sourceUrl, "source")) return null;
  const verified = parseOfferUtc(offer.verifiedAt);
  const starts = parseOfferUtc(offer.startsAt);
  const expires = offer.expiresAt === null ? null : parseOfferUtc(offer.expiresAt);
  if (verified === null || starts === null || verified > now || starts > now || now - verified >= MAX_OFFER_REVIEW_AGE_MS) return null;
  if (offer.expiresAt !== null && (expires === null || expires <= starts || now >= expires)) return null;
  return offer as PropFirmOffer;
}

export function getPartnerActiveOffer(partner: PropFirmPartner, offers: readonly PropFirmOffer[], now = Date.now()): PropFirmOffer | null {
  for (const candidate of offers) {
    const active = getActivePropOffer(partner, candidate, now);
    if (active) return active;
  }
  return null;
}

/** Always share the Alpha destination, never a checkout or an arbitrary URL. */
export function buildPropDirectoryShareUrl(locale: "ar" | "en", language: DirectoryLanguage, partnerId?: PartnerId): string {
  const url = new URL(`https://www.alphatraders.co.il/${locale}${PROP_FIRM_OFFERS_PATH}`);
  if (language !== locale) url.searchParams.set("lang", language);
  url.searchParams.set("utm_source", "whatsapp");
  url.searchParams.set("utm_medium", "community");
  if (partnerId && Object.hasOwn(PARTNER_URL_POLICY, partnerId)) url.hash = partnerId;
  return url.toString();
}
