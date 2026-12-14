import { useState, type ComponentProps } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MarketplaceListing, PurchaseRequest, TradeEvidenceFile } from "@/types/alpha-exchange";

vi.mock("@/i18n/navigation", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));
vi.mock("next/image", () => ({ default: () => null }));
vi.mock("@/components/sections/trade-room/trade-terms-panel", () => ({ TradeTermsPanel: () => <div>Proposed trade terms</div> }));

import { SellerTradeRequestCard } from "./seller-trade-request-card";
import {
  getTradeQueuePresentation, shortTradeRef, shortListingRef, safeText, toNumber,
  paymentMethodLabel, paymentMethodEmoji, paymentMethodTradeInstruction,
} from "./usdt-exchange-page";

type Workspace = ComponentProps<typeof SellerTradeRequestCard>["workspace"];
const evidence: TradeEvidenceFile = {
  id: "proof-1", purchaseRequestId: "trade-1", side: "buyer", uploadedByUserId: "buyer-1",
  uploadedAt: "2026-01-01T12:10:00Z", fileName: "buyer-payment-evidence.png", mimeType: "image/png",
  sizeBytes: 1200, storagePath: "private/proof-1", status: "uploaded",
};
function trade(overrides: Partial<PurchaseRequest> = {}): PurchaseRequest {
  return {
    id: "trade-1", displayNumber: 999001, buyerId: "buyer-1", buyerName: "AT-000001", sellerId: "seller-1",
    listingId: "listing-1", usdtAmount: "100", fiatAmount: "350", pricePerUsdt: "3.50",
    currency: "ILS", network: "TRC20", paymentMethod: "Bank Transfer", status: "review_open",
    createdAt: "2026-01-01T12:08:07Z", updatedAt: "2026-01-01T12:16:03Z", completedAt: "2026-01-01T12:15:34Z",
    timeline: [], ...overrides,
  };
}
function workspace(overrides: Partial<Workspace> = {}): Workspace {
  return {
    isAr: false, locale: "en", sellerExpandedTradeId: "trade-1", setSellerExpandedTradeId: vi.fn(),
    getTradeQueuePresentation, shortTradeRef, shortListingRef, safeText, toNumber,
    paymentMethodLabel, paymentMethodEmoji, paymentMethodTradeInstruction, myListingsById: new Map(), sellerRequests: [],
    handleOpenTradeRoom: vi.fn(), handlePrefetchTradeRoom: vi.fn(), handleSellerRequestAction: vi.fn(), requestActionKey: null,
    sellerWorkspaceSummary: null, reviewPayableCommissions: vi.fn(), sellerSafetyAcknowledgements: {}, setSellerSafetyAcknowledgements: vi.fn(),
    sellerEvidenceFiles: {}, setSellerEvidenceFiles: vi.fn(), evidenceUploading: {}, uploadTradeEvidenceFile: vi.fn(),
    LocalizedEvidenceFileInput: ({ id, onSelect }) => <input id={id} aria-label="Seller evidence file" type="file" onChange={(event) => onSelect(event.target.files?.[0] ?? null)} />,
    CompactTradeTimeline: () => <div>Trade history records</div>, handleSubmitSellerResponse: vi.fn(),
    sellerResponseDrafts: {}, setSellerResponseDrafts: vi.fn(), ...overrides,
  };
}
afterEach(cleanup);

