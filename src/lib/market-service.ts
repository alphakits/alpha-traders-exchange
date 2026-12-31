import { parseMarketNumber } from "@/lib/crypto-market-data";
import { fetchFxReference } from "@/lib/fx-reference-provider";
import { FxReferenceUnavailableError, isFxPairUsable, isFxReferenceUsable } from "@/lib/fx-reference-policy";
import type { MarketPair, MarketPairKey, MarketSnapshot } from "@/types/market";

const DEFAULT_USD_ILS_RATE = 3.05;
const MIN_BTC_USDT_RATE = 1000;
const MAX_BTC_USDT_RATE = 1_000_000;
const MIN_ETH_USDT_RATE = 100;
const MAX_ETH_USDT_RATE = 100_000;
const MIN_CACHE_TTL_MS = 1_000;
const MAX_CACHE_TTL_MS = 10_000;
const DEFAULT_CACHE_TTL_MS = 5_000;
const MARKET_PROVIDER_TIMEOUT_MS = 3_000;

let cachedSnapshot: MarketSnapshot | null = null;
let lastLiveSnapshot: MarketSnapshot | null = null;
let cachedAt = 0;
let inFlight: Promise<MarketSnapshot> | null = null;

function toNumber(value: unknown) {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  if (typeof value === "string") {
    const parsed = Number(value.replace(/[^\d.-]/g, ""));
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function isInRange(value: number, min: number, max: number) {
  return Number.isFinite(value) && value >= min && value <= max;
}

function getCacheTtlMs() {
  const configured = toNumber(process.env.ALPHA_MARKET_CACHE_TTL_MS);
  if (configured >= MIN_CACHE_TTL_MS && configured <= MAX_CACHE_TTL_MS) return configured;
  const configuredSeconds = toNumber(process.env.ALPHA_MARKET_CACHE_TTL_SECONDS);
  if (configuredSeconds >= 1 && configuredSeconds <= 10) return configuredSeconds * 1000;
  return DEFAULT_CACHE_TTL_MS;
}

async function fetchMarketProviderJson<T>(url: string): Promise<T> {
  const controller = new AbortController();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timeout = setTimeout(() => {
      controller.abort();
      reject(new Error("market_provider_timeout"));
    }, MARKET_PROVIDER_TIMEOUT_MS);
  });

  try {
    // Bound the complete response, including its body. A stalled provider
    // must not leave the shared inFlight refresh pending for every caller.
    return await Promise.race([
      (async () => {
        const response = await fetch(url, { cache: "no-store", signal: controller.signal });
        if (!response.ok) {
          void response.body?.cancel().catch(() => undefined);
          throw new Error("market_provider_unavailable");
        }
        return await response.json() as T;
      })(),
      deadline,
    ]);
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
  }
}

type CryptoKey = "btcUsdt" | "ethUsdt";

function unavailableCryptoPair(key: CryptoKey): MarketPair {
  // The existing public contract uses zero only as the missing-value sentinel, as for FX.
  return {
    key, label: key === "btcUsdt" ? "BTC / USDT" : "ETH / USDT",
    price: 0, changePercent: null, source: "unavailable", quoteStatus: "unavailable",
  };
}

async function fetchCryptoPair(key: CryptoKey): Promise<MarketPair> {
  const btc = key === "btcUsdt";
  const asset = btc ? "BTC" : "ETH";
  const label = `${asset} / USDT`;
  const min = btc ? MIN_BTC_USDT_RATE : MIN_ETH_USDT_RATE;
  const max = btc ? MAX_BTC_USDT_RATE : MAX_ETH_USDT_RATE;
  const setting = `ALPHA_MARKET_${asset}_USDT_RATE`;
  const configured = parseMarketNumber(process.env[setting]);
  if (configured !== null && isInRange(configured, min, max)) {
    return { key, label, price: configured, changePercent: null, source: `env:${setting}`, quoteStatus: "stale" };
  }

  const endpoints = [
    {
      name: "binance",
      url: `https://api.binance.com/api/v3/ticker/price?symbol=${asset}USDT`,
      parse: (payload: { price?: unknown }) => parseMarketNumber(payload.price),
    },
    {
      name: "coinbase-spot",
      url: `https://api.coinbase.com/v2/prices/${asset}-USD/spot`,
      parse: (payload: { data?: { amount?: unknown } }) => parseMarketNumber(payload.data?.amount),
    },
  ];

  for (const endpoint of endpoints) {
    try {
      const payload = await fetchMarketProviderJson<{ price?: unknown; data?: { amount?: unknown } }>(endpoint.url);
      const price = endpoint.parse(payload);
      if (price !== null && isInRange(price, min, max)) {
        return { key, label, price, source: endpoint.name, changePercent: calculateChangePercent(price, lastLiveSnapshot?.pairs[key].price ?? null) };
      }
    } catch {
      continue;
    }
  }

  return unavailableCryptoPair(key);
}

