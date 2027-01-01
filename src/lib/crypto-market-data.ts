/** Public reference prices only; these values never determine an Alpha trade. */
export const MARKET_ASSETS = [
  { symbol: "BTCUSDT", ticker: "BTC", name: "Bitcoin" },
  { symbol: "ETHUSDT", ticker: "ETH", name: "Ethereum" },
  { symbol: "BNBUSDT", ticker: "BNB", name: "BNB" },
  { symbol: "XRPUSDT", ticker: "XRP", name: "XRP" },
  { symbol: "SOLUSDT", ticker: "SOL", name: "Solana" },
  { symbol: "TRXUSDT", ticker: "TRX", name: "TRON" },
  { symbol: "HYPEUSDT", ticker: "HYPE", name: "Hyperliquid" },
  { symbol: "ZECUSDT", ticker: "ZEC", name: "Zcash" },
  { symbol: "DOGEUSDT", ticker: "DOGE", name: "Dogecoin" },
  { symbol: "LINKUSDT", ticker: "LINK", name: "Chainlink" },
  { symbol: "ADAUSDT", ticker: "ADA", name: "Cardano" },
  { symbol: "XLMUSDT", ticker: "XLM", name: "Stellar" },
  { symbol: "BCHUSDT", ticker: "BCH", name: "Bitcoin Cash" },
  { symbol: "NEARUSDT", ticker: "NEAR", name: "NEAR Protocol" },
  { symbol: "LTCUSDT", ticker: "LTC", name: "Litecoin" },
] as const;

export type MarketQuote = {
  symbol: string;
  price: number;
  changePercent: number;
  /** Provider event/close time in milliseconds, preserved through cache reads. */
  updatedAt: number;
};

export type MarketSnapshot = {
  quotes: MarketQuote[];
  /** Completion time of the successful provider fetch, not the current read. */
  fetchedAt: number;
  stale: boolean;
};

export const MARKET_FRESH_MS = 20_000;
export const MARKET_MAX_AGE_MS = 120_000;
export const MARKET_FUTURE_TOLERANCE_MS = 15_000;

const selectedSymbols = new Set<string>(MARKET_ASSETS.map((asset) => asset.symbol));
const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

export function parseMarketNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string" || value.length > 64 || !decimal.test(value)) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function usableTimestamp(value: unknown, now: number): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0
    && Number.isFinite(now) && value <= now + MARKET_FUTURE_TOLERANCE_MS
    && now - value <= MARKET_MAX_AGE_MS;
}

function parseQuote(
  symbol: unknown, priceValue: unknown, changeValue: unknown, timeValue: unknown, now: number,
): MarketQuote | null {
  if (typeof symbol !== "string" || !selectedSymbols.has(symbol)) return null;
  const price = parseMarketNumber(priceValue);
  const changePercent = parseMarketNumber(changeValue);
  if (price === null || price <= 0 || price > Number.MAX_SAFE_INTEGER
    || changePercent === null || changePercent < -100 || changePercent > Number.MAX_SAFE_INTEGER
    || !usableTimestamp(timeValue, now)) return null;
  return { symbol, price, changePercent, updatedAt: timeValue };
}

function orderedUniqueQuotes(values: unknown[], parse: (value: unknown) => MarketQuote | null): MarketQuote[] {
  const quotes = new Map<string, MarketQuote>();
  const duplicates = new Set<string>();
  for (const value of values) {
    const quote = parse(value);
    if (!quote || duplicates.has(quote.symbol)) continue;
    // Conflicting duplicate provider entries are unavailable, never last-write-wins.
    if (quotes.has(quote.symbol)) {
      quotes.delete(quote.symbol);
      duplicates.add(quote.symbol);
    } else quotes.set(quote.symbol, quote);
  }
  return MARKET_ASSETS.flatMap(({ symbol }) => {
    const quote = quotes.get(symbol);
    return quote ? [quote] : [];
  });
}

export function parseMarketRestQuotes(payload: unknown, now = Date.now()): MarketQuote[] {
  if (!Array.isArray(payload) || payload.length > 100) return [];
  return orderedUniqueQuotes(payload, (value) => {
    const item = record(value);
    return item ? parseQuote(item.symbol, item.lastPrice, item.priceChangePercent, item.closeTime, now) : null;
  });
}

/** Accept a raw Binance ticker or its combined-stream envelope. */
export function parseMarketStreamQuote(payload: unknown, now = Date.now()): MarketQuote | null {
  const envelope = record(payload);
  if (!envelope) return null;
  const item = typeof envelope.stream === "string" ? record(envelope.data) : envelope;
  if (!item || item.e !== "24hrTicker") return null;
  const quote = parseQuote(item.s, item.c, item.P, item.E, now);
  if (!quote) return null;
  if (typeof envelope.stream === "string" && envelope.stream !== `${quote.symbol.toLowerCase()}@ticker`) return null;
  return quote;
}

/** Revalidate cached/network snapshots at consumption time, including their age. */
export function parseMarketSnapshot(payload: unknown, now = Date.now()): MarketSnapshot | null {
  const snapshot = record(payload);
  if (!snapshot || !Array.isArray(snapshot.quotes) || snapshot.quotes.length > MARKET_ASSETS.length
    || typeof snapshot.stale !== "boolean" || !usableTimestamp(snapshot.fetchedAt, now)) return null;
  const quotes = orderedUniqueQuotes(snapshot.quotes, (value) => {
    const quote = record(value);
    if (!quote || typeof quote.price !== "number" || typeof quote.changePercent !== "number") return null;
    return parseQuote(quote.symbol, quote.price, quote.changePercent, quote.updatedAt, now);
  });
  if (quotes.length === 0) return null;
  return {
    quotes,
    fetchedAt: snapshot.fetchedAt,
    stale: snapshot.stale || quotes.length !== MARKET_ASSETS.length
      || now - snapshot.fetchedAt > MARKET_FRESH_MS
      || quotes.some((quote) => now - quote.updatedAt > MARKET_FRESH_MS),
  };
}

export function formatMarketPrice(price: number): string {
  if (!Number.isFinite(price) || price <= 0) return "—";
  if (price >= 1) return new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  }).format(price);
  // Tiny prices must never be rounded into a misleading zero.
  if (price < 0.00000001) return price.toExponential(4);
  return new Intl.NumberFormat("en-US", {
    minimumSignificantDigits: 4, maximumSignificantDigits: 6,
  }).format(price);
}

export function formatMarketChange(changePercent: number): string {
  if (!Number.isFinite(changePercent)) return "—";
  return `${new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: "exceptZero",
  }).format(changePercent)}%`;
}
