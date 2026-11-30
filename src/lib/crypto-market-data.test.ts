// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  MARKET_ASSETS, MARKET_FRESH_MS, MARKET_MAX_AGE_MS, MARKET_FUTURE_TOLERANCE_MS,
  formatMarketChange, formatMarketPrice,
  parseMarketRestQuotes, parseMarketSnapshot, parseMarketStreamQuote,
} from "./crypto-market-data";

const now = Date.UTC(2026, 10, 30, 20, 0);
const ticker = (overrides = {}) => ({
  e: "24hrTicker", s: "BTCUSDT", c: "12345.6789", P: "-1.234", E: now, ...overrides,
});
const quote = (overrides = {}) => ({
  symbol: "BTCUSDT", price: 12345.6789, changePercent: -1.234, updatedAt: now, ...overrides,
});
const completeQuotes = () => MARKET_ASSETS.map(({ symbol }) => quote({ symbol }));

describe("public crypto price validation", () => {
  it("parses raw and combined tickers without rounding the provider price", () => {
    expect(parseMarketStreamQuote(ticker(), now)).toEqual(quote());
    expect(parseMarketStreamQuote({ stream: "btcusdt@ticker", data: ticker() }, now)).toEqual(quote());
    expect(parseMarketStreamQuote(ticker({ s: "XLMUSDT", c: "0.00012345678" }), now)?.price).toBe(0.00012345678);
  });

  it("rejects unknown markets, mismatched stream envelopes and the wrong event type", () => {
    expect(parseMarketStreamQuote(ticker({ s: "BTCUSD" }), now)).toBeNull();
    expect(parseMarketStreamQuote({ stream: "ethusdt@ticker", data: ticker() }, now)).toBeNull();
    expect(parseMarketStreamQuote(ticker({ e: "24hrMiniTicker" }), now)).toBeNull();
  });

  it.each([null, "", " 12 ", "0x20", "1e3", "Infinity", "NaN", 0, -1, false, {}, Infinity])(
    "rejects malformed or nonpositive price %j", (price) => {
      expect(parseMarketStreamQuote(ticker({ c: price }), now)).toBeNull();
    },
  );

  it("rejects nonfinite changes and stale, fractional or implausibly future timestamps", () => {
    for (const change of [null, "", "Infinity", NaN, true, -100.01, Number.MAX_SAFE_INTEGER + 1]) {
      expect(parseMarketStreamQuote(ticker({ P: change }), now)).toBeNull();
    }
    for (const time of [0, "123", now + 0.1, now - MARKET_MAX_AGE_MS - 1, now + MARKET_FUTURE_TOLERANCE_MS + 1]) {
      expect(parseMarketStreamQuote(ticker({ E: time }), now)).toBeNull();
    }
  });

  it("rejects finite magnitudes beyond reliable numeric precision", () => {
    expect(parseMarketStreamQuote(ticker({ c: "99999999999999999999999999999999" }), now)).toBeNull();
    expect(parseMarketStreamQuote(ticker({ P: "99999999999999999999999999999999" }), now)).toBeNull();
  });

  it("returns only selected valid REST symbols in configured order and omits duplicates", () => {
    const rest = (symbol: string, extra = {}) => ({ symbol, lastPrice: "0.123456789", priceChangePercent: "0", closeTime: now, ...extra });
    const parsed = parseMarketRestQuotes([
      rest("SOLUSDT"), rest("BTCUSDT"), rest("BADUSDT"), rest("ETHUSDT"),
      rest("BTCUSDT", { lastPrice: "2" }), rest("ADAUSDT", { lastPrice: "broken" }),
    ], now);
    expect(parsed.map((item) => item.symbol)).toEqual(["ETHUSDT", "SOLUSDT"]);
    expect(parsed.every((item) => item.price === 0.123456789 && item.changePercent === 0)).toBe(true);
    expect(parseMarketRestQuotes({ code: -1121 }, now)).toEqual([]);
  });

  it("preserves explicit stale state and marks a partial or aging snapshot delayed", () => {
    const complete = { quotes: completeQuotes(), fetchedAt: now, stale: false };
    expect(parseMarketSnapshot(complete, now)?.stale).toBe(false);
    expect(parseMarketSnapshot({ ...complete, stale: true }, now)?.stale).toBe(true);
    expect(parseMarketSnapshot({ ...complete, quotes: [quote()] }, now)?.stale).toBe(true);
    expect(parseMarketSnapshot(complete, now + MARKET_FRESH_MS + 1)?.stale).toBe(true);
    expect(parseMarketSnapshot({ ...complete, stale: "false" }, now)).toBeNull();
  });

  it("expires cached observations without renewing their timestamps or manufacturing missing prices", () => {
    const previous = quote({ updatedAt: now - MARKET_MAX_AGE_MS + 1 });
    const snapshot = { quotes: [previous, quote({ symbol: "ETHUSDT" })], fetchedAt: now, stale: true };
    expect(parseMarketSnapshot(snapshot, now)?.quotes[0].updatedAt).toBe(previous.updatedAt);
    expect(parseMarketSnapshot(snapshot, now + 2)?.quotes.map((item) => item.symbol)).toEqual(["ETHUSDT"]);
    expect(parseMarketSnapshot(snapshot, now + MARKET_MAX_AGE_MS + 1)).toBeNull();
    expect(parseMarketSnapshot({ ...snapshot, quotes: [quote({ price: 0 })] }, now)).toBeNull();
  });

  it("formats grouped major prices and preserves small-token detail without displaying fake zero", () => {
    expect(formatMarketPrice(12345.6789)).toBe("12,345.68");
    expect(formatMarketPrice(0.123456789)).toBe("0.123457");
    expect(formatMarketPrice(0.000012345678)).toBe("0.0000123457");
    expect(formatMarketPrice(1.2345e-12)).toBe("1.2345e-12");
    expect(formatMarketPrice(0)).toBe("—");
    expect(formatMarketPrice(NaN)).toBe("—");
    expect(formatMarketChange(1.234)).toBe("+1.23%");
    expect(formatMarketChange(-1.234)).toBe("-1.23%");
    expect(formatMarketChange(0)).toBe("0.00%");
    expect(formatMarketChange(Infinity)).toBe("—");
  });
});
