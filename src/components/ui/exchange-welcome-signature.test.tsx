import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Link from "next/link";
import { deriveBuyerRankSummary } from "@/lib/buyer-rank";
import { getSellerPrestigeProgress, resolveSellerPrestigeRank } from "@/lib/seller-prestige";
import { ExchangeWelcomeSignature, type SellerWelcomeSummary } from "./exchange-welcome-signature";

afterEach(cleanup);

const buyerFor = (volume = 32_500) => deriveBuyerRankSummary({
  lifetimeCompletedVolumeUsdt: volume, completedTrades: 8, activeTrades: 1, reviewsGiven: 8,
});

function sellerFor(volume = 37_010): SellerWelcomeSummary {
  const progress = getSellerPrestigeProgress(volume);
  return {
    sellerLevel: resolveSellerPrestigeRank(volume), nextLevel: progress.nextRank,
    progressToNextLevelPercent: progress.progressPercent,
    amountToNextLevelUsdt: progress.remainingUsdt, lifetimeCompletedVolumeUsdt: volume,
    completedTrades: 8, averageRating: 5, totalReviews: 8,
  };
}

function leafContaining(container: HTMLElement, text: string): HTMLElement {
  const element = Array.from(container.querySelectorAll<HTMLElement>("*")).find(candidate =>
    candidate.textContent?.includes(text)
    && !Array.from(candidate.children).some(child => child.textContent?.includes(text)),
  );
  expect(element, "Expected rendered value: " + text).toBeTruthy();
  return element!;
}

function renderRole(role: "buyer" | "approved_seller", volume: number) {
  return role === "buyer"
    ? render(<ExchangeWelcomeSignature role="buyer" locale="en" name="Example buyer" summary={buyerFor(volume)} />)
    : render(<ExchangeWelcomeSignature role="approved_seller" locale="en" name="Example seller" summary={sellerFor(volume)} />);
}

