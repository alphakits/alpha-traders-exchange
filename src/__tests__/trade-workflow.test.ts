import { describe, expect, it } from "vitest";
import { getPurchaseRequestStatusTransitionOptions, getTradeStatusDisplayLabel } from "@/lib/trade-workflow";

describe("trade workflow helpers", () => {
  it("reserves completion for the seller after USDT is sent", () => {
    expect(getPurchaseRequestStatusTransitionOptions("usdt_sent", "buyer")).not.toContain("completed");
    expect(getPurchaseRequestStatusTransitionOptions("usdt_sent", "seller")).toContain("completed");
  });
  it("allows sellers to cancel after acceptance but not after payment", () => {
    expect(getPurchaseRequestStatusTransitionOptions("accepted", "seller")).toContain("cancelled");
    for (const status of ["payment_sent", "funds_received", "usdt_release_pending", "usdt_sent"] as const) {
      expect(getPurchaseRequestStatusTransitionOptions(status, "seller")).not.toContain("cancelled");
    }
  });
  it("lets sellers confirm funds received after buyer marks payment sent", () => {
    expect(getPurchaseRequestStatusTransitionOptions("payment_sent", "seller")).toEqual(["funds_received"]);
  });

  it("lets sellers move to USDT release pending after funds are confirmed", () => {
    expect(getPurchaseRequestStatusTransitionOptions("funds_received", "seller")).toEqual(["usdt_release_pending"]);
  });

  it("uses the bank-transfer wording for the waiting state", () => {
    expect(getTradeStatusDisplayLabel("payment_sent")).toBe("Waiting for bank confirmation");
  });

  // Pre-proof trade cancellation: buyer can cancel a pending (pre-acceptance) trade
  it("lets buyers cancel a pending trade before seller accepts (pre-proof cancellation)", () => {
    expect(getPurchaseRequestStatusTransitionOptions("pending", "buyer")).toContain("cancelled");
  });

  // Buyers should not be able to cancel once payment proof has been submitted
  it("does not allow buyers to cancel after payment has been sent", () => {
    const options = getPurchaseRequestStatusTransitionOptions("payment_sent", "buyer");
    expect(options).not.toContain("cancelled");
  });

  // Buyers can also cancel an accepted trade while still waiting, before proof.
  it("lets buyers cancel an accepted trade before payment proof is submitted", () => {
    const options = getPurchaseRequestStatusTransitionOptions("accepted", "buyer");
    expect(options).toContain("cancelled");
  });
});
