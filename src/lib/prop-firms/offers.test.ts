// @vitest-environment node
import { describe, expect, it } from "vitest";
import { buildPropDirectoryShareUrl, getActivePropOffer, getPartnerActiveOffer, isAllowedPartnerUrl, MAX_OFFER_REVIEW_AGE_MS, parseOfferUtc, propFirmOffers, type PropFirmOffer } from "./offers";
import { directoryText as t, propFirmPartners, type PropFirmPartner } from "./partners";

const now = Date.parse("2026-11-30T11:00:00Z");
const partner: PropFirmPartner = { ...propFirmPartners.find(value => value.id === "topstep")!, affiliateStatus: "approved", approvedCode: "ALPHATEST", affiliateUrl: "https://www.topstep.com/?affiliate=alpha-test" };
const offer: PropFirmOffer = {
  id: "test-approved-offer", partnerId: "topstep", status: "published", kind: "discount",
  title: t("Test offer", "عرض تجريبي", "הצעת בדיקה"), terms: t("First eligible purchase only", "أول شراء مؤهل فقط", "רכישה זכאית ראשונה בלבד"),
  couponCode: "ALPHATEST", affiliateUrl: partner.affiliateUrl!, sourceUrl: "https://www.topstep.com/affiliate-terms-and-conditions",
  verifiedAt: "2026-11-30T10:00:00Z", startsAt: "2026-11-30T09:00:00Z", expiresAt: "2026-11-30T12:00:00Z",
};

describe("approved prop-firm offer boundary", () => {
  it("starts with seven public comparison records and no active codes or offers", () => {
    expect(propFirmPartners).toHaveLength(7);
    expect(propFirmOffers).toEqual([]);
    for (const value of propFirmPartners) {
      expect(value.affiliateStatus).toBe("pending");
      expect(value.approvedCode).toBeNull();
      expect(value.affiliateUrl).toBeNull();
      expect(getPartnerActiveOffer(value, propFirmOffers, now)).toBeNull();
      expect(isAllowedPartnerUrl(value.id, value.officialUrl, "source")).toBe(true);
      for (const source of value.sources) expect(isAllowedPartnerUrl(value.id, source.url, "source")).toBe(true);
    }
    expect(JSON.stringify(propFirmPartners)).not.toMatch(/MARKJOZEN|1873815|restoration_pending|14,?000|alphatraders@/i);
  });

  it("publishes only the exact approved code and link with official evidence", () => {
    expect(getActivePropOffer(partner, offer, now)).toEqual(offer);
    expect(getActivePropOffer(partner, { ...offer, couponCode: "SOMEONEELSE" }, now)).toBeNull();
    expect(getActivePropOffer(partner, { ...offer, affiliateUrl: "https://www.topstep.com/?affiliate=someone-else" }, now)).toBeNull();
    expect(getActivePropOffer(partner, { ...offer, partnerId: "apex" }, now)).toBeNull();
  });

  it.each(["pending", "suspended"] as const)("suppresses %s partnerships even if an offer claims to be published", affiliateStatus => {
    expect(getActivePropOffer({ ...partner, affiliateStatus }, offer, now)).toBeNull();
  });

  it.each(["draft", "paused"] as const)("suppresses %s offers", status => {
    expect(getActivePropOffer(partner, { ...offer, status }, now)).toBeNull();
  });

  it("handles exact start, expiry and evidence-freshness boundaries", () => {
    expect(getActivePropOffer(partner, offer, Date.parse(offer.startsAt))).toBeNull(); // source not checked yet
    expect(getActivePropOffer(partner, { ...offer, verifiedAt: offer.startsAt }, Date.parse(offer.startsAt))).not.toBeNull();
    expect(getActivePropOffer(partner, offer, Date.parse(offer.expiresAt!))).toBeNull();
    expect(getActivePropOffer(partner, { ...offer, startsAt: "2026-11-30T11:00:01Z" }, now)).toBeNull();
    expect(getActivePropOffer(partner, { ...offer, verifiedAt: "2026-11-30T11:00:01Z" }, now)).toBeNull();
    expect(getActivePropOffer(partner, { ...offer, expiresAt: null }, Date.parse(offer.verifiedAt) + MAX_OFFER_REVIEW_AGE_MS)).toBeNull();
    expect(getActivePropOffer(partner, { ...offer, expiresAt: null }, now)).not.toBeNull();
  });

  it.each(["2026-11-30T12:00:00+02:00", "2026-02-30T12:00:00Z", "not-a-date", "2026-11-30", "2026-11-30T12:00:00"])("rejects malformed or non-UTC time %s", date => {
    expect(parseOfferUtc(date)).toBeNull();
    expect(getActivePropOffer(partner, { ...offer, expiresAt: date }, now)).toBeNull();
  });

  it.each([
    "http://www.topstep.com/deal", "https://www.topstep.com.evil.example/deal", "https://evil.example/?ref=topstep",
    "https://www.topstep.com@evil.example/deal", "https://user:secret@www.topstep.com/deal", "https://www.topstep.com:444/deal",
    "javascript:alert(1)", "//www.topstep.com/deal", "https://www.topstep.com/redirect?url=https%3A%2F%2Fevil.example",
    "https://www.topstep.com/redirect?next=%2F%2Fevil.example", "https://www.topstep.com/\nmalformed",
  ])("refuses unsafe or arbitrary affiliate destinations: %s", affiliateUrl => {
    expect(isAllowedPartnerUrl(partner.id, affiliateUrl, "affiliate")).toBe(false);
    expect(getActivePropOffer({ ...partner, affiliateUrl }, { ...offer, affiliateUrl }, now)).toBeNull();
  });

  it("does not accept unofficial proof, malformed copy or missing required fields", () => {
    expect(getActivePropOffer(partner, { ...offer, sourceUrl: "https://deals.example/topstep" }, now)).toBeNull();
    expect(getActivePropOffer(partner, { ...offer, title: { en: "Deal" } }, now)).toBeNull();
    expect(getActivePropOffer(partner, { ...offer, expiresAt: undefined }, now)).toBeNull();
    expect(getActivePropOffer(partner, { ...offer, id: 123 }, now)).toBeNull();
    expect(getActivePropOffer(partner, null, now)).toBeNull();
    expect(getActivePropOffer(partner, offer, NaN)).toBeNull();
  });

  it("keeps referral attribution distinct from a discount, including link-only offers", () => {
    expect(getActivePropOffer(partner, { ...offer, kind: "referral" }, now)?.kind).toBe("referral");
    expect(getActivePropOffer({ ...partner, approvedCode: null }, { ...offer, couponCode: null, kind: "referral" }, now)?.couponCode).toBeNull();
  });

  it("shares only the Alpha platform, preserving supported content language and company anchor", () => {
    const share = new URL(buildPropDirectoryShareUrl("ar", "he", "ftmo"));
    expect(share.origin).toBe("https://www.alphatraders.co.il");
    expect(share.pathname).toBe("/ar/prop-firm-offers");
    expect(share.searchParams.get("lang")).toBe("he");
    expect(share.hash).toBe("#ftmo");
    expect(share.searchParams.get("utm_source")).toBe("whatsapp");
    expect(new URL(buildPropDirectoryShareUrl("en", "en")).searchParams.has("lang")).toBe(false);
  });
});
