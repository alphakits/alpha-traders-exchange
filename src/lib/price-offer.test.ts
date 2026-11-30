import { describe, expect, it } from "vitest";
import {
  MAX_PRICE_OFFER_DISCOUNT_ILS,
  getPriceOfferBounds,
  normalizePriceOfferInput,
  validatePriceOffer,
} from "@/lib/price-offer";

describe("buyer price offers", () => {
  it("keeps the negotiated range within the fixed ILS 0.35 limit", () => {
    expect(MAX_PRICE_OFFER_DISCOUNT_ILS).toBe(0.35);
    expect(getPriceOfferBounds("3.30")).toEqual({
      listingPrice: "3.30",
      minimumPrice: "2.95",
      maximumPrice: "3.65",
      maximumDiscount: "0.35",
    });
    expect(validatePriceOffer("3.30", "2.95")).toEqual({
      ok: true,
      listingPrice: "3.30",
      offeredPrice: "2.95",
      discount: "0.35",
    });
  });

  it("normalizes decimal comma and Arabic numeric keyboards", () => {
    expect(normalizePriceOfferInput("3,23")).toBe("3.23");
    expect(normalizePriceOfferInput("٣٫٢٣")).toBe("3.23");
  });

  it("calculates the exact production offer range from the legacy three-decimal listing price", () => {
    expect(getPriceOfferBounds("3.263")).toEqual({
      listingPrice: "3.26",
      minimumPrice: "2.91",
      maximumPrice: "3.61",
      maximumDiscount: "0.35",
    });
    expect(validatePriceOffer("3.263", "3.23")).toEqual({
      ok: true,
      listingPrice: "3.26",
      offeredPrice: "3.23",
      discount: "0.03",
    });
    expect(getPriceOfferBounds("₪3.263 ILS")).toMatchObject({ listingPrice: "3.26" });
    expect(getPriceOfferBounds("3.266")).toMatchObject({ listingPrice: "3.27", minimumPrice: "2.92" });
  });

  it("accepts any cent price inside the range and rejects both boundaries outside it", () => {
    expect(validatePriceOffer("3.30", "3.29")).toMatchObject({ ok: true, discount: "0.01" });
    expect(validatePriceOffer("3.30", "3.30")).toMatchObject({ ok: true, discount: "0.00" });
    expect(validatePriceOffer("3.30", "3.65")).toMatchObject({ ok: true, offeredPrice: "3.65", discount: "-0.35" });
    expect(validatePriceOffer("3.30", "3.66")).toMatchObject({ ok: false, code: "PRICE_OFFER_ABOVE_MAXIMUM", maximumPrice: "3.65" });
    expect(validatePriceOffer("3.30", "2.94")).toMatchObject({
      ok: false,
      code: "PRICE_OFFER_BELOW_MINIMUM",
      minimumPrice: "2.95",
    });
  });

  it("rejects malformed, zero, negative, and over-precise values", () => {
    for (const value of ["", "0", "-1", "3.001", "hello", "1.2.3"]) {
      expect(validatePriceOffer("3.30", value), value).toMatchObject({ ok: false, code: "PRICE_OFFER_INVALID_FORMAT" });
    }
  });

  it("normalizes phone and desktop input without allowing hidden precision", () => {
    expect(normalizePriceOfferInput("₪ 2.9999")).toBe("2.99");
    expect(normalizePriceOfferInput("3..2")).toBe("3.2");
  });
});

// Both cent boundaries are inclusive; low-price listings never allow zero.
it("accepts the entire symmetric cent range and preserves a positive floor", () => {
  for (let cents = 295; cents <= 365; cents += 1) expect(validatePriceOffer("3.30", (cents / 100).toFixed(2)).ok).toBe(true);
  expect(getPriceOfferBounds("0.01")).toMatchObject({ minimumPrice: "0.01", maximumPrice: "0.36" });
  expect(validatePriceOffer("0.01", "0.36").ok).toBe(true);
  expect(validatePriceOffer("0.01", "0").ok).toBe(false);
});
