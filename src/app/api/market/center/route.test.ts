// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MarketSnapshot } from "@/types/market";

const mocks = vi.hoisted(() => ({ snapshot: vi.fn() }));
vi.mock("@/lib/market-service", () => ({ getMarketSnapshot: mocks.snapshot }));
import { GET } from "./route";
import { GET as getRate } from "@/app/api/alpha-exchange/market-rate/route";

const liveSnapshot: MarketSnapshot = {
  status: "live",
  stale: false,
  updatedAt: "2026-10-27T01:47:55.697Z",
  unavailablePairs: [],
  pairs: {
    btcUsdt: { key: "btcUsdt", label: "BTC / USDT", price: 80242, changePercent: null, source: "binance" },
    ethUsdt: { key: "ethUsdt", label: "ETH / USDT", price: 2328.21, changePercent: null, source: "binance" },
    usdtIls: {
      key: "usdtIls", label: "USD / ILS", price: 3.0734, changePercent: null,
      source: "WISE:USDILS", quotedAt: "2026-10-27T01:47:01.000Z",
      validUntil: "2026-10-27T01:49:01.000Z", quoteStatus: "live",
    },
  },
};

describe("market center timing diagnostics", () => {
  beforeEach(() => vi.resetAllMocks());
  afterEach(() => vi.restoreAllMocks());

  it("separates snapshot lookup from response construction without changing the public response", async () => {
    vi.spyOn(performance, "now")
      .mockReturnValueOnce(100)
      .mockReturnValueOnce(103)
      .mockReturnValueOnce(128)
      .mockReturnValueOnce(132);
    mocks.snapshot.mockResolvedValue(liveSnapshot);

    const response = await GET();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ snapshot: liveSnapshot });
    expect(response.headers.get("cache-control")).toBe("no-store, max-age=0");
    expect(response.headers.get("server-timing")).toBe("market;dur=32.0, snapshot;dur=25.0");
    expect(response.headers.get("x-market-route-ms")).toBe("32.0");
    expect(mocks.snapshot).toHaveBeenCalledExactlyOnceWith();
  });

  it("preserves degraded and expired FX status instead of making a stale quote look live", async () => {
    const degraded: MarketSnapshot = {
      ...liveSnapshot,
      status: "degraded",
      stale: true,
      unavailablePairs: ["usdtIls"],
      pairs: {
        ...liveSnapshot.pairs,
        usdtIls: { ...liveSnapshot.pairs.usdtIls, quoteStatus: "stale" },
      },
    };
    mocks.snapshot.mockResolvedValue(degraded);

    const response = await GET();

    expect(await response.json()).toEqual({ snapshot: degraded });
    expect(response.headers.get("cache-control")).toBe("no-store, max-age=0");
    expect(response.headers.get("server-timing")).toMatch(/^market;dur=\d+\.\d, snapshot;dur=\d+\.\d$/);
  });

  it("propagates snapshot failures without fabricating a successful response", async () => {
    const failure = new Error("synthetic snapshot failure");
    mocks.snapshot.mockRejectedValue(failure);

    await expect(GET()).rejects.toBe(failure);
    expect(mocks.snapshot).toHaveBeenCalledExactlyOnceWith();
  });
});

describe("Exchange reference rate", () => {
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

  it("does not advertise a cached reference as current after expiry", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse(liveSnapshot.updatedAt));
    mocks.snapshot.mockResolvedValue(liveSnapshot);
    const valid = await getRate();
    expect(valid.status).toBe(200);
    expect(valid.headers.get("cache-control")).toContain("no-store");
    expect(await valid.json()).toEqual({ rate: liveSnapshot.pairs.usdtIls.price, market: liveSnapshot });
    vi.advanceTimersByTime(120_000);
    const expired = await getRate();
    expect(expired.status).toBe(503);
    expect(expired.headers.get("cache-control")).toContain("no-store");
    expect(expired.headers.get("retry-after")).toBeTruthy();
    expect(await expired.json()).toMatchObject({ rate: null, code: "MARKET_REFERENCE_UNAVAILABLE" });
  });

  it("still serves a valid closed-market reference when only a crypto feed is unavailable", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse(liveSnapshot.updatedAt));
    const closed = {
      ...liveSnapshot, status: "degraded", stale: true, unavailablePairs: ["btcUsdt"],
      pairs: { ...liveSnapshot.pairs, usdtIls: { ...liveSnapshot.pairs.usdtIls, quoteStatus: "closed" } },
    };
    mocks.snapshot.mockResolvedValue(closed);
    const valid = await getRate();
    expect(valid.status).toBe(200);
    expect(await valid.json()).toEqual({ rate: closed.pairs.usdtIls.price, market: closed });
    mocks.snapshot.mockResolvedValue({ ...closed, unavailablePairs: ["usdtIls"] });
    expect((await getRate()).status).toBe(503);
  });
});
