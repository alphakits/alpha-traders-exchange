// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MARKET_ASSETS, MARKET_MAX_AGE_MS } from "./crypto-market-data";

const now = Date.UTC(2026, 10, 30, 20, 0);
const rows = (time = Date.now()) => MARKET_ASSETS.map(({ symbol }) => ({
  symbol, lastPrice: "1.23456789", priceChangePercent: "-2.345", closeTime: time,
}));
const response = (payload: unknown) => new Response(JSON.stringify(payload), {
  status: 200, headers: { "content-type": "application/json" },
});

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.setSystemTime(now);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("bounded public crypto snapshot cache", () => {
  it("shares concurrent provider work, queries exactly the configured assets and reuses a short fresh cache", async () => {
    let resolve!: (value: Response) => void;
    const fetchMock = vi.fn<typeof fetch>(() => new Promise<Response>((done) => { resolve = done; }));
    vi.stubGlobal("fetch", fetchMock);
    const { getCryptoMarketSnapshot } = await import("./crypto-market-snapshot");
    const first = getCryptoMarketSnapshot();
    const second = getCryptoMarketSnapshot();
    expect(first).toBe(second);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    resolve(response(rows()));
    const snapshot = await first;
    expect(snapshot).toMatchObject({ fetchedAt: now, stale: false });
    expect(snapshot.quotes).toHaveLength(15);
    const requestUrl = new URL(String(fetchMock.mock.calls[0][0]));
    expect(requestUrl.origin).toBe("https://data-api.binance.vision");
    expect(JSON.parse(requestUrl.searchParams.get("symbols")!)).toEqual(MARKET_ASSETS.map(({ symbol }) => symbol));
    expect(await getCryptoMarketSnapshot()).toEqual(snapshot);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps last-known values explicitly stale during an outage and expires them after two minutes", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(response(rows())).mockRejectedValue(new Error("synthetic outage"));
    vi.stubGlobal("fetch", fetchMock);
    const { getCryptoMarketSnapshot } = await import("./crypto-market-snapshot");
    const healthy = await getCryptoMarketSnapshot();
    await vi.advanceTimersByTimeAsync(15_001);
    const delayed = await getCryptoMarketSnapshot();
    expect(delayed).toEqual({ ...healthy, stale: true });
    expect(delayed.quotes.every((quote) => quote.updatedAt === now)).toBe(true);
    expect(await getCryptoMarketSnapshot()).toEqual(delayed);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(MARKET_MAX_AGE_MS);
    await expect(getCryptoMarketSnapshot()).rejects.toThrow("temporarily unavailable");
  });

  it("applies a retry cooldown even when the first request fails, then recovers with actual provider quotes", async () => {
    const fetchMock = vi.fn().mockRejectedValueOnce(new Error("synthetic outage"));
    vi.stubGlobal("fetch", fetchMock);
    const { getCryptoMarketSnapshot } = await import("./crypto-market-snapshot");
    await expect(getCryptoMarketSnapshot()).rejects.toThrow("temporarily unavailable");
    await expect(getCryptoMarketSnapshot()).rejects.toThrow("temporarily unavailable");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(15_001);
    fetchMock.mockResolvedValue(response(rows()));
    expect((await getCryptoMarketSnapshot()).stale).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("returns partial valid data with delayed state rather than a zero for missing or invalid markets", async () => {
    const partial = rows().slice(0, 3);
    partial[1].lastPrice = "not-a-price";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response(partial)));
    const { getCryptoMarketSnapshot } = await import("./crypto-market-snapshot");
    const snapshot = await getCryptoMarketSnapshot();
    expect(snapshot.stale).toBe(true);
    expect(snapshot.quotes.map((quote) => quote.symbol)).toEqual(["BTCUSDT", "BNBUSDT"]);
  });

  it("retains newer cached observations when a later provider response contains older timestamps", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(response(rows(now)));
    vi.stubGlobal("fetch", fetchMock);
    const { getCryptoMarketSnapshot } = await import("./crypto-market-snapshot");
    await getCryptoMarketSnapshot();
    await vi.advanceTimersByTimeAsync(15_001);
    fetchMock.mockResolvedValue(response(rows(now - 1_000).map((row) => ({ ...row, lastPrice: "8" }))));
    const snapshot = await getCryptoMarketSnapshot();
    expect(snapshot.quotes.every((quote) => quote.updatedAt === now && quote.price === 1.23456789)).toBe(true);
  });

  it.each(["headers", "body"])("bounds stalled %s independently of provider abort cooperation and clears the shared request", async (phase) => {
    let signal: AbortSignal | undefined;
    const fetchMock = vi.fn((_input: unknown, init?: RequestInit) => {
      signal = init?.signal ?? undefined;
      return phase === "headers"
        ? new Promise<Response>(() => undefined)
        : Promise.resolve(new Response(new ReadableStream({ start() {} })));
    });
    vi.stubGlobal("fetch", fetchMock);
    const { getCryptoMarketSnapshot, MARKET_PROVIDER_TIMEOUT_MS } = await import("./crypto-market-snapshot");
    const first = getCryptoMarketSnapshot();
    const second = getCryptoMarketSnapshot();
    const results = Promise.allSettled([first, second]);
    await vi.advanceTimersByTimeAsync(MARKET_PROVIDER_TIMEOUT_MS);
    expect((await results).every((item) => item.status === "rejected")).toBe(true);
    expect(signal?.aborted).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(15_001);
    fetchMock.mockResolvedValue(response(rows()));
    expect((await getCryptoMarketSnapshot()).quotes).toHaveLength(15);
  });

  it.each([
    new Response("synthetic provider failure", { status: 503 }),
    new Response("{not valid json", { status: 200 }),
    new Response("x".repeat(65_537), { status: 200 }),
    new Response("{}", { status: 200, headers: { "content-length": "65537" } }),
  ])("rejects failed, malformed or oversized provider responses without returning fabricated prices", async (providerResponse) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(providerResponse));
    const { getCryptoMarketSnapshot } = await import("./crypto-market-snapshot");
    await expect(getCryptoMarketSnapshot()).rejects.toThrow("temporarily unavailable");
  });
});
