import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCryptoMarketStore } from "./crypto-market-client";
import { MARKET_ASSETS, MARKET_FRESH_MS, MARKET_MAX_AGE_MS, type MarketSnapshot } from "./crypto-market-data";

const now = Date.parse("2026-11-30T21:00:00Z");
const stops: (() => void)[] = [];

function snapshot(at = Date.now() - 1_000): MarketSnapshot {
  return {
    quotes: MARKET_ASSETS.map(({ symbol }, index) => ({ symbol, price: 100 + index, changePercent: 1.25, updatedAt: at })),
    fetchedAt: at,
    stale: false,
  };
}
const response = (payload: unknown) => new Response(JSON.stringify(payload), {
  headers: { "Content-Type": "application/json" },
});

class Socket {
  static instances: Socket[] = [];
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  close = vi.fn();
  constructor(public url: string) { Socket.instances.push(this); }
  send(symbol: string, price = 200, at = Date.now()) {
    this.onmessage?.({ data: JSON.stringify({ stream: `${symbol.toLowerCase()}@ticker`, data: {
      e: "24hrTicker", s: symbol, c: String(price), P: "2.5", E: at,
    } }) });
  }
  sendAll() { MARKET_ASSETS.forEach(({ symbol }, index) => this.send(symbol, 200 + index)); }
}

beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(now); Socket.instances = [];
  vi.stubGlobal("WebSocket", Socket);
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  vi.stubGlobal("fetch", vi.fn(async () => response(snapshot())));
});
afterEach(() => {
  stops.splice(0).forEach((stop) => stop());
  vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks();
});

