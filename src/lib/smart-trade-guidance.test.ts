import { describe, expect, it } from "vitest";
import { getSmartTradeGuidance, confirmsTradeRoomStatus } from "./smart-trade-guidance";
import { getPrimaryAction } from "@/components/sections/trade-room/trade-room-page";
import type { PurchaseRequest, PurchaseRequestStatus } from "@/types/alpha-exchange";

const request: PurchaseRequest = {
  id: "guide-trade", buyerId: "buyer", sellerId: "seller", listingId: "listing", buyerName: "Buyer",
  status: "pending", paymentMethod: "Bank Transfer", usdtAmount: "100", fiatAmount: "333.30",
  pricePerUsdt: "3.30", currency: "ILS", network: "TRC20",
  feePolicyVersion: "buyer_seller_1pct_v1", timeline: [], createdAt: "2026-11-19T10:00:00Z", updatedAt: "2026-11-19T10:00:00Z",
};
const statuses: PurchaseRequestStatus[] = ["pending", "accepted", "payment_sent", "funds_received", "usdt_release_pending", "usdt_sent", "review_open", "completed", "locked", "declined", "cancelled"];
const methods = ["Bank Transfer", "Cardless ATM Withdrawal", "Face-to-Face (Meet in Person)"];
const input = { actorId: "buyer", synchronized: true, online: true, hasOpenDispute: false };

describe.each(methods)("state/role presentation for %s", paymentMethod => {
  it.each(statuses)("handles %s for buyer, seller and nonparticipant staff without inventing actions", status => {
    const current = { ...request, status, paymentMethod };
    const terminal = ["review_open", "completed", "locked", "declined", "cancelled"].includes(status);
    for (const actorId of ["buyer", "seller", "owner", "admin", "unrelated"]) {
      const guide = getSmartTradeGuidance({ ...input, request: current, actorId });
      expect(guide.phase).not.toBe("unknown");
      expect(guide.terminal).toBe(terminal);
      if (!["buyer", "seller"].includes(actorId)) {
        expect(guide.actor).toBe("observer");
        expect(guide.blocksProgress).toBe(true);
        expect(getPrimaryAction(current, actorId, false, false)).toBeNull();
      } else {
        expect(guide.actor).toBe(actorId);
        expect(guide.blocksProgress).toBe(terminal);
      }
      if (terminal) expect(getPrimaryAction(current, actorId, false, false)).toBeNull();
    }
  });
  it.each(["pending", "accepted", "payment_sent", "funds_received", "usdt_release_pending", "usdt_sent"] as const)("pauses %s progression during a dispute", status => {
    for (const actorId of ["buyer", "seller", "owner"]) {
      expect(getSmartTradeGuidance({ ...input, request: { ...request, status, paymentMethod }, actorId, hasOpenDispute: true }))
        .toMatchObject({ block: "dispute", blocksProgress: true, blocksTerms: true, nextActor: "support" });
    }
  });
});

it.each([
  ["Bank Transfer", "accepted", "buyer", "upload", undefined],
  ["Bank Transfer", "payment_sent", "seller", "status", "funds_received"],
  ["Bank Transfer", "funds_received", "seller", "status", "usdt_release_pending"],
  ["Bank Transfer", "usdt_release_pending", "seller", "status", "usdt_sent"],
  ["Cardless ATM Withdrawal", "accepted", "buyer", "status", "payment_sent"],
  ["Cardless ATM Withdrawal", "funds_received", "seller", "status", "usdt_sent"],
  ["Face-to-Face (Meet in Person)", "accepted", "buyer", "status", "funds_received"],
  ["Face-to-Face (Meet in Person)", "accepted", "seller", "status", "funds_received"],
  ["Face-to-Face (Meet in Person)", "payment_sent", "buyer", "status", "funds_received"],
  ["Face-to-Face (Meet in Person)", "funds_received", "seller", "status", "completed"],
  ["Face-to-Face (Meet in Person)", "usdt_release_pending", "seller", "status", "completed"],
] as const)("preserves the server-specific %s %s %s action", (paymentMethod, status, actor, mode, nextStatus) => {
  const action = getPrimaryAction({ ...request, paymentMethod, status }, actor, false, false);
  expect(action?.mode).toBe(mode);
  if (action?.mode === "status") expect(action.nextStatus).toBe(nextStatus);
});

it("preserves configured bank seller-evidence requirements without inventing cash evidence", () => {
  expect(getPrimaryAction({ ...request, status: "usdt_release_pending" }, "seller", false, true)?.mode).toBe("upload");
  expect(getPrimaryAction({ ...request, status: "funds_received", paymentMethod: methods[1] }, "seller", false, true)?.mode).toBe("status");
});

