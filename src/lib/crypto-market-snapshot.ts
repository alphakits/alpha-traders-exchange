import "server-only";
import {
  MARKET_ASSETS, parseMarketRestQuotes, parseMarketSnapshot,
  type MarketSnapshot,
} from "./crypto-market-data";

export const MARKET_SNAPSHOT_CACHE_MS = 15_000;
export const MARKET_PROVIDER_TIMEOUT_MS = 8_000;
const MAX_PROVIDER_BYTES = 64 * 1024;

let lastKnown: MarketSnapshot | null = null;
let nextRefreshAt = 0;
let lastRefreshFailed = false;
let inFlight: Promise<MarketSnapshot> | null = null;

export class MarketPricesUnavailableError extends Error {
  constructor() {
    super("Market prices temporarily unavailable");
    this.name = "MarketPricesUnavailableError";
  }
}

async function readProviderJson(response: Response): Promise<unknown> {
  const length = response.headers.get("content-length");
  if (length !== null && Number(length) > MAX_PROVIDER_BYTES) {
    void response.body?.cancel().catch(() => undefined);
    throw new MarketPricesUnavailableError();
  }
  if (!response.body) throw new MarketPricesUnavailableError();
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_PROVIDER_BYTES) {
        void reader.cancel().catch(() => undefined);
        throw new MarketPricesUnavailableError();
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return JSON.parse(text) as unknown;
  } finally {
    reader.releaseLock();
  }
}

async function fetchProviderPayload(): Promise<unknown> {
  const url = new URL("https://data-api.binance.vision/api/v3/ticker/24hr");
  url.searchParams.set("symbols", JSON.stringify(MARKET_ASSETS.map(({ symbol }) => symbol)));
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new MarketPricesUnavailableError());
    }, MARKET_PROVIDER_TIMEOUT_MS);
  });
  try {
    return await Promise.race([
      (async () => {
        const response = await fetch(url.toString(), {
          cache: "no-store", signal: controller.signal, redirect: "error",
          headers: { Accept: "application/json" },
        });
        if (!response.ok) {
          void response.body?.cancel().catch(() => undefined);
          throw new MarketPricesUnavailableError();
        }
        return readProviderJson(response);
      })(),
      deadline,
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function usableLastKnown(now: number): MarketSnapshot | null {
  const snapshot = parseMarketSnapshot(lastKnown, now);
  return snapshot && lastRefreshFailed ? { ...snapshot, stale: true } : snapshot;
}

/** A single bounded refresh per server process, including failure cooldown. */
export function getCryptoMarketSnapshot(): Promise<MarketSnapshot> {
  if (inFlight) return inFlight;
  const now = Date.now();
  if (now < nextRefreshAt) {
    const snapshot = usableLastKnown(now);
    return snapshot ? Promise.resolve(snapshot) : Promise.reject(new MarketPricesUnavailableError());
  }

  inFlight = (async () => {
    try {
      const payload = await fetchProviderPayload();
      const fetchedAt = Date.now();
      const received = parseMarketRestQuotes(payload, fetchedAt);
      if (received.length === 0) throw new MarketPricesUnavailableError();
      const quotesBySymbol = new Map(usableLastKnown(fetchedAt)?.quotes.map((quote) => [quote.symbol, quote]));
      for (const quote of received) {
        const previous = quotesBySymbol.get(quote.symbol);
        if (!previous || quote.updatedAt >= previous.updatedAt) quotesBySymbol.set(quote.symbol, quote);
      }
      const candidate = parseMarketSnapshot({
        quotes: MARKET_ASSETS.flatMap(({ symbol }) => {
          const quote = quotesBySymbol.get(symbol);
          return quote ? [quote] : [];
        }),
        fetchedAt,
        stale: received.length !== MARKET_ASSETS.length,
      }, fetchedAt);
      if (!candidate) throw new MarketPricesUnavailableError();
      lastKnown = candidate;
      lastRefreshFailed = false;
      nextRefreshAt = fetchedAt + MARKET_SNAPSHOT_CACHE_MS;
      return candidate;
    } catch {
      lastRefreshFailed = true;
      const failedAt = Date.now();
      nextRefreshAt = failedAt + MARKET_SNAPSHOT_CACHE_MS;
      const snapshot = usableLastKnown(failedAt);
      if (snapshot) return snapshot;
      throw new MarketPricesUnavailableError();
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}
