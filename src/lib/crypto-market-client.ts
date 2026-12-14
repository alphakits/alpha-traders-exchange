import { runClientRequest } from "@/lib/client-request-deadline";
import {
  MARKET_ASSETS, MARKET_FRESH_MS, MARKET_MAX_AGE_MS,
  parseMarketSnapshot, parseMarketStreamQuote,
  type MarketQuote,
} from "@/lib/crypto-market-data";

export type CryptoMarketState = {
  quotes: Record<string, MarketQuote>;
  status: "loading" | "live" | "delayed" | "unavailable";
  /** Oldest retained provider timestamp, so a newer coin cannot hide an older one. */
  updatedAt: number | null;
};

const EMPTY: CryptoMarketState = { quotes: {}, status: "loading", updatedAt: null };
const POLL_MS = 15_000;
const HEALTHY_POLL_MS = 60_000;
const REQUEST_MS = 10_000;
const WATCHDOG_MS = 5_000;
const STREAM_URL = "wss://data-stream.binance.vision/stream?streams="
  + MARKET_ASSETS.map(({ symbol }) => `${symbol.toLowerCase()}@ticker`).join("/");

/** One public connection and one fallback request shared by all ticker instances. */
export function createCryptoMarketStore() {
  let state = EMPTY;
  let quotes: Record<string, MarketQuote> = {};
  const staleSymbols = new Set<string>();
  const listeners = new Set<() => void>();
  let active = false;
  let suspended = false;
  let sessionStartedAt = 0;
  let generation = 0;
  let attempted = false;
  let transportTrouble = false;
  let socket: WebSocket | null = null;
  let socketCreatedAt = 0;
  let freshStreamAt = 0;
  let retryMs = 1_000;
  let pending: AbortController | null = null;
  let pendingStartedAt = 0;
  let poll: ReturnType<typeof setTimeout> | undefined;
  let pollDueAt = 0;
  let reconnect: ReturnType<typeof setTimeout> | undefined;
  let watchdog: ReturnType<typeof setInterval> | undefined;

  const available = () => !suspended && listeners.size > 0 && typeof document !== "undefined"
    && typeof window !== "undefined" && document.visibilityState !== "hidden"
    && navigator.onLine !== false;
  const completeFresh = (now: number) => MARKET_ASSETS.every(({ symbol }) => {
    const quote = quotes[symbol];
    return quote && now - quote.updatedAt <= MARKET_FRESH_MS && !staleSymbols.has(symbol);
  });
  const healthyStream = (now = Date.now()) => Boolean(socket && freshStreamAt
    && now - freshStreamAt < MARKET_FRESH_MS && completeFresh(now));

  function publish() {
    const now = Date.now();
    for (const [symbol, quote] of Object.entries(quotes)) {
      if (now - quote.updatedAt <= MARKET_MAX_AGE_MS) continue;
      quotes = { ...quotes };
      delete quotes[symbol];
      staleSymbols.delete(symbol);
    }
    const retained = Object.values(quotes);
    const status: CryptoMarketState["status"] = retained.length === 0
      ? active && !attempted ? "loading" : "unavailable"
      : active && completeFresh(now) && (!transportTrouble || healthyStream(now))
        ? "live" : "delayed";
    const updatedAt = retained.length ? Math.min(...retained.map((quote) => quote.updatedAt)) : null;
    if (state.quotes === quotes && state.status === status && state.updatedAt === updatedAt) return;
    state = { quotes, status, updatedAt };
    listeners.forEach((listener) => listener());
  }

  function merge(quote: MarketQuote, stale: boolean) {
    const previous = quotes[quote.symbol];
    // A cached response must never replace a newer streamed price or its quality.
    if (previous && quote.updatedAt < previous.updatedAt) return;
    if (!previous || quote.updatedAt > previous.updatedAt) {
      quotes = { ...quotes, [quote.symbol]: quote };
      if (stale) staleSymbols.add(quote.symbol);
      else staleSymbols.delete(quote.symbol);
    } else if (!stale) {
      // Reconfirmation can improve quality without replacing an equal-time price.
      staleSymbols.delete(quote.symbol);
    }
  }

  function schedulePoll(delay: number, onlyEarlier = false) {
    if (!active || !available() || pending) return;
    const due = Date.now() + delay;
    if (onlyEarlier && poll !== undefined && pollDueAt <= due) return;
    clearTimeout(poll);
    pollDueAt = due;
    poll = setTimeout(() => { poll = undefined; void refresh(); }, delay);
  }

  async function refresh() {
    if (!active || !available() || pending) return;
    clearTimeout(poll); poll = undefined;
    const currentGeneration = generation;
    const controller = new AbortController();
    pending = controller;
    pendingStartedAt = Date.now();
    const current = () => pending === controller && generation === currentGeneration && active && available();
    try {
      const snapshot = await runClientRequest(controller, REQUEST_MS, async (signal) => {
        const response = await fetch("/api/market/prices", { signal, cache: "no-store" });
        if (!response.ok) throw new Error("market_prices_unavailable");
        const parsed = parseMarketSnapshot(await response.json());
        if (!parsed) throw new Error("invalid_market_prices");
        return parsed;
      });
      if (!current()) return;
      attempted = true;
      snapshot.quotes.forEach((quote) => merge(quote, snapshot.stale));
      transportTrouble = snapshot.stale;
      publish();
    } catch {
      if (!current()) return;
      attempted = true;
      transportTrouble = true;
      publish();
    } finally {
      if (pending === controller && generation === currentGeneration) {
        pending = null;
        pendingStartedAt = 0;
        schedulePoll(healthyStream() ? HEALTHY_POLL_MS : POLL_MS);
      }
    }
  }

  function scheduleReconnect() {
    if (!active || !available() || reconnect !== undefined) return;
    const currentGeneration = generation;
    const delay = retryMs;
    retryMs = Math.min(retryMs * 2, 30_000);
    reconnect = setTimeout(() => {
      reconnect = undefined;
      if (generation === currentGeneration) connect();
    }, delay);
  }

  function disconnect(current: WebSocket) {
    if (socket !== current) return;
    socket = null;
    freshStreamAt = 0;
    current.onmessage = null; current.onclose = null; current.onerror = null;
    try { current.close(); } catch { /* The public transport may already be closed. */ }
    transportTrouble = true;
    publish();
    scheduleReconnect();
    void refresh();
  }

  function connect() {
    if (!active || !available() || socket || typeof WebSocket === "undefined") return;
    const currentGeneration = generation;
    try {
      const current = new WebSocket(STREAM_URL);
      socket = current;
      socketCreatedAt = Date.now();
      freshStreamAt = 0;
      current.onmessage = (message) => {
        if (socket !== current || generation !== currentGeneration || !active || !available()) return;
        try {
          const quote = parseMarketStreamQuote(JSON.parse(message.data));
          if (!quote) return;
          const wasHealthy = healthyStream();
          merge(quote, Date.now() - quote.updatedAt > MARKET_FRESH_MS);
          if (Date.now() - quote.updatedAt <= MARKET_FRESH_MS) {
            freshStreamAt = Date.now();
            retryMs = 1_000;
            transportTrouble = false;
          }
          attempted = true;
          publish();
          if (!wasHealthy && healthyStream()) schedulePoll(HEALTHY_POLL_MS);
        } catch { /* Ignore malformed public data; keep the last validated quotes. */ }
      };
      current.onclose = () => {
        if (generation === currentGeneration) disconnect(current);
      };
      current.onerror = () => {
        if (generation === currentGeneration) disconnect(current);
      };
    } catch {
      transportTrouble = true;
      publish();
      scheduleReconnect();
      schedulePoll(POLL_MS, true);
    }
  }

  function stop() {
    generation += 1;
    clearTimeout(poll); poll = undefined;
    clearTimeout(reconnect); reconnect = undefined;
    clearInterval(watchdog); watchdog = undefined;
    const request = pending; pending = null; pendingStartedAt = 0; request?.abort();
    const previous = socket; socket = null;
    if (previous) {
      previous.onmessage = null; previous.onclose = null; previous.onerror = null;
      try { previous.close(); } catch { /* Already closed. */ }
    }
    freshStreamAt = 0;
  }

  function sync() {
    const next = available();
    if (next === active) return;
    active = next;
    if (!active) {
      stop();
      publish();
      return;
    }
    generation += 1;
    sessionStartedAt = Date.now();
    retryMs = 1_000;
    attempted = Object.keys(quotes).length > 0;
    transportTrouble = true;
    publish();
    void refresh();
    connect();
    watchdog = setInterval(() => {
      if (!active || !available()) return;
      publish();
      if (socket && Date.now() - (freshStreamAt || socketCreatedAt) >= MARKET_FRESH_MS) disconnect(socket);
      if (!healthyStream()) schedulePoll(POLL_MS, true);
    }, WATCHDOG_MS);
  }

  function suspend() {
    // pagehide/freeze may arrive without a prior visibility change.
    suspended = true;
    sync();
  }

  function resume() {
    suspended = false;
    const wasActive = active;
    sync();
    if (!active || !wasActive) return;

    // OS sleep and history restoration can leave visibility/online unchanged.
    // Revalidate immediately, before the next throttled watchdog is delivered.
    const now = Date.now();
    const staleSession = now - sessionStartedAt >= MARKET_FRESH_MS && !completeFresh(now);
    const stalledSocket = socket && now - (freshStreamAt || socketCreatedAt) >= MARKET_FRESH_MS;
    const overdueRequest = pending && now - pendingStartedAt >= REQUEST_MS;
    publish();
    if (!staleSession && !stalledSocket && !overdueRequest) return;
    active = false;
    stop();
    sync();
  }

  function visibilityChanged() {
    if (document.visibilityState === "hidden") sync();
    else resume();
  }

  return {
    getSnapshot: () => state,
    getServerSnapshot: () => EMPTY,
    refresh,
    subscribe(listener: () => void) {
      // Separate registrations must remain independent even for one callback.
      const registration = () => listener();
      listeners.add(registration);
      if (listeners.size === 1 && typeof document !== "undefined" && typeof window !== "undefined") {
        document.addEventListener("visibilitychange", visibilityChanged);
        document.addEventListener("freeze", suspend);
        document.addEventListener("resume", resume);
        window.addEventListener("pagehide", suspend);
        window.addEventListener("pageshow", resume);
        window.addEventListener("focus", resume);
        window.addEventListener("online", resume);
        window.addEventListener("offline", sync);
        sync();
      }
      let subscribed = true;
      return () => {
        if (!subscribed) return;
        subscribed = false;
        listeners.delete(registration);
        if (listeners.size) return;
        active = false;
        stop();
        quotes = {}; staleSymbols.clear(); state = EMPTY;
        attempted = false; transportTrouble = false; suspended = false; sessionStartedAt = 0;
        if (typeof document !== "undefined" && typeof window !== "undefined") {
          document.removeEventListener("visibilitychange", visibilityChanged);
          document.removeEventListener("freeze", suspend);
          document.removeEventListener("resume", resume);
          window.removeEventListener("pagehide", suspend);
          window.removeEventListener("pageshow", resume);
          window.removeEventListener("focus", resume);
          window.removeEventListener("online", resume);
          window.removeEventListener("offline", sync);
        }
      };
    },
  };
}

export const cryptoMarketStore = createCryptoMarketStore();