function calculateChangePercent(current: number, previous: number | null) {
  if (!previous || !Number.isFinite(previous) || previous <= 0) return null;
  const delta = ((current - previous) / previous) * 100;
  return Number.isFinite(delta) ? Number(delta.toFixed(2)) : null;
}

async function refreshMarketSnapshot() {
  const [usdIlsResult, btcUsdt, ethUsdt] = await Promise.all([fetchFxReference(), fetchCryptoPair("btcUsdt"), fetchCryptoPair("ethUsdt")]);
  // A quote can expire while another provider is still responding.
  const usableFxResult = usdIlsResult && isFxPairUsable(usdIlsResult) ? usdIlsResult : null;
  const nowIso = new Date().toISOString();
  const unavailablePairs: MarketPairKey[] = [];
  if (!usableFxResult) unavailablePairs.push("usdtIls");
  if (btcUsdt.quoteStatus === "unavailable") unavailablePairs.push("btcUsdt");
  if (ethUsdt.quoteStatus === "unavailable") unavailablePairs.push("ethUsdt");

  const stale = unavailablePairs.length > 0 || btcUsdt.quoteStatus === "stale" || ethUsdt.quoteStatus === "stale";
  const snapshot: MarketSnapshot = {
    status: !stale && usableFxResult?.quoteStatus === "live" ? "live" : "degraded",
    updatedAt: nowIso,
    stale,
    unavailablePairs,
    pairs: {
      ethUsdt,
      btcUsdt,
      usdtIls: usableFxResult ?? unavailableFxPair(),
    },
  };

  if (snapshot.status === "live") {
    lastLiveSnapshot = snapshot;
  }

  return snapshot;
}

function unavailableFxPair() {
  const previous = cachedSnapshot?.pairs.usdtIls;
  return {
    key: "usdtIls" as const, label: "USD / ILS", price: previous?.price ?? 0,
    changePercent: null, source: previous?.source ?? "unavailable",
    reference: "USD/ILS benchmark for USDT listings",
    quotedAt: previous?.quotedAt, validUntil: previous?.validUntil,
    quoteStatus: previous?.price ? "stale" as const : "unavailable" as const,
  };
}

function getFallbackSnapshot(): MarketSnapshot {
  return {
    status: "degraded", updatedAt: cachedSnapshot?.updatedAt ?? new Date().toISOString(),
    stale: true, unavailablePairs: ["ethUsdt", "btcUsdt", "usdtIls"],
    pairs: {
      ethUsdt: cachedSnapshot?.pairs.ethUsdt ?? unavailableCryptoPair("ethUsdt"),
      btcUsdt: cachedSnapshot?.pairs.btcUsdt ?? unavailableCryptoPair("btcUsdt"),
      usdtIls: unavailableFxPair(),
    },
  };
}

export async function getMarketSnapshot(options?: { forceRefresh?: boolean }): Promise<MarketSnapshot> {
  const shouldUseCache = !options?.forceRefresh;
  const now = Date.now();
  const ttlMs = getCacheTtlMs();

  if (shouldUseCache && cachedSnapshot && now - cachedAt < ttlMs) {
    if (isFxReferenceUsable(cachedSnapshot) || cachedSnapshot.unavailablePairs.includes("usdtIls")) return cachedSnapshot;
  }

  if (inFlight) return inFlight;

  inFlight = refreshMarketSnapshot()
    .then((snapshot) => {
      cachedSnapshot = snapshot;
      cachedAt = Date.now();
      return snapshot;
    })
    .catch(() => {
      const fallback = getFallbackSnapshot();
      cachedSnapshot = fallback;
      cachedAt = Date.now();
      return fallback;
    })
    .finally(() => {
      inFlight = null;
    });

  return inFlight ?? getFallbackSnapshot();
}

export async function getUsdtIlsReferenceRate() {
  const snapshot = await getMarketSnapshot();
  if (!isFxReferenceUsable(snapshot)) throw new FxReferenceUnavailableError();
  return snapshot.pairs.usdtIls.price;
}

export { DEFAULT_USD_ILS_RATE };