describe("shared crypto market client", () => {
  it("shares one 15-symbol socket and request, preserves a stable SSR snapshot, and cleans up the last subscription", async () => {
    const store = createCryptoMarketStore();
    const server = store.getServerSnapshot();
    const first = store.subscribe(vi.fn());
    const second = store.subscribe(vi.fn());
    stops.push(first, second);
    await vi.advanceTimersByTimeAsync(0);
    expect(Socket.instances).toHaveLength(1);
    const url = new URL(Socket.instances[0].url);
    expect(url.origin).toBe("wss://data-stream.binance.vision");
    expect(url.port).toBe("");
    expect(url.searchParams.get("streams")?.split("/")).toEqual(MARKET_ASSETS.map(({ symbol }) => `${symbol.toLowerCase()}@ticker`));
    expect(fetch).toHaveBeenCalledOnce();
    expect(store.getSnapshot().status).toBe("live");
    expect(store.getSnapshot().updatedAt).toBe(now - 1_000);
    expect(store.getServerSnapshot()).toBe(server);
    expect(server).toEqual({ quotes: {}, status: "loading", updatedAt: null });
    first();
    expect(Socket.instances[0].close).not.toHaveBeenCalled();
    second();
    expect(Socket.instances[0].close).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
    window.dispatchEvent(new Event("online"));
    expect(Socket.instances).toHaveLength(1);
  });

  it("keeps newer streamed values when an older REST response arrives and ignores malformed or old events", async () => {
    let resolve!: (value: Response) => void;
    vi.mocked(fetch).mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    const store = createCryptoMarketStore(); stops.push(store.subscribe(vi.fn()));
    const stream = Socket.instances[0];
    stream.send("BTCUSDT", 250, now);
    resolve(response(snapshot(now - 1_000)));
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getSnapshot().quotes.BTCUSDT.price).toBe(250);
    stream.send("BTCUSDT", 500, now - 100);
    stream.send("BADUSDT", 999);
    stream.onmessage?.({ data: "not-json" });
    stream.onmessage?.({ data: JSON.stringify({ e: "24hrTicker", s: "BTCUSDT", c: "NaN", P: "1", E: now }) });
    expect(store.getSnapshot().quotes.BTCUSDT.price).toBe(250);
    expect(store.getSnapshot().status).toBe("live");
    expect(Object.keys(store.getSnapshot().quotes)).toHaveLength(15);
  });

  it("does not report all coins live when a symbol is missing or stale, then removes expired retained values", async () => {
    const partial = snapshot(); partial.quotes.pop();
    vi.mocked(fetch).mockResolvedValueOnce(response(partial));
    const store = createCryptoMarketStore(); stops.push(store.subscribe(vi.fn()));
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getSnapshot().status).toBe("delayed");
    expect(store.getSnapshot().quotes.LTCUSDT).toBeUndefined();
    Socket.instances[0].send("BTCUSDT");
    expect(store.getSnapshot().status).toBe("delayed");
    Socket.instances[0].sendAll();
    expect(store.getSnapshot().status).toBe("live");
    vi.mocked(fetch).mockRejectedValue(new Error("offline"));
    await vi.advanceTimersByTimeAsync(MARKET_FRESH_MS + 5_000);
    expect(store.getSnapshot().status).toBe("delayed");
    expect(Socket.instances[0].close).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(MARKET_MAX_AGE_MS);
    expect(store.getSnapshot()).toEqual({ quotes: {}, status: "unavailable", updatedAt: null });
  });

  it("marks an explicitly stale cached response delayed even if its timestamps are recent", async () => {
    vi.stubGlobal("WebSocket", undefined);
    vi.mocked(fetch).mockResolvedValueOnce(response({ ...snapshot(), stale: true }));
    const store = createCryptoMarketStore(); stops.push(store.subscribe(vi.fn()));
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getSnapshot().status).toBe("delayed");
    await store.refresh();
    expect(store.getSnapshot().status).toBe("live");
  });

  it("stops hidden/offline work, aborts body parsing, and ignores responses or messages from an earlier generation", async () => {
    const visibility = vi.spyOn(document, "visibilityState", "get");
    const online = vi.spyOn(navigator, "onLine", "get");
    let resolveBody!: (payload: unknown) => void;
    let firstSignal!: AbortSignal;
    vi.mocked(fetch).mockImplementationOnce(async (_url, init) => {
      firstSignal = init?.signal as AbortSignal;
      return { ok: true, json: () => new Promise((done) => { resolveBody = done; }) } as unknown as Response;
    });
    const store = createCryptoMarketStore(); stops.push(store.subscribe(vi.fn()));
    const oldHandler = Socket.instances[0].onmessage;
    await vi.advanceTimersByTimeAsync(0);
    visibility.mockReturnValue("hidden"); document.dispatchEvent(new Event("visibilitychange"));
    expect(firstSignal.aborted).toBe(true);
    expect(Socket.instances[0].close).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(180_000);
    expect(fetch).toHaveBeenCalledOnce();
    online.mockReturnValue(false); window.dispatchEvent(new Event("offline"));
    visibility.mockReturnValue("visible"); document.dispatchEvent(new Event("visibilitychange"));
    expect(Socket.instances).toHaveLength(1);
    online.mockReturnValue(true); window.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(0);
    expect(Socket.instances).toHaveLength(2);
    expect(store.getSnapshot().status).toBe("live");
    const late = snapshot(Date.now() + 1); late.quotes[0].price = 999;
    resolveBody(late);
    oldHandler?.({ data: JSON.stringify({ e: "24hrTicker", s: "BTCUSDT", c: "888", P: "2", E: Date.now() + 2 }) });
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getSnapshot().quotes.BTCUSDT.price).toBe(100);
    online.mockReturnValue(false); window.dispatchEvent(new Event("offline"));
    expect(Socket.instances[1].close).toHaveBeenCalledOnce();
    expect(store.getSnapshot().status).toBe("delayed");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("bounds a hanging response body and resumes fallback polling without overlapping requests", async () => {
    vi.stubGlobal("WebSocket", undefined);
    let signal!: AbortSignal;
    vi.mocked(fetch).mockImplementation(async (_url, init) => {
      signal = init?.signal as AbortSignal;
      return { ok: true, json: () => new Promise(() => {}) } as unknown as Response;
    });
    const store = createCryptoMarketStore(); stops.push(store.subscribe(vi.fn()));
    await vi.advanceTimersByTimeAsync(0);
    await store.refresh();
    expect(fetch).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(signal.aborted).toBe(true);
    expect(store.getSnapshot().status).toBe("unavailable");
    await vi.advanceTimersByTimeAsync(14_999);
    expect(fetch).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("backs off reconnects and resets the delay only after valid fresh stream data", async () => {
    const store = createCryptoMarketStore(); stops.push(store.subscribe(vi.fn()));
    await vi.advanceTimersByTimeAsync(0);
    Socket.instances[0].onclose?.();
    await vi.advanceTimersByTimeAsync(999); expect(Socket.instances).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1); expect(Socket.instances).toHaveLength(2);
    Socket.instances[1].onerror?.();
    await vi.advanceTimersByTimeAsync(1_999); expect(Socket.instances).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1); expect(Socket.instances).toHaveLength(3);
    Socket.instances[2].send("BTCUSDT");
    Socket.instances[2].onclose?.();
    await vi.advanceTimersByTimeAsync(999); expect(Socket.instances).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(1); expect(Socket.instances).toHaveLength(4);
  });

  it("uses slower REST polling while every selected quote continues to receive healthy stream updates", async () => {
    const store = createCryptoMarketStore(); stops.push(store.subscribe(vi.fn()));
    await vi.advanceTimersByTimeAsync(0);
    Socket.instances[0].sendAll();
    for (let step = 0; step < 11; step += 1) {
      await vi.advanceTimersByTimeAsync(5_000);
      Socket.instances[0].sendAll();
    }
    expect(fetch).toHaveBeenCalledOnce();
    expect(Socket.instances).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(store.getSnapshot().status).toBe("live");
  });
});