describe("compact seller trade requests", () => {
  it("shows every recorded USDT decimal in the seller's request summary", () => {
    render(<SellerTradeRequestCard request={trade({ usdtAmount: "1234.567890" })} workspace={workspace()} />);
    expect(screen.getByText("1,234.57 USDT").classList.contains("currency-money")).toBe(true);
  });

  it.each(["en", "ar"] as const)("labels Wise trade detail prices in USD (%s)", locale => {
    const request = trade({ currency: "USD", bankTransferProvider: "wise", pricePerUsdt: "1.02", fiatAmount: "102" });
    render(<SellerTradeRequestCard request={request} workspace={workspace({ locale, isAr: locale === "ar" })} />);
    fireEvent.click(screen.getByText(locale === "ar" ? "بيانات الصفقة" : "Trade details", { selector: "summary" }));
    const label = screen.getByText((_, element) => element?.tagName === "DT" && element.textContent === (locale === "ar" ? "السعر لكل USDT" : "Price per USDT"));
    expect(label.parentElement?.textContent).toContain("1.02 USD");
    expect(label.parentElement?.textContent).not.toContain("₪");
  });

  it.each([
    ["en", "listing_price", "Bank Leumi", "Withdrawal bank", "Bank Leumi", "Accept"],
    ["en", "buyer_offer", "Bank Hapoalim", "Withdrawal bank", "Bank Hapoalim", "Accept Price Offer"],
    ["ar", "listing_price", "Bank Leumi", "بنك السحب", "بنك لئومي", "قبول"],
    ["ar", "buyer_offer", "Bank Hapoalim", "بنك السحب", "بنك هبوعليم", "قبول عرض السعر"],
  ] as const)("shows the selected ATM bank before accepting a %s %s request", (locale, priceMode, bankName, label, bank, acceptLabel) => {
    const request = trade({ status: "pending", completedAt: undefined, usdtAmount: "400", fiatAmount: "1400", paymentMethod: "Cardless ATM Withdrawal", priceMode, bankName });
    const props = workspace({ locale, isAr: locale === "ar", sellerExpandedTradeId: null });
    const { rerender } = render(<SellerTradeRequestCard request={request} workspace={props} />);
    const bankValue = screen.getByText(bank, { exact: true });
    expect(bankValue.parentElement?.textContent).toContain(label);
    expect(bankValue.closest("details")).toBeNull();
    expect(screen.queryByText("Trade details")).toBeNull();
    expect(props.handleSellerRequestAction).not.toHaveBeenCalled();
    rerender(<SellerTradeRequestCard request={request} workspace={{ ...props, sellerExpandedTradeId: request.id }} />);
    const accept = screen.getByRole("button", { name: acceptLabel });
    expect(screen.getByText(bank, { exact: true }).compareDocumentPosition(accept) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(accept);
    expect(props.handleSellerRequestAction).toHaveBeenCalledWith(request.id, "accepted", { safetyAcknowledged: false });
  });

  it("does not invent an issuing bank when an older ATM request has no bank saved", () => {
    render(<SellerTradeRequestCard request={trade({ status: "pending", completedAt: undefined, paymentMethod: "Cardless ATM Withdrawal" })} workspace={workspace({ sellerExpandedTradeId: null })} />);
    expect(screen.getByText("Not specified").parentElement?.textContent).toContain("Withdrawal bank");
    expect(screen.queryByText("Bank transfer", { exact: true })).toBeNull();
  });

  it.each(["Bank Transfer", "Face-to-Face (Meet in Person)"])("does not label %s as an ATM withdrawal", (paymentMethod) => {
    render(<SellerTradeRequestCard request={trade({ paymentMethod, bankName: "Bank Leumi" })} workspace={workspace()} />);
    expect(screen.queryByText(/Withdrawal bank/)).toBeNull();
  });

  it.each(["completed", "review_open", "cancelled", "declined"] as const)("keeps %s trades read-only with records available on demand", (status) => {
    const request = trade({ status, buyerEvidence: evidence, buyerReview: { reviewerUserId: "buyer-1", rating: 5, comment: "Test review", createdAt: "2026-01-01T12:16:00Z" } });
    const { container } = render(<SellerTradeRequestCard request={request} workspace={workspace()} />);
    expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Decline" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Confirm Funds|Start USDT|Mark USDT|Upload Evidence/ })).toBeNull();
    expect(container.querySelector('input[type="file"]')).toBeNull();
    expect(screen.queryByText("Trade Instructions")).toBeNull();
    expect(screen.getAllByText("AT-000001", { exact: false })).toHaveLength(1);
    expect(Array.from(container.querySelectorAll("details")).every((section) => !section.open)).toBe(true);
    fireEvent.click(screen.getByText("Payment evidence", { selector: "summary" }));
    expect(screen.getByRole("button", { name: evidence.fileName }).getAttribute("aria-haspopup")).toBe("dialog");
  });

  it("opens the trade room directly while details are collapsed", () => {
    const props = workspace({ sellerExpandedTradeId: null });
    render(<SellerTradeRequestCard request={trade()} workspace={props} />);
    fireEvent.focus(screen.getByRole("button", { name: "View trade room" }));
    fireEvent.click(screen.getByRole("button", { name: "View trade room" }));
    expect(props.handlePrefetchTradeRoom).toHaveBeenCalledWith("trade-1");
    expect(props.handleOpenTradeRoom).toHaveBeenCalledWith("trade-1");
    expect(screen.queryByText("Trade details")).toBeNull();
  });

  it("expands and collapses the supporting records without navigating", () => {
    const props = workspace();
    function Harness() {
      const [expanded, setExpanded] = useState<string | null>(null);
      return <SellerTradeRequestCard request={trade()} workspace={{ ...props, sellerExpandedTradeId: expanded, setSellerExpandedTradeId: setExpanded }} />;
    }
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    expect(screen.getByRole("button", { name: "Hide" }).getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Hide" }));
    expect(screen.queryByText("Trade details")).toBeNull();
    expect(props.handleOpenTradeRoom).not.toHaveBeenCalled();
  });

  it.each([
    ["payment_sent", "Confirm Funds Received", "funds_received"],
    ["funds_received", "Start USDT Release", "usdt_release_pending"],
    ["usdt_release_pending", "Mark USDT Sent", "usdt_sent"],
  ] as const)("shows only the current bank-transfer action for %s", (status, label, nextStatus) => {
    const props = workspace();
    render(<SellerTradeRequestCard request={trade({ status, completedAt: undefined, sellerEvidence: { ...evidence, side: "seller" } })} workspace={props} />);
    expect(screen.getAllByRole("button", { name: /Confirm Funds|Start USDT|Mark USDT/ })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: label }));
    expect(props.handleSellerRequestAction).toHaveBeenCalledWith("trade-1", nextStatus);
  });

  it.each(["accepted", "payment_sent", "funds_received"] as const)("hides seller proof before release at %s", status => {
    render(<SellerTradeRequestCard request={trade({ status, completedAt: undefined })} workspace={workspace()} />);
    expect(screen.queryByRole("button", { name: "Upload Evidence" })).toBeNull();
    expect(screen.queryByLabelText("Seller evidence file")).toBeNull();
  });

  it("keeps the seller-evidence requirement and upload available for an active bank trade", () => {
    const file = new File(["evidence"], "seller.png", { type: "image/png" });
    const props = workspace({ sellerEvidenceFiles: { "trade-1": file } });
    render(<SellerTradeRequestCard request={trade({ status: "usdt_release_pending", completedAt: undefined })} workspace={props} />);
    expect((screen.getByRole("button", { name: "Mark USDT Sent" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Upload Evidence" }));
    expect(props.uploadTradeEvidenceFile).toHaveBeenCalledWith("trade-1", "seller", file);
  });

  it.each(["Cardless ATM Withdrawal", "Face-to-Face (Meet in Person)"])("routes %s to its trade room without bank-transfer controls", (paymentMethod) => {
    render(<SellerTradeRequestCard request={trade({ status: "funds_received", completedAt: undefined, paymentMethod })} workspace={workspace()} />);
    expect(screen.getByRole("button", { name: "Continue Cash Trade" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Start USDT|Mark USDT|Upload Evidence/ })).toBeNull();
  });

  it("preserves face-to-face acknowledgement and commission restrictions before accepting", () => {
    const request = trade({ status: "pending", completedAt: undefined, usdtAmount: "200", fiatAmount: "700", paymentMethod: "Face-to-Face (Meet in Person)" });
    const props = workspace();
    const { rerender } = render(<SellerTradeRequestCard request={request} workspace={props} />);
    expect((screen.getByRole("button", { name: "Accept" }) as HTMLButtonElement).disabled).toBe(true);
    const acknowledged = { ...props, sellerSafetyAcknowledgements: { "trade-1": true } };
    rerender(<SellerTradeRequestCard request={request} workspace={acknowledged} />);
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    expect(props.handleSellerRequestAction).toHaveBeenCalledWith("trade-1", "accepted", { safetyAcknowledged: true });
    rerender(<SellerTradeRequestCard request={request} workspace={{ ...acknowledged, sellerWorkspaceSummary: { pendingCommissionCount: 1, activeListingLimit: 3, openListingCount: 1, openTradeCount: 0, canCreateListing: false, blockedReason: "commission" } }} />);
    expect((screen.getByRole("button", { name: "Accept" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Pay commission" }));
    expect(props.reviewPayableCommissions).toHaveBeenCalled();
  });

  it("retains the review reply after opening its section", () => {
    const props = workspace({ sellerResponseDrafts: { "trade-1": "Thank you" } });
    const request = trade({ buyerReview: { reviewerUserId: "buyer-1", rating: 5, comment: "Fast trade", createdAt: "2026-01-01T12:16:00Z" } });
    render(<SellerTradeRequestCard request={request} workspace={props} />);
    fireEvent.click(screen.getByText("Review & response", { selector: "summary" }));
    expect((screen.getByRole("textbox", { name: "Respond to buyer review" }) as HTMLTextAreaElement).value).toBe("Thank you");
    fireEvent.click(screen.getByRole("button", { name: "Submit response" }));
    expect(props.handleSubmitSellerResponse).toHaveBeenCalledWith(request);
  });

  it("localizes the compact controls and records in Arabic", () => {
    render(<SellerTradeRequestCard request={trade()} workspace={workspace({ isAr: true, locale: "ar" })} />);
    expect(screen.getByRole("button", { name: "عرض غرفة التداول" })).toBeTruthy();
    expect(screen.getByText("بيانات الصفقة", { selector: "summary" })).toBeTruthy();
    expect(screen.getByText("مكتملة")).toBeTruthy();
  });
});

it.each([
  ["499.999999", "2,000", true], ["500", "2,000", false], ["1,000", "2,000", false],
  ["1000.000001", "2,000", true], ["600", "599", true], ["500", "0", true],
] as const)("checks the request for %s USDT against %s available without disabling decline", (usdtAmount, availableAmount, blocked) => {
  const request = trade({ status: "pending", completedAt: undefined, paymentMethod: "Cardless ATM Withdrawal", usdtAmount });
  const listing = { availableAmount, minimumTrade: "500", maximumTrade: "1,000" } as MarketplaceListing;
  const props = workspace({ myListingsById: new Map([[request.listingId, listing]]) });
  render(<SellerTradeRequestCard request={request} workspace={props} />);
  const accept = screen.getByRole("button", { name: "Accept" }) as HTMLButtonElement;
  expect(accept.disabled).toBe(blocked);
  if (blocked) {
    fireEvent.click(accept);
    expect(props.handleSellerRequestAction).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    expect(props.handleSellerRequestAction).toHaveBeenCalledWith(request.id, "declined");
  }
});

it.each(["0", "125"])("applies the 200 floor to a legacy minimum of %s without blocking decline", minimumTrade => {
  const request = trade({ status: "pending", completedAt: undefined, usdtAmount: "199.999999" });
  const listing = { availableAmount: "500", minimumTrade, maximumTrade: "500" } as MarketplaceListing;
  const props = workspace({ myListingsById: new Map([[request.listingId, listing]]) });
  const view = render(<SellerTradeRequestCard request={request} workspace={props} />);
  expect((screen.getByRole("button", { name: "Accept" }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByRole("status").textContent).toContain("200 USDT");
  fireEvent.click(screen.getByRole("button", { name: "Decline" }));
  expect(props.handleSellerRequestAction).toHaveBeenCalledWith(request.id, "declined");
  view.rerender(<SellerTradeRequestCard request={{ ...request, usdtAmount: "200" }} workspace={props} />);
  expect((screen.getByRole("button", { name: "Accept" }) as HTMLButtonElement).disabled).toBe(false);
});

it("subtracts sibling reservations, keeps the request's own slot and releases cancelled stock", () => {
  const request = trade({ status: "pending", completedAt: undefined, usdtAmount: "500", usdtDemandId: "match-1" });
  const listing = { availableAmount: "1,000", minimumTrade: "500", maximumTrade: "900" } as MarketplaceListing;
  const sibling = trade({ id: "sibling", status: "accepted", completedAt: undefined, usdtAmount: "500.000001" });
  const other = trade({ id: "other", listingId: "listing-2", status: "payment_sent", completedAt: undefined });
  const card = (others: PurchaseRequest[]) => <SellerTradeRequestCard request={request} workspace={workspace({
    myListingsById: new Map([[request.listingId, listing]]), sellerRequests: [request, ...others],
  })} />;
  const { rerender } = render(card([sibling, other]));
  const disabled = () => (screen.getByRole("button", { name: "Accept" }) as HTMLButtonElement).disabled;
  expect(disabled()).toBe(true);
  expect((screen.getByRole("button", { name: "Decline" }) as HTMLButtonElement).disabled).toBe(false);
  rerender(card([{ ...sibling, usdtAmount: "500" }, other]));
  expect(disabled()).toBe(false);
  rerender(card([{ ...sibling, status: "cancelled" }, other]));
  expect(disabled()).toBe(false);
  rerender(card([other, { ...other, id: "second" }, { ...other, id: "third" }]));
  expect(disabled()).toBe(true);
});