it("uses actual participant identity even when that participant is an owner elsewhere", () => {
  const current = { ...request, buyerId: "owner", status: "accepted" as const };
  expect(getSmartTradeGuidance({ ...input, request: current, actorId: "owner" }).actor).toBe("buyer");
  expect(getPrimaryAction(current, "owner", false, false)?.mode).toBe("upload");
});

it("blocks cached, disconnected and unknown-method instructions instead of assuming bank transfer", () => {
  expect(getSmartTradeGuidance({ ...input, request, synchronized: false })).toMatchObject({ block: "checking", blocksTerms: true });
  expect(getSmartTradeGuidance({ ...input, request, online: false })).toMatchObject({ block: "offline", blocksProgress: true });
  expect(getSmartTradeGuidance({ ...input, request: { ...request, paymentMethod: "unsupported" } })).toMatchObject({ block: "unknown", blocksProgress: true });
});

it("prioritizes terms without disabling the existing proposal decision controls", () => {
  const current = { ...request, termsProposal: { id: "proposal", kind: "amount_correction" as const, status: "pending" as const, usdtAmount: "200", fiatAmount: "666.60", pricePerUsdt: "3.30", createdAt: request.createdAt } };
  expect(getSmartTradeGuidance({ ...input, request: current })).toMatchObject({ nextActor: "buyer", block: "proposal", blocksProgress: true, blocksTerms: false });
  expect(getPrimaryAction(current, "buyer", false, false)).toBeNull();
  expect(getSmartTradeGuidance({ ...input, request, actorId: "seller", sellerCommissionDueCount: 1 }))
    .toMatchObject({ block: "commission", blocksTerms: false, blocksProgress: true });
});

it.each([undefined, "buyer_seller_1pct_v1"] as const)("requires actual full receipt, including legacy fee policy %s", feePolicyVersion => {
  for (const locale of ["en", "ar", "he"] as const) {
    const action = getPrimaryAction({ ...request, feePolicyVersion, status: "payment_sent" }, "seller", locale === "ar", false, locale);
    expect(action?.mode).toBe("status");
    if (action?.mode !== "status") throw new Error("Missing seller receipt action");
    expect(action.confirmationMessage).toContain("333.30");
    expect(action.confirmationMessage).toContain("ILS");
    expect(action.confirmationMessage).not.toContain("666.60");
    expect(action.confirmationMessage?.includes("1%")).toBe(Boolean(feePolicyVersion));
  }
});

it("accepts only canonical, matching acknowledgements and server completion terminal forms", () => {
  expect(confirmsTradeRoomStatus(request, undefined, "accepted")).toBe(false);
  expect(confirmsTradeRoomStatus(request, { ...request, id: "different", status: "accepted" }, "accepted")).toBe(false);
  expect(confirmsTradeRoomStatus(request, { ...request, buyerId: "different", status: "accepted" }, "accepted")).toBe(false);
  expect(confirmsTradeRoomStatus(request, request, "accepted")).toBe(false);
  expect(confirmsTradeRoomStatus(request, { ...request, status: "accepted" }, "accepted")).toBe(true);
  for (const status of ["completed", "locked", "review_open"] as const) {
    expect(confirmsTradeRoomStatus(request, { ...request, status }, "completed")).toBe(true);
  }
});

it("recognizes the atomic ATM acceptance but rejects unconfirmed or unrelated payment transitions", () => {
  const atm = { ...request, paymentMethod: "Cardless ATM Withdrawal" };
  const time = request.createdAt;
  const receipt: PurchaseRequest = { ...atm, status: "payment_sent", tradeCreatedAt: time,
    paymentSentAt: time, sensitivePaymentSharedAt: time, sensitivePaymentKind: "cardless_code",
    cardlessCodeAwaitingBuyerConfirmation: false };
  expect(confirmsTradeRoomStatus(atm, receipt, "accepted")).toBe(true);
  for (const change of [{ sellerId: "other" }, { listingId: "other" }, { paymentSentAt: undefined },
    { cardlessCodeAwaitingBuyerConfirmation: true }, { fiatAmount: "555.00" }, { sensitivePaymentSharedAt: undefined }]) {
    expect(confirmsTradeRoomStatus(atm, { ...receipt, ...change }, "accepted")).toBe(false);
  }
  expect(confirmsTradeRoomStatus(request, { ...receipt, paymentMethod: "Bank Transfer" }, "accepted")).toBe(false);
  expect(getPrimaryAction(receipt, receipt.sellerId, false, false)).toMatchObject({ mode: "status", nextStatus: "funds_received" });
  expect(getPrimaryAction(receipt, receipt.buyerId, false, false)).toBeNull();
});
