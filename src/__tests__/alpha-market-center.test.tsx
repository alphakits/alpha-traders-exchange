import React from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AlphaMarketCenterView } from "@/components/market/alpha-market-center";
import { LiveMarketCards } from "@/components/market/live-market-cards";
import type { MarketSnapshot } from "@/types/market";

vi.mock("next/dynamic", () => ({
  default: () => () => null,
}));

vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, href, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...props}>{children}</a>
  ),
}));

const snapshot: MarketSnapshot = {
  status: "live",
  updatedAt: new Date().toISOString(),
  stale: false,
  unavailablePairs: [],
  pairs: {
    ethUsdt: { key: "ethUsdt", label: "ETH/USDT", price: 3200, changePercent: 1, source: "test" },
    btcUsdt: { key: "btcUsdt", label: "BTC/USDT", price: 100000, changePercent: 2, source: "test" },
    usdtIls: { key: "usdtIls", label: "USDT/ILS", price: 3.64123, changePercent: 0, source: "WISE:USDILS", quoteStatus: "live", quotedAt: new Date().toISOString(), validUntil: new Date(Date.now() + 60_000).toISOString() },
  },
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it.each(["en", "ar"] as const)("shows distinct five-decimal marketplace reference quotes in %s", locale => {
  const withRate = (price: number): MarketSnapshot => ({
    ...snapshot,
    pairs: { ...snapshot.pairs, usdtIls: { ...snapshot.pairs.usdtIls, price } },
  });
  const { rerender } = render(<LiveMarketCards locale={locale} snapshot={withRate(3.29510)} />);
  const reference = within(screen.getByRole("article", { name: "USD / ILS reference" }));
  expect(reference.getByText("₪3.29510")).toBeTruthy();
  rerender(<LiveMarketCards locale={locale} snapshot={withRate(3.29560)} />);
  expect(reference.getByText("₪3.29560")).toBeTruthy();
  expect(reference.queryByText("₪3.29510")).toBeNull();
});

describe("AlphaMarketCenterView", () => {
  it.each(["en", "ar"] as const)("hides unavailable and legacy default prices and their changes in %s", locale => {
    const unavailable: MarketSnapshot = {
      ...snapshot, status: "degraded", stale: true, unavailablePairs: ["btcUsdt", "ethUsdt"],
      pairs: {
        ...snapshot.pairs,
        btcUsdt: { ...snapshot.pairs.btcUsdt, source: "fallback:default" },
        ethUsdt: { ...snapshot.pairs.ethUsdt, quoteStatus: "unavailable", source: "unavailable", price: 0 },
      },
    };
    const { container } = render(<AlphaMarketCenterView locale={locale} snapshot={unavailable} isLoading={false} error={null} />);
    expect(screen.getByText("₪3.64123")).toBeTruthy();
    expect(container.textContent).not.toMatch(/\$100,000|\$0\.00|▲[12]\.00%|fallback:default|Using last known price/);
    expect(screen.getAllByText(locale === "ar" ? "السعر غير متاح" : "Price unavailable")).toHaveLength(2);
  });

  it.each(["en", "ar"] as const)("explains a valid FX closure without an outage warning in %s", (locale) => {
    const closed: MarketSnapshot = {
      ...snapshot, status: "degraded",
      pairs: { ...snapshot.pairs, usdtIls: { ...snapshot.pairs.usdtIls, quoteStatus: "closed" } },
    };
    const { rerender } = render(<AlphaMarketCenterView locale={locale} snapshot={closed} isLoading={false} error={null} />);
    const closure = locale === "ar"
      ? "سوق USD/ILS مغلق. يظهر آخر سعر إغلاق صالح؛ وتستمر تحديثات BTC وETH."
      : "USD/ILS market closed. Showing the valid last close; BTC and ETH continue updating.";
    const outage = locale === "ar" ? "السوق غير متاح مؤقتًا" : "Market temporarily unavailable.";
    expect(screen.getByText((_, node) => node?.tagName === "P" && node.textContent === closure)).toBeTruthy();
    expect(screen.queryByText(outage)).toBeNull();
    rerender(<AlphaMarketCenterView locale={locale} snapshot={{ ...closed, unavailablePairs: ["btcUsdt"] }} isLoading={false} error={null} />);
    expect(screen.queryByText((_, node) => node?.tagName === "P" && node.textContent === closure)).toBeNull();
    expect(screen.getByText(outage)).toBeTruthy();
  });

  it.each(["en", "ar"] as const)("never labels a failed or stale %s feed as live", (locale) => {
    const props = { locale, isLoading: false, error: "Market feed unavailable" };
    const { rerender } = render(<AlphaMarketCenterView {...props} snapshot={snapshot} />);
    const delayed = locale === "ar" ? "تحديث متأخر" : "Delayed update";
    const live = locale === "ar" ? "مباشر" : "LIVE";
    expect(screen.queryByText(live, { exact: true })).toBeNull();
    expect(screen.getAllByText(delayed, { exact: true })).toHaveLength(2);
    expect(screen.getByText("$100,000.00")).toBeTruthy();
    rerender(<AlphaMarketCenterView {...props} error={null} snapshot={{ ...snapshot, stale: true }} />);
    expect(screen.queryByText(live, { exact: true })).toBeNull();
    expect(screen.getAllByText(delayed, { exact: true })).toHaveLength(2);
    rerender(<AlphaMarketCenterView {...props} error={null} snapshot={snapshot} />);
    expect(screen.getAllByText(live, { exact: true })).toHaveLength(2);
    expect(screen.queryByText(delayed)).toBeNull();
  });

  it("renders a supplied feed without starting another market request", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    render(
      <AlphaMarketCenterView
        locale="en"
        snapshot={snapshot}
        isLoading={false}
        error={null}
      />,
    );

    expect(screen.getByText("Alpha Market Center")).toBeTruthy();
    expect(screen.getByText("$3,200.00")).toBeTruthy();
    expect(screen.getByText("₪3.64123")).toBeTruthy();
    expect(screen.getByText("$100,000.00")).toBeTruthy();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("isolates financial values and market symbols in the Arabic layout", () => {
    const { container } = render(
      <AlphaMarketCenterView
        locale="ar"
        snapshot={snapshot}
        isLoading={false}
        error={null}
      />,
    );

    expect(screen.getByText("مركز ألفا للسوق")).toBeTruthy();
    expect(screen.getByText("$100,000.00").closest("bdi")?.getAttribute("dir")).toBe("ltr");
    expect(screen.getByText((_, element) => element?.tagName === "BDI" && element.textContent === "BTC/USDT").closest("bdi")?.getAttribute("dir")).toBe("ltr");
    expect(container.querySelectorAll('bdi[dir="ltr"]').length).toBeGreaterThan(5);
  });
});
