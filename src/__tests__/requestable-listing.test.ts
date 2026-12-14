import { describe, expect, it } from "vitest";
import { isRequestableMarketplaceListing } from "@/lib/requestable-listing";
import { sellerAtmRangeNotice } from "@/lib/listing-trade-limits";
import { demandTestDb } from "@/test-utils/usdt-demand-fixtures";
import type { MarketplaceListing } from "@/types/alpha-exchange";

const now = Date.parse("2026-10-24T07:00:00Z");
const listing = (changes: Partial<MarketplaceListing> = {}) => ({
  ...demandTestDb().marketplaceListings[0], availableAmount: "900", minimumTrade: "100", maximumTrade: "1000",
  expiresAt: "2026-10-24T08:00:00Z", ...changes,
});

describe("requestable listing counts", () => {
  it.each(["active", "matched", "in_trade"] as const)("counts available inventory in a %s listing", status => {
    expect(isRequestableMarketplaceListing(listing({ status }), undefined, now)).toBe(true);
  });
  it.each(["draft", "paused", "expired", "completed", "cancelled", "closed"] as const)("excludes %s even when inventory remains", status => {
    expect(isRequestableMarketplaceListing(listing({ status }), undefined, now)).toBe(false);
  });
  it("uses the unreserved balance and executable trade limits", () => {
    expect(isRequestableMarketplaceListing(listing(), "200", now)).toBe(true);
    expect(isRequestableMarketplaceListing(listing(), "199.999999", now)).toBe(false);
    expect(isRequestableMarketplaceListing(listing(), "0", now)).toBe(false);
    expect(isRequestableMarketplaceListing(listing({ maximumTrade: "50" }), "900", now)).toBe(false);
  });
  it("excludes expired, unapproved and capacity-blocked listings", () => {
    expect(isRequestableMarketplaceListing(listing({ expiresAt: new Date(now).toISOString() }), undefined, now)).toBe(false);
    expect(isRequestableMarketplaceListing(listing({ approvalStatus: "pending" }), undefined, now)).toBe(false);
    expect(isRequestableMarketplaceListing(listing({ newRequestBlockReason: "inventory_reserved" }), undefined, now)).toBe(false);
    expect(isRequestableMarketplaceListing(listing({ newRequestBlockReason: "commission_due" }), undefined, now)).toBe(false);
    expect(isRequestableMarketplaceListing(listing({ sellerActiveTradeCount: 3 }), undefined, now)).toBe(false);
  });
  it("warns before publication when no code fits the range", () => {
    const form = { price: "3.60", availableAmount: "3000", minimumTrade: "3000", maximumTrade: "3000" };
    expect(sellerAtmRangeNotice(form, ["Cardless ATM Withdrawal"], false)).toContain("add another payment method");
    expect(sellerAtmRangeNotice(form, ["Cardless ATM Withdrawal", "Bank Transfer"], true)).toContain("الأخرى");
    expect(sellerAtmRangeNotice(form, ["Bank Transfer"], false)).toBeNull();
    expect(sellerAtmRangeNotice({ ...form, minimumTrade: "500" }, ["Cardless ATM Withdrawal"], false)).toBeNull();
  });
  it("requires a cash step within the seller range for ATM-only listings", () => {
    const atm = listing({ price: "3.20", paymentMethod: "Cardless ATM Withdrawal", paymentMethods: ["Cardless ATM Withdrawal"] });
    expect(isRequestableMarketplaceListing(atm, "31", now)).toBe(false);
    expect(isRequestableMarketplaceListing(atm, "216.584157", now)).toBe(false);
    expect(isRequestableMarketplaceListing(atm, "216.584158", now)).toBe(true);
    expect(isRequestableMarketplaceListing({ ...atm, maximumTrade: "101" }, "500", now)).toBe(false);
    expect(isRequestableMarketplaceListing({ ...atm, minimumTrade: "0" }, "31", now)).toBe(false);
  });
  it("preserves exact limits and other payment methods when no ATM code fits", () => {
    const mixed = listing({ minimumTrade: "500", maximumTrade: "1,000", price: "3.20",
      paymentMethod: "Cardless ATM Withdrawal", paymentMethods: ["Cardless ATM Withdrawal", "Bank Transfer"] });
    expect(isRequestableMarketplaceListing(mixed, "499.999999", now)).toBe(false);
    expect(isRequestableMarketplaceListing(mixed, "500", now)).toBe(true);
    expect(isRequestableMarketplaceListing(mixed, "1,000", now)).toBe(true);
  });
});
