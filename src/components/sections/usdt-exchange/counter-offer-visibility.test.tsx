import type { ComponentProps, ReactNode } from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PurchaseRequest } from "@/types/alpha-exchange";

vi.mock("@/i18n/navigation", () => ({
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));
vi.mock("next/image", () => ({ default: () => null }));
vi.mock("@/components/sections/trade-room/trade-terms-panel", () => ({ TradeTermsPanel: () => <div>Proposed trade terms</div> }));
vi.mock("@/components/sections/trade-room/trade-evidence-viewer", () => ({ TradeEvidenceViewer: () => <div>Saved payment evidence</div> }));

import { SellerTradeRequestCard } from "./seller-trade-request-card";
import { BuyerWorkspaceSection, type BuyerWorkspaceSectionProps } from "./buyer-workspace-section";
import {
  BUYER_TRADE_HISTORY_SECTION_ID, canCancelBuyerHistoryRequest,
  getTradeQueuePresentation, shortTradeRef, shortListingRef, safeText, toNumber,
  paymentMethodLabel, paymentMethodEmoji, paymentMethodTradeInstruction, tradeStatusLabel,
} from "./usdt-exchange-page";

type SellerWorkspace = ComponentProps<typeof SellerTradeRequestCard>["workspace"];
function trade(overrides: Partial<PurchaseRequest> = {}): PurchaseRequest {
  return {
    id: "counter-visible", buyerId: "buyer", buyerName: "AT-000001", sellerId: "seller",
    listingId: "listing", usdtAmount: "100", fiatAmount: "303.00", pricePerUsdt: "3.00",
    listingPriceAtRequest: "3.50", priceMode: "buyer_offer", currency: "ILS", network: "TRC20",
    paymentMethod: "Bank Transfer", status: "pending", feePolicyVersion: "buyer_seller_1pct_v1",
    createdAt: "2026-11-28T06:00:00Z", updatedAt: "2026-11-28T06:01:00Z", timeline: [],
    termsProposal: { id: "proposal", kind: "counter_offer", status: "pending",
      usdtAmount: "100", fiatAmount: "323.20", pricePerUsdt: "3.20", createdAt: "2026-11-28T06:01:00Z" },
    ...overrides,
  };
}
function sellerWorkspace(isAr: boolean): SellerWorkspace {
  return {
    isAr, locale: isAr ? "ar" : "en", sellerExpandedTradeId: null, setSellerExpandedTradeId: vi.fn(),
    getTradeQueuePresentation, shortTradeRef, shortListingRef, safeText, toNumber,
    paymentMethodLabel, paymentMethodEmoji, paymentMethodTradeInstruction, myListingsById: new Map(), sellerRequests: [],
    handleOpenTradeRoom: vi.fn(), handlePrefetchTradeRoom: vi.fn(), handleSellerRequestAction: vi.fn(), requestActionKey: null,
    sellerWorkspaceSummary: null, reviewPayableCommissions: vi.fn(), sellerSafetyAcknowledgements: {}, setSellerSafetyAcknowledgements: vi.fn(),
    sellerEvidenceFiles: {}, setSellerEvidenceFiles: vi.fn(), evidenceUploading: {}, uploadTradeEvidenceFile: vi.fn(),
    LocalizedEvidenceFileInput: () => <></>, CompactTradeTimeline: () => null, handleSubmitSellerResponse: vi.fn(),
    sellerResponseDrafts: {}, setSellerResponseDrafts: vi.fn(),
  };
}
function buyerWorkspace(request: PurchaseRequest, isAr: boolean): BuyerWorkspaceSectionProps {
  return {
    activityHistory: [], archivedConfirmationTrade: undefined, buyerEvidenceFiles: {},
    buyerExpandedTradeId: null, buyerOverviewCard: null, buyerRequests: [request],
    buyerTradeQuery: "", buyerTradeStatus: "all", buyerTradeVisibleCount: 10,
    evidenceUploading: {}, filteredBuyerRequests: [request], groupedActivityHistory: [],
    handleBuyerTradeStatus: vi.fn(), handleOpenTradeRoom: vi.fn(), handlePrefetchTradeRoom: vi.fn(),
    handleSubmitBuyerReview: vi.fn(), isAr, isMobileViewport: true, listingsById: new Map(),
    locale: isAr ? "ar" : "en", pendingBuyerReviewTrade: undefined, renderNotificationCenterCard: () => null,
    sessionUser: { id: "buyer" } as BuyerWorkspaceSectionProps["sessionUser"],
    setBuyerEvidenceFiles: vi.fn(), setBuyerExpandedTradeId: vi.fn(), setBuyerTradeQuery: vi.fn(),
    setBuyerTradeStatus: vi.fn(), setBuyerTradeVisibleCount: vi.fn(), setTradeReviewDrafts: vi.fn(),
    sortedBuyerRequests: [request], tradeReviewDrafts: {}, uploadTradeEvidenceFile: vi.fn(),
    BUYER_TRADE_HISTORY_SECTION_ID, CompactTradeTimeline: () => null, LocalizedEvidenceFileInput: () => <></>,
    canCancelBuyerHistoryRequest, getTradeQueuePresentation, paymentMethodEmoji, paymentMethodLabel,
    paymentMethodTradeInstruction, shortListingRef, shortTradeRef, toNumber, tradeStatusLabel,
  };
}
afterEach(cleanup);

describe("counter-offer visibility and action ownership", () => {
  it.each([false, true])("puts a pending counter in the buyer action queue and seller waiting queue (Arabic: %s)", isAr => {
    expect(getTradeQueuePresentation(trade(), "buyer", isAr)).toMatchObject({ section: "action", rank: 0 });
    expect(getTradeQueuePresentation(trade(), "seller", isAr)).toMatchObject({ section: "waiting", rank: 2 });
    expect(getTradeQueuePresentation(trade({ termsProposal: undefined }), "buyer", isAr).section).toBe("waiting");
    expect(getTradeQueuePresentation(trade({ termsProposal: undefined }), "seller", isAr).section).toBe("action");
  });

  it.each(["completed", "review_open", "cancelled", "declined"] as const)("does not revive a %s trade from a stale pending proposal", status => {
    for (const perspective of ["buyer", "seller"] as const) {
      expect(getTradeQueuePresentation(trade({ status }), perspective).section)
        .toBe(status === "completed" || status === "review_open" ? "completed" : "cancelled");
    }
  });

  it.each([false, true])("shows a seller's sent offer without opening details (Arabic: %s)", isAr => {
    const workspace = sellerWorkspace(isAr);
    render(<SellerTradeRequestCard request={trade()} workspace={workspace} />);
    const summary = screen.getByTestId("seller-pending-counter-offer");
    expect(summary.textContent).toContain("100.00 USDT");
    expect(summary.textContent).toContain("3.20 ILS/USDT");
    expect(summary.textContent).toContain("323.20 ILS");
    expect(screen.queryByText("Proposed trade terms")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: isAr ? "عرض الاقتراح والمحادثة" : "View offer and chat" }));
    expect(workspace.handleOpenTradeRoom).toHaveBeenCalledWith("counter-visible");
    expect(workspace.handleSellerRequestAction).not.toHaveBeenCalled();
  });

  it.each([false, true])("shows the buyer's proposed total and direct review action while collapsed (Arabic: %s)", isAr => {
    const props = buyerWorkspace(trade(), isAr);
    render(<BuyerWorkspaceSection {...props} />);
    const summary = screen.getByTestId("buyer-pending-counter-offer");
    expect(summary.textContent).toContain("100.00 USDT");
    expect(summary.textContent).toContain("3.20 ILS/USDT");
    expect(summary.textContent).toContain("323.20 ILS");
    expect(summary.textContent).toContain("1%");
    const review = within(summary).getByRole("button", { name: isAr ? "مراجعة عرض البائع" : "Review seller offer" });
    fireEvent.focus(review);
    fireEvent.click(review);
    expect(props.handlePrefetchTradeRoom).toHaveBeenCalledWith("counter-visible");
    expect(props.handleOpenTradeRoom).toHaveBeenCalledWith("counter-visible");
    expect(props.setBuyerExpandedTradeId).not.toHaveBeenCalled();
    expect(props.handleBuyerTradeStatus).not.toHaveBeenCalled();
  });

  it("blocks marking payment sent while an accepted trade has an unresolved correction", () => {
    const current = trade({
      status: "accepted",
      termsProposal: { ...trade().termsProposal!, kind: "amount_correction" },
      buyerEvidence: { id: "proof", purchaseRequestId: "counter-visible", side: "buyer", uploadedByUserId: "buyer",
        uploadedAt: "2026-11-28T06:00:00Z", fileName: "receipt.png", mimeType: "image/png", sizeBytes: 10,
        storagePath: "private/proof", status: "uploaded" },
    });
    const props = { ...buyerWorkspace(current, false), buyerExpandedTradeId: current.id };
    render(<BuyerWorkspaceSection {...props} />);
    const payment = screen.getByRole("button", { name: "Mark Payment Sent" }) as HTMLButtonElement;
    expect(payment.disabled).toBe(true);
    fireEvent.click(payment);
    expect(props.handleBuyerTradeStatus).not.toHaveBeenCalled();
    expect(screen.getByText("Review the seller’s offer and accept or decline it before continuing with payment.")).toBeTruthy();
  });
});
