import { describe, expect, it } from "vitest";
import { buyerRequestBlock, purchaseBlockDestination, readPurchaseResponse } from "./purchase-response";

describe("purchase submission responses", () => {
  it.each(["<!doctype html><html>Gateway unavailable</html>", "upstream timeout", "", "null", "[]", "{broken"])("handles non-JSON API responses without masking them as network failures: %s", async (body) => {
    await expect(readPurchaseResponse(new Response(body, { status: 502 }))).resolves.toEqual({});
  });
  it("preserves the review blocker and opens the required review directly", async () => {
    const payload = await readPurchaseResponse(new Response(JSON.stringify({
      code: "PENDING_BUYER_FEEDBACK", details: { purchaseRequestId: "purchase-previous" },
    }), { status: 400 }));
    expect(purchaseBlockDestination(String(payload.code), payload.details as Record<string, unknown>))
      .toBe("/trade-room/purchase-previous?action=review-trade#status-banner");
  });
  it.each([{}, { purchaseRequestId: "unrelated" }])("shows the whole buyer queue at capacity, even if a legacy response includes an ID", details => {
    expect(purchaseBlockDestination("ACTIVE_TRADE_EXISTS", details)).toBe("/trades?side=buyer");
    expect(buyerRequestBlock("ACTIVE_TRADE_EXISTS", details)).toEqual({ reason: "limit", href: "/trades?side=buyer" });
  });
  it("only links to a validated existing request for the same seller", () => {
    expect(buyerRequestBlock("PURCHASE_REQUEST_ALREADY_SUBMITTED", { purchaseRequestId: "order-A" }))
      .toEqual({ reason: "same_seller", href: "/trade-room/order-A" });
    expect(buyerRequestBlock("PURCHASE_REQUEST_ALREADY_SUBMITTED", { purchaseRequestId: "//other.test" })?.href).toBe("/trades?side=buyer");
    expect(buyerRequestBlock("PENDING_BUYER_FEEDBACK", {})).toBeNull();
    expect(buyerRequestBlock("SELLER_COMMISSION_DUE", {})).toBeNull();
  });
  it.each(["PURCHASE_REQUEST_ALREADY_SUBMITTED", "AWAITING_BUYER_CONFIRMATION"])("continues an existing trade for %s", (code) => {
    expect(purchaseBlockDestination(code, { purchaseRequestId: "purchase-existing" })).toBe("/trade-room/purchase-existing");
  });
  it("does not navigate to malformed or unrelated destinations", () => {
    expect(purchaseBlockDestination("PENDING_BUYER_FEEDBACK", { purchaseRequestId: "//other.test" })).toBeNull();
    expect(purchaseBlockDestination("UNRELATED", { purchaseRequestId: "purchase-existing" })).toBeNull();
  });
});
