import { describe, expect, it } from "vitest";
import { toMobileNotification } from "@/lib/mobile-notifications";
import type { AlphaExchangeNotification } from "@/types/alpha-exchange";

function notification(overrides: Partial<AlphaExchangeNotification>): AlphaExchangeNotification {
  return {
    id: "notification-1",
    userId: "user-1",
    category: "system",
    title: "Update",
    message: "Open the relevant workspace.",
    isRead: false,
    createdAt: "2026-09-07T12:00:00.000Z",
    ...overrides,
  };
}

describe("toMobileNotification destinations", () => {
  it("keeps a legacy new-listing broadcast out of seller management", () => {
    expect(toMobileNotification(notification({
      category: "listing", title: "🟢 New USDT Listing Available",
      relatedListingId: "listing-public", actionHref: "/dashboard/seller",
      actionLabel: "Manage Listing",
    }), "en").destination).toEqual({ screen: "marketplace" });
  });

  it("keeps an explicit admin destination ahead of trade inference", () => {
    const result = toMobileNotification(notification({
      category: "trade",
      relatedRequestId: "request-123",
      actionHref: "/admin/alpha-exchange?section=purchase-requests&requestId=request-123",
    }), "en");

    expect(result.destination).toEqual({ screen: "admin" });
  });

  it("routes seller and application actions to native workspaces", () => {
    expect(toMobileNotification(notification({
      category: "listing",
      actionHref: "/en/dashboard/seller#my-listings-section",
    }), "en").destination).toEqual({ screen: "seller" });

    expect(toMobileNotification(notification({
      category: "application",
    }), "en").destination).toEqual({ screen: "seller_application" });

    expect(toMobileNotification(notification({
      category: "account",
      actionHref: "/dashboard/seller/compliance-payment",
    }), "en").destination).toEqual({ screen: "seller" });
  });

  it("rejects external hrefs and preserves safe trade destinations", () => {
    expect(toMobileNotification(notification({
      category: "trade",
      relatedRequestId: "request-456",
      actionHref: "https://evil.example/admin",
    }), "en").destination).toEqual({ screen: "trade", requestId: "request-456" });
  });

  it("falls back to a safe related href when the action href is unsafe", () => {
    expect(toMobileNotification(notification({
      category: "application",
      actionHref: "https://evil.example/admin",
      relatedHref: "/ar/admin/alpha-exchange?section=seller-applications",
    }), "ar").destination).toEqual({ screen: "admin" });
  });

  it("does not let a malformed related request ID hide a valid snapshot ID", () => {
    expect(toMobileNotification(notification({
      category: "trade",
      relatedRequestId: "../../admin",
      tradeSnapshot: {
        requestId: "request-from-snapshot",
        currentStage: "accepted",
        buyerId: "user-1",
        sellerId: "seller-1",
        counterpartyName: "Seller One",
        usdtAmount: "100",
        fiatAmount: "350",
        currency: "ILS",
        requiredAction: "Upload payment proof",
      },
    }), "en").destination).toEqual({ screen: "trade", requestId: "request-from-snapshot" });
  });

  it("recovers a safe trade ID from a localized legacy action href", () => {
    expect(toMobileNotification(notification({
      category: "trade",
      actionHref: "/ar/trade-room/request-789?action=pay#timeline",
    }), "ar").destination).toEqual({ screen: "trade", requestId: "request-789" });
  });

  it("projects automatic hourly reminders as localized native actions", () => {
    const result = toMobileNotification(notification({
      category: "trade",
      title: "Action Required on Your Trade",
      titleEn: "Action Required on Your Trade",
      titleAr: "إجراء مطلوب في صفقتك",
      message: "Trade TR-42 is waiting for your action.",
      messageEn: "Trade TR-42 is waiting for your action.",
      messageAr: "الصفقة TR-42 بانتظار اتخاذ إجراء منك.",
      relatedRequestId: "request-hourly",
      actionHref: "/trade-room/request-hourly",
      actionLabel: "Open Trade Room",
      reason: "automatic_trade_action_reminder",
      priority: "critical",
    }), "ar");

    expect(result).toMatchObject({
      title: "إجراء مطلوب في صفقتك",
      message: "الصفقة TR-42 بانتظار اتخاذ إجراء منك.",
      actionRequired: true,
      destination: { screen: "trade", requestId: "request-hourly" },
    });
  });

  it.each(["pending", "accepted"])("marks only the buyer's pending proposal as an action in a %s trade", currentStage => {
    const snapshot = {
      requestId: "request-counter", currentStage, sellerId: "seller-1", buyerId: "buyer-1",
      paymentMethod: "Face-to-Face (Meet in Person)", counterpartyName: "AT-TEST",
      usdtAmount: "100", fiatAmount: "320", currency: "ILS", requiredAction: "Review the trade",
      termsProposalPending: true,
    };
    for (const [userId, actionRequired] of [["buyer-1", true], ["seller-1", false]] as const) {
      expect(toMobileNotification(notification({ userId, category: "trade", tradeSnapshot: snapshot }), "en"))
        .toMatchObject({ actionRequired, destination: { screen: "trade", requestId: "request-counter" } });
    }
  });

  it("does not mark an archived trade notice as actionable even when the seller still has a trade action", () => {
    const result = toMobileNotification(notification({
      userId: "seller-1", category: "trade", state: "archived", isRead: true,
      tradeSnapshot: { requestId: "request-archived", currentStage: "pending", sellerId: "seller-1", buyerId: "buyer-1",
        counterpartyName: "AT-TEST", usdtAmount: "100", fiatAmount: "320", currency: "ILS", requiredAction: "Accept the trade" },
    }), "en");
    expect(result).toMatchObject({ isRead: true, actionRequired: false, destination: { screen: "trade", requestId: "request-archived" } });
  });

  it("does not promote a Trade Room chat message to a lifecycle action", () => {
    expect(toMobileNotification(notification({
      userId: "seller-1", category: "trade", reason: "trade_room_message", title: "New Trade Room message",
      message: "Action required", relatedRequestId: "request-chat",
      tradeSnapshot: { requestId: "request-chat", currentStage: "pending", sellerId: "seller-1", buyerId: "buyer-1",
        counterpartyName: "AT-TEST", usdtAmount: "100", fiatAmount: "320", currency: "ILS", requiredAction: "Accept the trade" },
    }), "ar").actionRequired).toBe(false);
  });

  it.each(["Bank Transfer", "Cardless ATM Withdrawal", "Face-to-Face (Meet in Person)"])("marks %s completion as a seller action, never a buyer action", (paymentMethod) => {
    const snapshot = {
      requestId: "request-cash",
      currentStage: "usdt_sent",
      buyerId: "buyer-1",
      sellerId: "seller-1",
      paymentMethod,
      counterpartyName: "Counterparty",
      usdtAmount: "100",
      fiatAmount: "350",
      currency: "ILS",
      requiredAction: "Complete the cash trade",
    } as const;

    expect(toMobileNotification(notification({ userId: "seller-1", category: "trade", tradeSnapshot: snapshot }), "en").actionRequired).toBe(true);
    expect(toMobileNotification(notification({ userId: "buyer-1", category: "trade", tradeSnapshot: snapshot }), "en").actionRequired).toBe(false);
  });
});
