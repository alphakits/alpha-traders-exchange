import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { CryptoMarketState } from "@/lib/crypto-market-client";
import { MARKET_ASSETS } from "@/lib/crypto-market-data";
import { CryptoMarketTicker } from "./crypto-market-ticker";

const { snapshot } = vi.hoisted(() => ({ snapshot: vi.fn<() => CryptoMarketState>() }));
vi.mock("@/lib/crypto-market-client", () => ({
  cryptoMarketStore: { getSnapshot: snapshot, getServerSnapshot: snapshot, subscribe: () => () => {} },
}));
afterEach(cleanup);
const updatedAt = Date.parse("2026-12-16T12:45:00Z");
const quotes = {
  BTCUSDT: { symbol: "BTCUSDT", price: 101234.56, changePercent: 1.21, updatedAt },
  ETHUSDT: { symbol: "ETHUSDT", price: 3123.45, changePercent: -0.5, updatedAt },
};
it("renders one accessible list, synchronized copies, signed changes and the oldest provider time", () => {
  snapshot.mockReturnValue({ quotes, status: "delayed", updatedAt });
  const { container } = render(<CryptoMarketTicker locale="en" />);
  const groups = container.querySelectorAll("ul");
  expect(groups[0].textContent).toEqual(groups[1].textContent);
  expect(screen.getAllByRole("listitem")).toHaveLength(MARKET_ASSETS.length);
  expect(container.querySelectorAll("[data-symbol]")).toHaveLength(MARKET_ASSETS.length);
  expect(container.querySelector('[data-symbol="BTCUSDT"] [data-direction="up"]')?.textContent).toBe("+1.21%");
  expect(container.querySelector('[data-symbol="ETHUSDT"] [data-direction="down"]')?.textContent).toBe("-0.50%");
  expect(container.querySelector('[data-symbol="SOLUSDT"] .alpha-market-ticker__price')?.textContent).toBe("—");
  expect(screen.getByText("USDT").title).toContain("Oldest displayed quote");
  expect(container.querySelector("time")?.dateTime).toBe(new Date(updatedAt).toISOString());
});

it("updates even when paused and clears expired quotes without replacing the track", () => {
  snapshot.mockReturnValue({ quotes, status: "delayed", updatedAt });
  const { container, rerender } = render(<CryptoMarketTicker locale="ar" />);
  const track = container.querySelector(".alpha-market-ticker__track");
  fireEvent.click(screen.getByRole("button", { name: "إيقاف حركة شريط الأسعار" }));
  snapshot.mockReturnValue({ quotes: { ...quotes, BTCUSDT: { ...quotes.BTCUSDT, price: 99999 } }, status: "delayed", updatedAt });
  rerender(<CryptoMarketTicker locale="ar" />);
  expect(screen.getAllByText("99,999.00")).toHaveLength(2);
  expect(screen.getByRole("region").dir).toBe("ltr");
  expect(container.querySelector(".alpha-market-ticker__notice")?.getAttribute("dir")).toBe("rtl");
  snapshot.mockReturnValue({ quotes: {}, status: "unavailable", updatedAt: null });
  rerender(<CryptoMarketTicker locale="ar" />);
  expect(screen.queryByText("99,999.00")).toBeNull();
  expect(container.querySelector("time")).toBeNull();
  expect(container.querySelector(".alpha-market-ticker__track")).toBe(track);
  expect(screen.getByRole("status").textContent).toContain("غير متاحة");
  expect(screen.getByRole("button").getAttribute("aria-pressed")).toBe("true");
});
