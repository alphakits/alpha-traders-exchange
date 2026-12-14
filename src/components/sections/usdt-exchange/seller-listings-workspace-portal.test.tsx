import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SellerListingsWorkspacePortal, type SellerListingsWorkspacePortalProps } from "./seller-listings-workspace-portal";
import type { MarketplaceListing } from "@/types/alpha-exchange";
import { sellerListingEditChanges } from "@/lib/seller-listing-client";
import type { ListingEditForm } from "./seller-listings-workspace-portal";
import { ISRAELI_BANKS, toggleSelection } from "./usdt-exchange-page";
import { parseIsraeliBankSelection } from "@/lib/israeli-banks";
import { useState } from "react";

vi.mock("./discord-share-action", () => ({ DiscordShareAction: () => null }));
afterEach(() => { cleanup(); document.body.replaceChildren(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

const listing = {
  id: "listing-legacy", sellerId: "seller-1", sellerDisplayName: "Seller",
  status: "active", approvalStatus: "approved", availableAmount: "2011.285267",
  maximumTrade: "7,000", minimumTrade: "600", price: "3.30", currency: "ILS", network: "TRC20",
  paymentMethods: ["Face-to-Face (Meet in Person)"], paymentMethod: "Face-to-Face (Meet in Person)",
  createdAt: "2026-09-21T12:00:00Z", updatedAt: "2026-09-21T12:00:00Z",
} as MarketplaceListing;

function createProps(isMobileViewport: boolean): SellerListingsWorkspacePortalProps {
  const target = document.createElement("div");
  document.body.append(target);
  return {
    isAr: false, locale: "en", isMobileViewport, isWorkspaceWidgetsLoading: false,
    listingEditSelectedMethods: [], listingEditSelectedBanks: [],
    editingListingId: null, listingActionKey: null, sellerDashboardListingsTarget: target,
    myListings: [listing], sortedDashboardListings: [listing], sellerRequests: [], sellerBankAccounts: [],
    sellerListingsExpanded: true, sellerExpandedListingId: listing.id, sellerWorkspaceMessage: null,
    isListingActionBusy: () => false, discordSharing: null, discordShareActionKey: null,
    shortListingRef: () => "L-94", formatIls: (value: number) => `₪${value}`, toNumber: (value: unknown) => Number(String(value).replaceAll(",", "")),
    listingStatusLabel: String, paymentMethodLabel: String,
    normalizePaymentMethodList: (methods?: string[]) => methods ?? [],
    setSellerListingsExpanded: vi.fn(), setSellerExpandedListingId: vi.fn(),
    setEditingListingId: vi.fn(), setListingEditForm: vi.fn(), setListingEditOriginal: vi.fn(),
    handleSellerListingStatus: vi.fn(), handleSellerListingDelete: vi.fn(), handleSellerListingRenew: vi.fn(),
    handleSellerListingDuplicate: vi.fn(), handleDiscordListingShare: vi.fn(),
  } as unknown as SellerListingsWorkspacePortalProps;
}

describe("seller listing controls", () => {
  it.each([["0", "200"], ["120", "200"], ["625.000001", "625.000001"]])("opens a %s minimum for editing at %s", (minimumTrade, expected) => {
    const props = createProps(false);
    const current = { ...listing, minimumTrade };
    render(<SellerListingsWorkspacePortal {...props} myListings={[current]} sortedDashboardListings={[current]} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(props.setListingEditForm).toHaveBeenCalledWith(expect.objectContaining({ minimumTrade: expected }));
  });

  it("adds a third accepted bank and lets the seller replace that choice", () => {
    const props = createProps(true);
    function Editor() {
      const [form, setForm] = useState({ availableAmount: "500", maximumTrade: "500", minimumTrade: "200",
        price: "3.20", currency: "ILS", network: "TRC20" as const, paymentMethods: ["Bank Transfer"],
        bankAccountId: "account", bankName: "Bank Leumi, Bank Hapoalim", sellerDescription: "", changeReason: "", changeExplanation: "" });
      return <SellerListingsWorkspacePortal {...props} editingListingId={listing.id} listingEditForm={form}
        setListingEditForm={setForm as SellerListingsWorkspacePortalProps["setListingEditForm"]}
        listingEditRequiresBank listingEditRequiresBankAccount listingEditSelectedMethods={["Bank Transfer"]}
        listingEditSelectedBanks={parseIsraeliBankSelection(form.bankName)} ISRAELI_BANKS={ISRAELI_BANKS}
        toggleSelection={toggleSelection} renderBankLogo={() => <span />} normalizeDecimalInput={String} paymentMethodEmoji={() => ""} />;
    }
    render(<Editor />);
    const discount = screen.getByRole("button", { name: /Discount/ });
    const yahav = screen.getByRole("button", { name: /Yahav/ }) as HTMLButtonElement;
    fireEvent.click(discount);
    expect(discount.getAttribute("aria-pressed")).toBe("true");
    expect(yahav.disabled).toBe(true);
    fireEvent.click(discount);
    fireEvent.click(yahav);
    expect(yahav.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("Bank Leumi, Bank Hapoalim, Yahav", { exact: false })).toBeTruthy();
  });
  it.each([true, false])("updates the full-balance maximum through cleared and typed quantity edits (mobile=%s)", (mobile) => {
    const props = createProps(mobile);
    function Editor() {
      const [form, setForm] = useState({ availableAmount: "500", maximumTrade: "500", minimumTrade: "200",
        price: "3.20", currency: "ILS", network: "TRC20" as const, paymentMethods: ["Face-to-Face (Meet in Person)"],
        bankAccountId: "", bankName: "", sellerDescription: "", changeReason: "", changeExplanation: "" });
      return <SellerListingsWorkspacePortal {...props} editingListingId={listing.id} listingEditForm={form}
        setListingEditForm={setForm as SellerListingsWorkspacePortalProps["setListingEditForm"]}
        listingEditSelectedMethods={["Face-to-Face (Meet in Person)"]} listingEditSelectedBanks={[]}
        normalizeDecimalInput={String} paymentMethodEmoji={() => ""} />;
    }
    render(<Editor />);
    const amount = screen.getByPlaceholderText("Available Amount");
    const maximum = screen.getByPlaceholderText("Maximum Trade") as HTMLInputElement;
    for (const value of ["", "2", "20", "200", "2000"]) fireEvent.change(amount, { target: { value } });
    expect(maximum.value).toBe("2,000");
    fireEvent.change(amount, { target: { value: "50,000.120000" } });
    expect((amount as HTMLInputElement).value).toBe("50,000.120000");
    expect(maximum.value).toBe("50,000.120000");
    fireEvent.change(maximum, { target: { value: "700" } });
    for (const value of ["", "7", "70", "700", "7000"]) fireEvent.change(amount, { target: { value } });
    expect(maximum.value).toBe("700");
    const minimum = screen.getByPlaceholderText("Minimum Trade") as HTMLInputElement;
    expect(minimum.value).toBe("200");
    fireEvent.change(minimum, { target: { value: "199.999999" } });
    expect(document.getElementById("edit-minimum-help")?.textContent).toContain("Set the minimum trade to 200 USDT or more.");
    expect((minimum.form!.querySelector('button[type="submit"]') as HTMLButtonElement).disabled).toBe(true);
    expect(fireEvent.submit(minimum.form!)).toBe(false);
  });
  it.each([true, false])("opens management and prepares valid partial-sale edit limits (mobile=%s)", (mobile) => {
    const props = createProps(mobile);
    render(<SellerListingsWorkspacePortal {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Manage Listings" }));
    expect(props.setSellerListingsExpanded).toHaveBeenCalledWith(true);
    expect(props.setSellerExpandedListingId).toHaveBeenCalledWith(listing.id);
    expect(screen.getByText("2,011 USDT")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(props.setListingEditForm).toHaveBeenCalledWith(expect.objectContaining({
      availableAmount: "2011.285267", maximumTrade: "2011.285267",
    }));
    expect(props.setListingEditOriginal).toHaveBeenCalledWith(expect.objectContaining({ maximumTrade: "2011.285267" }));
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    expect(props.handleSellerListingStatus).toHaveBeenCalledWith(listing, "paused");
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(props.handleSellerListingDelete).toHaveBeenCalledWith(listing);
  });

  it.each([true, false])("reveals pause responses and repeated errors in the listing workspace (mobile=%s)", (mobile) => {
    vi.useFakeTimers();
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => window.setTimeout(() => callback(0), 16));
    vi.stubGlobal("cancelAnimationFrame", (id: number) => window.clearTimeout(id));
    vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{ top: 200, height: 40 }] as unknown as DOMRectList);
    const scroll = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: scroll });
    const props = createProps(mobile);
    const view = render(<SellerListingsWorkspacePortal {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    expect(props.handleSellerListingStatus).toHaveBeenCalledWith(listing, "paused");
    view.rerender(<SellerListingsWorkspacePortal {...props} sellerWorkspaceMessage="Listing paused." sellerWorkspaceMessageFeedbackKey={1} />);
    act(() => vi.advanceTimersByTime(20));
    expect(document.activeElement).toBe(screen.getByRole("status"));
    expect(scroll).toHaveBeenCalledOnce();
    view.rerender(<SellerListingsWorkspacePortal {...props} sellerWorkspaceMessage="Unable to update listing." sellerWorkspaceMessageFeedbackKey={2} />);
    act(() => vi.advanceTimersByTime(20));
    view.rerender(<SellerListingsWorkspacePortal {...props} sellerWorkspaceMessage="Unable to update listing." sellerWorkspaceMessageFeedbackKey={3} />);
    act(() => vi.advanceTimersByTime(20));
    expect(scroll).toHaveBeenCalledTimes(3);
    expect(document.activeElement?.textContent).toContain("Unable to update listing.");
  });

  it("shows mutation failures inside the Arabic listing workspace without claiming success", () => {
    const props = createProps(true);
    render(<SellerListingsWorkspacePortal {...props} isAr locale="ar" sellerWorkspaceMessage="تعذّر تحديث العرض الآن. حاول مرة أخرى." />);
    expect(screen.getByRole("status").textContent).toContain("تعذّر تحديث العرض");
    expect(screen.queryByText("تم تحديث مساحة عمل البائع بنجاح.")).toBeNull();
  });
  it.each([
    [false, false, "in_trade"], [true, false, "matched"], [false, true, "in_trade"], [true, true, "matched"],
  ] as const)("explains locked actions and opens the linked room (mobile=%s, Arabic=%s, status=%s)", (mobile, isAr, status) => {
    const props = createProps(mobile);
    const locked = { ...listing, status, activeTradeRequestId: "trade-active/one" };
    render(<SellerListingsWorkspacePortal {...props} isAr={isAr} locale={isAr ? "ar" : "en"} myListings={[locked]} sortedDashboardListings={[locked]} />);
    for (const name of isAr ? ["تعديل", "تجديد", "حذف"] : ["Edit", "Renew", "Delete"]) {
      const button = screen.getByRole("button", { name }) as HTMLButtonElement;
      expect(button.disabled).toBe(true);
      fireEvent.click(button);
    }
    expect(props.handleSellerListingDelete).not.toHaveBeenCalled();
    expect(props.handleSellerListingRenew).not.toHaveBeenCalled();
    expect(props.setEditingListingId).not.toHaveBeenCalled();
    expect(screen.getByRole("link", { name: isAr ? "فتح غرفة التداول" : "Open trade room" }).getAttribute("href"))
      .toBe(`/${isAr ? "ar" : "en"}/trade-room/trade-active%2Fone`);
  });

  it.each([false, true])("offers Renew instead of an invalid Resume for an expired paused listing (Arabic=%s)", isAr => {
    const props = createProps(false);
    const expired = { ...listing, status: "paused" as const, expiresAt: "2020-01-01T00:00:00Z" };
    render(<SellerListingsWorkspacePortal {...props} isAr={isAr} locale={isAr ? "ar" : "en"} myListings={[expired]} sortedDashboardListings={[expired]} />);
    expect(screen.queryByRole("button", { name: isAr ? "استئناف" : "Resume" })).toBeNull();
    const renew = screen.getByRole("button", { name: isAr ? "تجديد" : "Renew" }) as HTMLButtonElement;
    expect(renew.disabled).toBe(false);
    fireEvent.click(renew);
    expect(props.handleSellerListingRenew).toHaveBeenCalledWith(expired);
  });

  it("includes the displayed legacy bank repair while leaving unchanged money terms out of edits", () => {
    const props = createProps(false);
    const bankListing = { ...listing, paymentMethods: ["Bank Transfer"], paymentMethod: "Bank Transfer", bankName: "Bank Leumi", bankAccountId: undefined };
    const bank = { id: "default-hapoalim", bankName: "Bank Hapoalim", isDefault: true } as SellerListingsWorkspacePortalProps["sellerBankAccounts"][number];
    render(<SellerListingsWorkspacePortal {...props} myListings={[bankListing]} sortedDashboardListings={[bankListing]} sellerBankAccounts={[bank]} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const original = vi.mocked(props.setListingEditOriginal).mock.calls[0][0] as ListingEditForm;
    const form = vi.mocked(props.setListingEditForm).mock.calls[0][0] as ListingEditForm;
    const changes = sellerListingEditChanges(original, { ...form, sellerDescription: "Updated bank listing" });
    expect(changes).toMatchObject({ bankAccountId: "default-hapoalim", sellerDescription: "Updated bank listing" });
    expect(changes.bankName).toContain("Bank Hapoalim");
    expect(changes).not.toHaveProperty("price");
    expect(changes).not.toHaveProperty("currency");
    expect(changes).not.toHaveProperty("availableAmount");
  });

});