describe("exchange welcome signature behavior", () => {
  it.each(["buyer", "approved_seller"] as const)("keeps %s totals visible while only the rank ladder is collapsed", role => {
    const volume = role === "buyer" ? 32_500 : 37_010;
    const { container } = renderRole(role, volume);
    const total = leafContaining(container, volume.toLocaleString("en-US"));
    expect(total.closest("details")).toBeNull();
    expect(total.closest("[hidden]")).toBeNull();
    const details = container.querySelector("details");
    expect(details).toBeTruthy();
    expect(details!.open).toBe(false);
    expect(container.querySelector("[role='progressbar']")?.closest("details")).toBeNull();
    fireEvent.click(details!.querySelector("summary")!);
    expect(details!.open).toBe(true);
    expect(total.textContent).toContain(volume.toLocaleString("en-US"));
    fireEvent.click(details!.querySelector("summary")!);
    expect(details!.open).toBe(false);
  });

  it("preserves supplied seller navigation and invokes its actions exactly once", () => {
    const createListing = vi.fn();
    const activeTrades = vi.fn();
    const actions = <div data-testid="seller-actions">
      <button type="button" onClick={createListing}>Create Listing</button>
      <button type="button" onClick={activeTrades}>Active Trades</button>
      <Link href="/usdt-exchange/requests?scope=available">Buy Requests</Link>
    </div>;
    render(<ExchangeWelcomeSignature role="approved_seller" locale="en" name="Example seller"
      summary={sellerFor()} actions={actions}
      identity={<Link href="/profile">AT-422414</Link>} workspace={<p>Existing workspace content</p>} />);
    const supplied = within(screen.getByTestId("seller-actions"));
    fireEvent.click(supplied.getByRole("button", { name: "Create Listing" }));
    fireEvent.click(supplied.getByRole("button", { name: "Active Trades" }));
    expect(createListing).toHaveBeenCalledTimes(1);
    expect(activeTrades).toHaveBeenCalledTimes(1);
    expect(supplied.getByRole("link", { name: "Buy Requests" }).getAttribute("href")).toBe("/usdt-exchange/requests?scope=available");
    expect(screen.getByRole("link", { name: "AT-422414" }).getAttribute("href")).toBe("/profile");
    expect(screen.getByText("Existing workspace content")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Browse Marketplace" })).toBeNull();
  });

  it("keeps buyer actions distinct and routes the active-trade count through the supplied handler", () => {
    const browse = vi.fn();
    const requests = vi.fn();
    const active = vi.fn();
    render(<ExchangeWelcomeSignature role="buyer" locale="en" name="Example buyer" summary={buyerFor()} onActiveTrades={active}
      actions={<div data-testid="buyer-actions">
        <button type="button" onClick={browse}>Browse Marketplace</button>
        <button type="button" onClick={requests}>My Trade Requests</button>
        <Link href="/usdt-exchange/requests?scope=mine">Buy Requests</Link>
      </div>} />);
    const supplied = within(screen.getByTestId("buyer-actions"));
    fireEvent.click(supplied.getByRole("button", { name: "Browse Marketplace" }));
    fireEvent.click(supplied.getByRole("button", { name: "My Trade Requests" }));
    const activeButton = screen.getAllByRole("button").find(button => !button.closest("[data-testid='buyer-actions']"));
    expect(activeButton).toBeTruthy();
    fireEvent.click(activeButton!);
    expect(active).toHaveBeenCalledTimes(1);
    expect(browse).toHaveBeenCalledTimes(1);
    expect(requests).toHaveBeenCalledTimes(1);
    expect(supplied.getByRole("link", { name: "Buy Requests" }).getAttribute("href")).toBe("/usdt-exchange/requests?scope=mine");
    expect(screen.queryByRole("button", { name: "Create Listing" })).toBeNull();
    expect(screen.queryByText(/approved buyer|approved seller/i)).toBeNull();
  });

  it.each([
    { locale: "en" as const, activeTrades: 0, label: "Open active trades: 0" },
    { locale: "en" as const, activeTrades: 1_234, label: "Open active trades: 1,234" },
    { locale: "ar" as const, activeTrades: 0, label: "فتح الصفقات النشطة: 0" },
    { locale: "ar" as const, activeTrades: 1_234, label: "فتح الصفقات النشطة: 1,234" },
  ])("announces the visible active-trade count in $locale for $activeTrades trades", ({ locale, activeTrades, label }) => {
    const active = vi.fn();
    render(<ExchangeWelcomeSignature role="buyer" locale={locale} name="Example buyer"
      summary={{ ...buyerFor(), activeTrades }} onActiveTrades={active} />);
    const control = screen.getByRole("button", { name: label });
    expect(within(control).getByText(activeTrades.toLocaleString("en-US"))).toBeTruthy();
    fireEvent.click(control);
    expect(active).toHaveBeenCalledTimes(1);
  });

  it("does not create an inert active-trade button or invent hidden role actions", () => {
    render(<ExchangeWelcomeSignature role="buyer" locale="en" name="Example buyer" summary={buyerFor()} />);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(screen.queryByRole("link", { name: "Buy Requests" })).toBeNull();
    expect(screen.queryByText("Create Listing")).toBeNull();
  });

  it.each(["buyer", "approved_seller"] as const)("keeps %s loading and failed reads neutral instead of inventing rank or volume", role => {
    const props = { locale: "en" as const, name: "Example account" };
    const { container, rerender } = render(<ExchangeWelcomeSignature {...props} role={role} summary={null} />);
    expect(screen.getByRole("status").getAttribute("aria-busy")).toBe("true");
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(container.textContent).not.toMatch(/Bronze (Buyer|Seller)/);
    expect(container.textContent).not.toContain("0 USDT");
    rerender(<ExchangeWelcomeSignature {...props} role={role} summary={null} error />);
    expect(screen.getByRole("status").getAttribute("aria-busy")).toBe("false");
    expect(screen.getByRole("status").textContent).toMatch(/could not|unable|unavailable/i);
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(container.textContent).not.toContain("0 USDT");
  });

  it.each(["buyer", "approved_seller"] as const)("retains %s totals with an explicit stale-data message", role => {
    const { container } = role === "buyer"
      ? render(<ExchangeWelcomeSignature role="buyer" locale="en" name="Example buyer" summary={buyerFor()} error />)
      : render(<ExchangeWelcomeSignature role="approved_seller" locale="en" name="Example seller" summary={sellerFor()} error />);
    expect(container.textContent).toContain(role === "buyer" ? "32,500" : "37,010");
    expect(screen.getByRole("status").textContent).toMatch(/last loaded/i);
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe(role === "buyer" ? "50" : "63");
  });

  it.each(["buyer", "approved_seller"] as const)("rounds %s display amounts while exact rank progress stays below promotion", role => {
    const { container } = renderRole(role, 14_999.999999);
    expect(container.textContent).toContain("15,000.00");
    expect(container.textContent).toContain("0.00 USDT");
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("99");
    expect(container.textContent).toContain(role === "buyer" ? "Bronze Buyer" : "Bronze Seller");
  });

  it.each(["buyer", "approved_seller"] as const)("shows %s top tier without inventing a next rank", role => {
    const { container } = renderRole(role, 500_000);
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("100");
    expect(container.textContent).toMatch(/top tier/i);
    expect(container.textContent).not.toMatch(/next rank/i);
    expect(leafContaining(container, "500,000").closest("details")).toBeNull();
  });

  it("renders Arabic and a long private account name without losing bidi isolation or precision", () => {
    const name = "آدم عبد الرحمن محمود أحمد يوسف خالد";
    const { container } = render(<ExchangeWelcomeSignature role="buyer" locale="ar" name={name}
      summary={buyerFor()} identity={<Link href="/profile"><bdi dir="ltr">AT-104286</bdi></Link>} />);
    expect(container.querySelector("[dir='rtl']")).toBeTruthy();
    const renderedName = leafContaining(container, name);
    expect(renderedName.closest("bdi")).toBeTruthy();
    expect(renderedName.closest("bdi")?.getAttribute("dir")).toBe("auto");
    expect(screen.getByRole("link", { name: "AT-104286" })).toBeTruthy();
    expect(container.textContent).toContain("32,500");
    expect(container.textContent).toContain("17,500");
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("50");
  });

  it("removes the prior rendered account values as soon as its summary is cleared", () => {
    const { container, rerender } = render(<ExchangeWelcomeSignature role="buyer" locale="en"
      name="First account" summary={buyerFor()} />);
    expect(container.textContent).toContain("32,500");
    rerender(<ExchangeWelcomeSignature role="buyer" locale="en" name="Second account" summary={null} />);
    expect(container.textContent).not.toContain("32,500");
    expect(container.textContent).not.toContain("First account");
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(screen.getByRole("status").getAttribute("aria-busy")).toBe("true");
  });


  it.each(["en", "ar"] as const)("shows the reported amounts in green fixed decimals for %s without mutating totals", locale => {
    const summary = buyerFor(17_119.933939);
    const before = JSON.stringify(summary);
    const { container } = render(<ExchangeWelcomeSignature role="buyer" locale={locale} name="Example account" summary={summary} />);
    const total = container.querySelector(".exchange-welcome-signature__value.currency-money");
    expect(total?.textContent).toBe("17,119.93");
    expect(total?.getAttribute("dir")).toBe("ltr");
    const remaining = container.querySelector(".exchange-welcome-signature__remaining .currency-money");
    expect(remaining?.textContent).toBe("32,880.07 USDT");
    expect(container.textContent).toContain(locale === "ar" ? "8 عمليات شراء مكتملة" : "8 completed purchases");
    expect(JSON.stringify(summary)).toBe(before);
    expect(container.textContent).not.toContain("17,119.933939");
  });
});
