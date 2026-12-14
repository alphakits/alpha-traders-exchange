import { describe, expect, it } from "vitest";
import { getSmartTradeGuidance, type SmartTradeGuidance, type TradeGuideBlock } from "./smart-trade-guidance";
import { getTradeRoomNextStep } from "./trade-room-next-step";
import type { PurchaseRequestStatus } from "@/types/alpha-exchange";

function guidance(status: PurchaseRequestStatus, actorId = "seller", paymentMethod = "Bank Transfer") {
  return getSmartTradeGuidance({
    request: { status, paymentMethod, buyerId: "buyer", sellerId: "seller" }, actorId,
    synchronized: true, online: true, hasOpenDispute: false,
  });
}
function copy(guide: SmartTradeGuidance, options: Partial<Parameters<typeof getTradeRoomNextStep>[0]> = {}) {
  return getTradeRoomNextStep({ guidance: guide, locale: "en", ...options });
}

describe("current next-step guidance", () => {
  it("asks the seller to verify the bank credit before wallet delivery", () => {
    const next = copy(guidance("payment_sent"));
    expect(next?.title).toBe("Check the payment in your bank");
    expect(next?.instruction).toContain("full amount actually arrived");
    expect(next?.instruction).toContain("Confirm receipt to see the buyer's wallet");
    expect(copy(guidance("funds_received"))?.title).toBe("Buyer wallet ready — start delivery");
    expect(copy(guidance("funds_received"))?.instruction).toContain("does not transfer funds");
    expect(copy(guidance("funds_received"))?.actionLabel).toBe("Start the sending step");
    expect(copy(guidance("usdt_release_pending"))?.instruction).toContain("only after sending");
  });

  it("only asks for transfer proof when required and not already present", () => {
    expect(copy(guidance("usdt_release_pending"))?.instruction).not.toContain("requires proof");
    expect(copy(guidance("usdt_release_pending"), { sellerEvidenceRequired: true })?.instruction).toContain("requires proof");
    expect(copy(guidance("usdt_release_pending"), { sellerEvidenceRequired: true, sellerEvidencePresent: true })?.instruction).not.toContain("requires proof");
    expect(copy(guidance("usdt_release_pending", "seller", "Cardless ATM Withdrawal"), { sellerEvidenceRequired: true })?.instruction).not.toContain("requires proof");
    expect(copy(guidance("usdt_release_pending"))?.actionLabel).toBeUndefined();
    expect(copy(guidance("funds_received", "seller", "Cardless ATM Withdrawal"))?.actionLabel).toBeUndefined();
  });

  it("moves the buyer from bank disclosure to payment without prematurely claiming payment", () => {
    expect(copy(guidance("accepted", "buyer"))?.title).toBe("Check where to pay");
    expect(copy(guidance("accepted", "buyer"), { bankDetailsRevealed: true })?.title).toBe("Pay once, then add your receipt");
    expect(copy(guidance("payment_sent", "buyer"))?.instruction).toContain("Do not pay again");
  });

  it("keeps both ATM credentials private until deliberate submission and requires physical cash receipt", () => {
    const method = "Cardless ATM Withdrawal";
    expect(copy(guidance("accepted", "buyer", method))?.instruction).toContain("both protected fields");
    const prepared = copy({ ...guidance("accepted", "buyer", method), hasRecordedPayment: true }, { hasPreparedCardlessDetails: true });
    expect(prepared?.instruction).toContain("still private");
    expect(prepared?.instruction).toContain("Do not create another code");
    expect(copy(guidance("accepted", "seller", method))?.instruction).toContain("Do not collect cash or send USDT yet");
    expect(copy(guidance("payment_sent", "seller", method))?.instruction).toContain("cash is in your hands");
    expect(copy(guidance("payment_sent", "buyer", method))?.instruction).toContain("Do not create another code");
    expect(copy(guidance("funds_received", "seller", method))?.title).toBe("Send USDT to the buyer");
  });

  it("preserves reported cash safety and the face-to-face direct completion flow", () => {
    const method = "Face-to-Face (Meet in Person)";
    expect(copy(guidance("payment_sent", "buyer", method))?.instruction).toContain("Do not hand over cash again");
    expect(copy(guidance("funds_received", "seller", method))?.title).toBe("Send USDT, then complete the trade");
    expect(copy(guidance("funds_received", "seller", method))?.instruction).toContain("Check that you received all the cash");
  });

  it("describes sent USDT as a seller report rather than independent blockchain verification", () => {
    expect(copy(guidance("usdt_sent", "buyer"))?.title).toContain("Seller marked USDT sent");
    expect(copy(guidance("usdt_sent", "buyer"))?.instruction).toContain("if funds are missing");
    expect(copy(guidance("usdt_sent", "seller"))?.instruction).toContain("Do not send a second transfer");
  });

  it.each(["checking", "offline", "dispute", "proposal", "observer", "unknown", "commission"] as TradeGuideBlock[])("leaves %s guidance to the existing safety controls", block => {
    expect(copy({ ...guidance("payment_sent"), block })).toBeNull();
  });

  it("never substitutes next-step copy for recorded-payment recovery", () => {
    expect(copy({ ...guidance("accepted", "buyer"), hasRecordedPayment: true })).toBeNull();
    expect(copy({ ...guidance("accepted", "buyer", "Cardless ATM Withdrawal"), hasRecordedPayment: true })).toBeNull();
    expect(copy({ ...guidance("accepted", "buyer"), hasRecordedPayment: true }, { hasPreparedCardlessDetails: true })).toBeNull();
  });

  it("returns no new instructions for nonparticipants, pending, terminal or unknown state", () => {
    for (const status of ["pending", "review_open", "completed", "locked", "cancelled", "declined"] as const) {
      expect(copy(guidance(status))).toBeNull();
    }
    expect(copy(guidance("payment_sent", "owner"))).toBeNull();
    expect(copy(guidance("accepted", "buyer", "unsupported"))).toBeNull();
    expect(copy({ ...guidance("accepted"), blocksProgress: true })).toBeNull();
  });

  it("provides complete Arabic and Hebrew copy for every supported current step", () => {
    for (const method of ["Bank Transfer", "Cardless ATM Withdrawal", "Face-to-Face (Meet in Person)"]) {
      for (const status of ["accepted", "payment_sent", "funds_received", "usdt_release_pending", "usdt_sent"] as const) {
        for (const actor of ["buyer", "seller"]) {
          for (const locale of ["ar", "he"] as const) {
            const next = copy(guidance(status, actor, method), { locale });
            expect(next).not.toBeNull();
            const script = locale === "ar" ? /[\u0600-\u06ff]/ : /[\u0590-\u05ff]/;
            expect(next!.title).toMatch(script);
            expect(next!.instruction).toMatch(script);
          }
        }
      }
    }
  });
});
