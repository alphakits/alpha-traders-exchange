import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AnchorHTMLAttributes } from "react";
import type { MarketplaceListing, PremiumSellerProfileData } from "@/types/alpha-exchange";
import { publicAccountId } from "@/lib/public-account-identity";
import { currencyText } from "@/components/ui/currency-text";

vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, locale, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; locale?: string }) => { void locale; return <a href={href} {...props} />; },
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("@/lib/user-presence-client", () => ({ useLiveUserPresence: () => ({ onlineStatus: "offline" }), useLivePresenceMap: () => ({}) }));

import { ListingCard } from "../usdt-exchange/usdt-exchange-page";
import { PremiumSellerProfilePage } from "./premium-seller-profile-page";

const id = publicAccountId({ id: "identity-seller" });
const label = `${id} (Private Seller)`;
const profile: PremiumSellerProfileData = {
  sellerId: "identity-seller", sellerLevel: "gold", publicVolumeRange: "",
  profile: { sellerId: "identity-seller", sellerName: label, profilePhotoUrl: "", memberSince: "2025-04-01", languages: [], preferredNetworks: ["TRC20"], bio: "", onlineStatus: "offline", availabilityStatus: "available", isOwner: false, isEmailVerified: true },
  trustScore: 96, completedTrades: 28, averageRating: 0, responseTimeMinutes: 4, completionRate: 98,
  repeatBuyersPercent: 30, totalReviews: 0, yearsOnPlatform: 1.5, badges: [], promotionHistory: [], achievements: [], prestigeVolumePublicLabel: "", hallOfFameEligible: false, latestReviews: [], recentActivity: [],
};
afterEach(cleanup);
describe("actual owner identity surfaces", () => {
  it.each(["en", "ar"] as const)("shows matching starter and measured facts on the card and profile (%s)", locale => {
    const isAr = locale === "ar";
    for (const sample of [
      { rating: 0, totalReviews: 0, responseTimeMinutes: 0, responseSampleCount: 0, alphaScore: { value: 80, starter: true } },
      { rating: 2, totalReviews: 1, responseTimeMinutes: 22, responseSampleCount: 1, alphaScore: { value: 40, starter: false } },
    ]) {
      const starter = sample.totalReviews === 0;
      const response = isAr ? (starter ? "جديد" : "أكثر من 10 دقائق") : (starter ? "New" : "10+ min");
      const listing = { id: "metric-listing", sellerId: profile.sellerId, sellerDisplayName: id, status: "active", availableAmount: "500",
        price: "3.20", currency: "ILS", network: "TRC20", paymentMethod: "Bank Transfer", minimumTrade: "10", maximumTrade: "500",
        sellerReputation: { ...sample, level: "gold" }, sellerProfile: profile.profile } as MarketplaceListing;
      const card = render(<ListingCard listing={listing} isAr={isAr} marketPricePerUsdt={3.2} isOwnerListing={false} isOwnListing={false}
        isBuying={false} onOpen={vi.fn()} onManageListing={vi.fn()} />);
      const stats = card.container.querySelector(".compact-listing__stats")!.textContent;
      expect(card.container.querySelectorAll(".listing-stat-value")).toHaveLength(4);
      expect(card.container.querySelector(".listing-rating-star--reviewed") !== null).toBe(!starter);
      expect(card.container.querySelector(".listing-rating-star__shine") !== null).toBe(!starter);
      if (isAr && !starter) expect(stats).toContain("10+ د");
      expect(stats).toContain(response);
      expect(stats).toContain(starter ? "4.0" : "2.00");
      expect(stats).toContain(starter ? (isAr ? "تقييم مبدئي" : "Starter rating") : (isAr ? "تقييم واحد" : "1 review"));
      expect(stats).toContain(`${sample.alphaScore.value}/100`);
      card.unmount();
      const page = render(<PremiumSellerProfilePage locale={locale} data={{
        profile: { ...profile, ...sample, averageRating: sample.rating }, sellerListings: [], similarSellers: [],
      }} />);
      expect(page.container.textContent).toContain(response);
      expect(page.container.textContent).toContain(`${sample.alphaScore.value}/100`);
      expect(page.container.textContent).toContain(starter ? "4.0" : "2.00");
      page.unmount();
    }
  });

  it.each([true, false])("keeps buyer requests and price offers enabled without revealing legacy commission locks (Arabic=%s)", isAr => {
    const listing = { id: "listing-commission", sellerId: "identity-seller", sellerDisplayName: id, status: "active", availableAmount: "500", price: "3.20", currency: "ILS", network: "TRC20", paymentMethod: "Bank Transfer", minimumTrade: "10", maximumTrade: "500", newRequestBlockReason: "commission_due", sellerProfile: profile.profile } as MarketplaceListing;
    const onOpen = vi.fn();
    render(<ListingCard listing={listing} isAr={isAr} marketPricePerUsdt={3.2} isOwnerListing={false} isOwnListing={false} isBuying={false} onOpen={onOpen} onManageListing={vi.fn()} />);
    const buy = screen.getByRole("button", { name: isAr ? /شراء USDT/ : /Buy USDT/ }) as HTMLButtonElement;
    const offer = screen.getByRole("button", { name: isAr ? /تقديم عرض سعر/ : /Make a price offer/ }) as HTMLButtonElement;
    expect(buy.disabled).toBe(false);
    expect(offer.disabled).toBe(false);
    expect(document.body.textContent).not.toMatch(/commission|عمولة/i);
    fireEvent.click(buy);
    fireEvent.click(offer);
    expect(onOpen.mock.calls.map(call => call[1])).toEqual(["listing_price", "buyer_offer"]);
  });
  it.each(["trade_limit", "inventory_reserved"] as const)("keeps the %s buyer restriction enforced", newRequestBlockReason => {
    const listing = { id: "listing-capacity", sellerId: "identity-seller", sellerDisplayName: id, status: "active", availableAmount: "500", price: "3.20", currency: "ILS", network: "TRC20", paymentMethod: "Bank Transfer", minimumTrade: "10", maximumTrade: "500", newRequestBlockReason, sellerProfile: profile.profile } as MarketplaceListing;
    render(<ListingCard listing={listing} isAr={false} marketPricePerUsdt={3.2} isOwnerListing={false} isOwnListing={false} isBuying={false} onOpen={vi.fn()} onManageListing={vi.fn()} />);
    expect((screen.getByRole("button", { name: /Buy USDT/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: /Make a price offer/ }) as HTMLButtonElement).disabled).toBe(true);
  });
  it.each([true, false])("listing card respects private-identity capability %s", canViewPrivateIdentity => {
    const listing = { id: "listing-identity", sellerId: "identity-seller", sellerDisplayName: label, status: "active", availableAmount: "500", price: "3.20", currency: "ILS", network: "TRC20", paymentMethod: "Cash", paymentMethods: ["Cash"], minimumTrade: "10", maximumTrade: "500", sellerReputation: { level: "gold" }, sellerProfile: profile.profile } as MarketplaceListing;
    render(<ListingCard listing={listing} isAr={false} marketPricePerUsdt={3.2} isOwnerListing={false} isOwnListing={false} isBuying={false} canViewPrivateIdentity={canViewPrivateIdentity} onOpen={vi.fn()} onManageListing={vi.fn()} />);
    expect(screen.getByText(id)).toBeTruthy();
    expect(Boolean(screen.queryByText("(Private Seller)"))).toBe(canViewPrivateIdentity);
  });
  it.each([true, false])("seller profile heading respects private-identity capability %s", canViewPrivateIdentity => {
    render(<PremiumSellerProfilePage locale="en" canViewPrivateIdentity={canViewPrivateIdentity} data={{ profile, sellerListings: [], similarSellers: [] }} />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toContain(id);
    expect(screen.getByRole("heading", { level: 1 }).textContent?.includes("Private Seller")).toBe(canViewPrivateIdentity);
  });
});


describe("phone verification badges across seller surfaces", () => {
  it.each([true, false])("shows the saved verification state on cards and profiles (Arabic=%s)", isAr => {
    const sellerProfile = { ...profile.profile, emailVerified: true, isPhoneVerified: true };
    const listing = { id: "verified-listing", sellerId: "identity-seller", sellerDisplayName: id, status: "active", availableAmount: "500", price: "3.20", currency: "ILS", network: "TRC20", paymentMethod: "Cash", minimumTrade: "10", maximumTrade: "500", sellerProfile } as MarketplaceListing;
    const props = { listing, isAr, marketPricePerUsdt: 3.2, isOwnerListing: false, isOwnListing: false, isBuying: false, onOpen: vi.fn(), onManageListing: vi.fn() };
    const view = render(<ListingCard {...props} />);
    expect(screen.getByText(isAr ? "بريد موثّق" : "Verified Email")).toBeTruthy();
    expect(screen.getByText(isAr ? "هاتف موثّق" : "Verified Phone")).toBeTruthy();
    view.rerender(<ListingCard {...props} listing={{ ...listing, sellerProfile: { ...sellerProfile, isPhoneVerified: false } }} />);
    expect(screen.queryByText(isAr ? "هاتف موثّق" : "Verified Phone")).toBeNull();
    // Owner status alone is not proof of phone verification.
    view.rerender(<ListingCard {...props} isOwnerListing listing={{ ...listing, sellerProfile: { ...sellerProfile, isPhoneVerified: false } }} />);
    expect(screen.queryByText(isAr ? "هاتف موثّق" : "Verified Phone")).toBeNull();
    view.unmount();
    const data = { profile: { ...profile, profile: sellerProfile }, sellerListings: [], similarSellers: [] };
    const profileView = render(<PremiumSellerProfilePage locale={isAr ? "ar" : "en"} data={data} />);
    expect(screen.getByText(isAr ? "هاتف موثّق" : "Verified Phone")).toBeTruthy();
    profileView.rerender(<PremiumSellerProfilePage locale={isAr ? "ar" : "en"} data={{ ...data, profile: { ...data.profile, profile: { ...sellerProfile, isPhoneVerified: false } } }} />);
    expect(screen.queryByText(isAr ? "هاتف موثّق" : "Verified Phone")).toBeNull();
  });
});

describe("marketplace listing numbers excluded from global amount formatting", () => {
  it.each([
    ["0.99", "0", "500"], ["199.999999", "0", "500"], ["500", "0", "199.999999"],
    ["499.999999", "500", "1000"], ["900", "500", "499.999999"],
  ])("hides unfillable inventory %s with limits %s to %s", (availableAmount, minimumTrade, maximumTrade) => {
    const listing = { id: "unavailable", sellerId: profile.sellerId, sellerDisplayName: id, status: "active",
      availableAmount, minimumTrade, maximumTrade, price: "3.20", currency: "ILS", network: "TRC20",
      paymentMethod: "Bank Transfer", sellerProfile: profile.profile } as MarketplaceListing;
    const view = render(<ListingCard listing={listing} isAr={false} marketPricePerUsdt={3.2}
      isOwnerListing={false} isOwnListing={false} isBuying={false} onOpen={vi.fn()} onManageListing={vi.fn()} />);
    expect(view.container.childElementCount).toBe(0);
  });

  const samples = [
    { currency: "ILS", amount: "200", shownAmount: "200", price: "3.10", shownPrice: "3.10", minimum: "0", maximum: "700", shownLimits: "200 – 200 USDT", quote: 3.1, shownQuote: "3.10000" },
    { currency: "ILS", amount: "17119.933939", shownAmount: "17,119", price: "3.27648", shownPrice: "3.28", minimum: "300.123456", maximum: "15000.933939", shownLimits: "300.123456 – 15,000.933939 USDT", quote: 3.12345, shownQuote: "3.12345" },
    { currency: "USD", amount: "5000.999999", shownAmount: "5,000", price: "1.01234", shownPrice: "1.01", minimum: "0.000001", maximum: "5000.999999", shownLimits: "200 – 5,000.999999 USDT", quote: 3.32109, shownQuote: null },
    { currency: "ILS", amount: "200.99", shownAmount: "200", price: "2.50", shownPrice: "2.50", minimum: "0.000001", maximum: "200.99", shownLimits: "200 – 200.99 USDT", quote: 3.1, shownQuote: "3.10000" },
  ];
  it.each(samples)("retains the baseline number text and markup for $amount $currency inventory", sample => {
    for (const isAr of [false, true]) for (const desktopLayout of [false, true]) {
      const listing = { id: "preserved-number-listing", sellerId: profile.sellerId, sellerDisplayName: id, status: "active",
        availableAmount: sample.amount, price: sample.price, currency: sample.currency, network: "TRC20", paymentMethod: "Bank Transfer",
        minimumTrade: sample.minimum, maximumTrade: sample.maximum, sellerProfile: profile.profile,
        sellerReputation: { level: "gold", completedTrades: 12345, totalReviews: 0, rating: 0 },
      } as MarketplaceListing;
      const view = render(<><ListingCard listing={listing} isAr={isAr} desktopLayout={desktopLayout} marketPricePerUsdt={sample.quote}
        isOwnerListing={false} isOwnListing={false} isBuying={false} onOpen={vi.fn()} onManageListing={vi.fn()} />
        <p data-testid="ordinary-amount">{currencyText("17119.933939 USDT")}</p></>);
      const card = view.container.querySelector("#listing-preserved-number-listing")!;
      expect(card.hasAttribute("data-preserve-number-format")).toBe(true);
      expect(card.querySelector(".seller-asset-usdt-value")?.innerHTML).toBe('<span class="currency-money">' + sample.shownAmount + "</span>");
      expect(card.querySelector(".seller-price-value")?.textContent?.trim()).toBe(sample.shownPrice);
      const limits = card.querySelector(".listing-trade-limits");
      expect(limits?.textContent).toContain(sample.shownLimits);
      expect(limits?.closest("details")).toBeNull();
      expect(card.querySelectorAll(".listing-stat-value")[1]?.textContent).toBe("12,345");
      if (sample.shownQuote === null) expect(card.querySelector(".compact-listing__market-price")).toBeNull();
      else expect(card.querySelector(".compact-listing__market-price")?.innerHTML).toBe('<span class="currency-money">' + sample.shownQuote + "</span>");
      expect(screen.getByTestId("ordinary-amount").textContent).toBe("17,119.93 USDT");
      view.unmount();
    }
  });
  it.each(["en", "ar"] as const)("retains baseline amount and raw quote on the seller profile listing card (%s)", locale => {
    const listing = { id: "preserved-profile-listing", sellerId: profile.sellerId, sellerDisplayName: id, status: "active",
      availableAmount: "17119.933939", price: "3.27648", currency: "ILS", network: "TRC20", paymentMethod: "Bank Transfer",
      minimumTrade: "100.123456", maximumTrade: "15000.933939", sellerProfile: profile.profile,
    } as MarketplaceListing;
    const view = render(<PremiumSellerProfilePage locale={locale} data={{ profile, sellerListings: [listing], similarSellers: [] }} />);
    const card = view.container.querySelector("#seller-active-listings [data-preserve-number-format]");
    expect(card?.textContent).toContain("3.27648 ILS / USDT");
    expect(card?.textContent).toContain("17,119 USDT");
    expect(card?.querySelector(".listing-trade-limits")?.textContent).toContain("200 – 15,000.933939 USDT");
    expect(card?.textContent).not.toContain("17,119.00 USDT");
  });
});
