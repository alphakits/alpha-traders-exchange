// @vitest-environment node
import type { Pool } from "pg";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MARKET_ASSETS } from "../crypto-market-data";
import { Engine, sourceHealth } from "./engine";
import * as store from "./store";

const now = Date.parse("2026-12-18T16:00:00Z");
let markets: typeof import("./markets");
beforeEach(async () => {
  // The two Binance transports deliberately share a process-local history.
  vi.stubEnv("INTELLIGENCE_FRED_API_KEY", undefined);
  vi.resetModules();
  markets = await import("./markets");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

// Use the actual poll/commit boundary, with no network or database connection.
function fixture(name: string) {
  vi.useFakeTimers().setSystemTime(now);
  const poller = markets.marketPollers().find(p => p.name === name)!;
  const engine = new Engine({} as Pool, [poller], []);
  const health = { ...sourceHealth(name), lastSuccess: new Date(now - 120000).toISOString() };
  Object.assign(engine, { running: true, leaseDeadline: now + 45000 });
  const reader = vi.spyOn(engine.http, "reader");
  const save = vi.spyOn(store, "saveBatch").mockResolvedValue(1);
  async function poll(raw: string) {
    reader.mockReturnValue(async () => raw);
    await engine["poll"](poller, health);
  }
  return { save, poll, health, engine };
}

const bybit = (stamp: number, oi: number, rate: string) => JSON.stringify({
  retCode: 0, time: stamp,
  result: { category: "linear", list: [{
    symbol: "BTCUSDT", lastPrice: "102", openInterest: String(oi), fundingRate: rate,
    nextFundingTime: String(now + 600000), price24hPcnt: "0.01",
  }] },
});
const gold = (stamp: number, price: number) => JSON.stringify({
  symbol: "XAU", currency: "USD", price, updatedAt: new Date(stamp).toISOString(),
});
const forex = (from: string, to: string, price: number) => {
  const values = (eur: number) => ({ EUR: eur, GBP: 1, SEK: 1, JPY: 1, CAD: 1, CHF: 1, CNY: 1, ILS: 1, RON: 1, AUD: 1 });
  return JSON.stringify({ amount: 1, base: "USD", rates: { [from]: values(1), [to]: values(price) } });
};
const snapshots = (stamp: number, btc: number, change = 1, lastStamp = stamp) => JSON.stringify(
  MARKET_ASSETS.map(({ symbol }, index) => ({
    symbol, lastPrice: symbol === "BTCUSDT" ? btc : 100, priceChangePercent: change,
    closeTime: index === MARKET_ASSETS.length - 1 ? lastStamp : stamp,
  })),
);

it.each([
  ["Bybit BTC perpetual", bybit(now-90000, 100, "0"), bybit(now-35000, 102, "0.0004"), ["oi:BTCUSDT:", "funding:BTCUSDT:"]],
  ["Gold API", gold(now-90000, 100), gold(now-30000, 101), ["price:XAU:"]],
  ["FRED Nasdaq", "observation_date,NASDAQCOM\n2026-12-16,100\n2026-12-17,100",
    "observation_date,NASDAQCOM\n2026-12-17,100\n2026-12-18,102", ["daily:Nasdaq:"]],
  ["Frankfurter FX", forex("2026-12-16", "2026-12-17", 1), forex("2026-12-17", "2026-12-18", 1.02), ["daily:USD/EUR:", "daily:DXY proxy:"]],
  ["Binance snapshots", snapshots(now-110000, 100), snapshots(now-95000, 101), ["price:BTC:"]],
] as const)("replays %s after a rejected write, without repeating a committed move", async (name, first, moved, prefixes) => {
  const { poll, save, health } = fixture(name);
  await poll(first);
  save.mockRejectedValueOnce(new Error("storage"));
  await poll(moved);
  expect(health.failures).toBe(1);
  const attempted = save.mock.calls[1][1];
  expect(attempted.signals?.map(s => s.externalId)).toEqual(prefixes.map(prefix => expect.stringMatching(new RegExp("^" + prefix))));
  expect(Object.values(attempted).some(value => typeof value === "function")).toBe(false);
  await poll(moved);
  expect(health.failures).toBe(0);
  expect(save.mock.calls[2][1]).toEqual(attempted);
  await poll(moved);
  expect(save.mock.calls.slice(3).flatMap(call => call[1].signals ?? [])).toEqual([]);
});

it("does not base a later Bybit move on a failed funding or open interest change", async () => {
  const { poll, save } = fixture("Bybit BTC perpetual");
  await poll(bybit(now-110000, 100, "0"));
  save.mockRejectedValueOnce(new Error("storage"));
  await poll(bybit(now-55000, 102, "0.0004"));
  await poll(bybit(now, 102.2, "0.0004"));
  const signals = save.mock.calls[2][1].signals!;
  expect(signals.map(s => s.headline)).toEqual(["BTC perpetual open interest up 2.20% in 110s", "BTC perpetual funding rate +0.0400%"]);
});

it("does not invent a daily comparison after a failed first write", async () => {
  const { poll, save } = fixture("FRED Nasdaq");
  save.mockRejectedValueOnce(new Error("storage"));
  await poll("observation_date,NASDAQCOM\n2026-12-16,100\n2026-12-17,100");
  await poll("observation_date,NASDAQCOM\n2026-12-17,100\n2026-12-18,102");
  expect(save.mock.calls[1][1].signals).toEqual([]);
});

function ticker(stamp: number, price: number) {
  const stream = markets.marketStreams().find(s => s.name === "Binance spot stream")!;
  const t = Math.floor(stamp / 60000) * 60000;
  return stream.parse(JSON.stringify({
    stream: "btcusdt@kline_1m",
    data: { e: "kline", E: stamp, s: "BTCUSDT", k: { s: "BTCUSDT", i: "1m", t, T: t + 59999, x: false, c: String(price) } },
  }));
}

it("does not consume valid Binance pairs when a later quote fails time validation", async () => {
  const { poll, save, health } = fixture("Binance snapshots");
  await poll(snapshots(now-82000, 100, 1, now+6000));
  expect(health.failures).toBe(1);
  expect(save).not.toHaveBeenCalled();
  await poll(snapshots(now-82000, 100));
  expect(save.mock.calls[0][1].quotes).toHaveLength(MARKET_ASSETS.length);
});

it.each([true, false])("preserves newer websocket data across an overlapping REST write (success=%s)", async success => {
  const offset = 25000;
  const { poll, save, health } = fixture("Binance snapshots");
  const stamp = now - offset;
  await poll(snapshots(stamp-10000, 100, 1));
  let overlap: ReturnType<typeof ticker> | undefined;
  save.mockImplementationOnce(async () => {
    overlap = ticker(stamp+1000, 101);
    if (!success) throw new Error("storage");
    return 1;
  });
  await poll(snapshots(stamp, 101, 2));
  expect(health.failures).toBe(success ? 0 : 1);
  expect(overlap?.signals).toEqual([]);
  expect(ticker(stamp, 100).quotes).toBeUndefined();
  const next = ticker(stamp+2000, 101);
  expect(next.quotes?.[0].changePct).toBe(success ? 2 : 1);
  expect(next.signals?.length).toBe(success ? 0 : 1);
});

it("releases provisional samples when the lease expires during a save", async () => {
  const { poll, save, engine, health } = fixture("Binance snapshots");
  await poll(snapshots(now-20000, 100));
  const previous = { ...health };
  save.mockImplementationOnce(async () => {
    Object.assign(engine, { leaseDeadline: now });
    return 0;
  });
  const latest = snapshots(now-5000, 101);
  await poll(latest);
  expect(health).toEqual(previous);
  Object.assign(engine, { leaseDeadline: now+45000 });
  await poll(latest);
  expect(save.mock.calls[2][1]).toEqual(save.mock.calls[1][1]);
  expect(save.mock.calls[2][1].signals).toHaveLength(1);
});

it("does not undo a later independent WebSocket crossing on a rejected REST write", async () => {
  const { poll, save } = fixture("Binance snapshots");
  await poll(snapshots(now-30000, 100));
  let crossing: ReturnType<typeof ticker> | undefined;
  save.mockImplementationOnce(async () => {
    crossing = ticker(now-9000, 102);
    throw new Error("storage");
  });
  await poll(snapshots(now-10000, 101));
  expect(crossing?.signals).toHaveLength(1);
  expect(ticker(now-8000, 102).signals).toEqual([]);
});

it("does not rearm the Bybit funding threshold on an unsaved return to normal", async () => {
  const { poll, save } = fixture("Bybit BTC perpetual");
  await poll(bybit(now-110000, 100, "0.0004"));
  save.mockRejectedValueOnce(new Error("storage"));
  await poll(bybit(now-55000, 100, "0"));
  await poll(bybit(now, 100, "0.0004"));
  expect(save.mock.calls[2][1].signals).toEqual([]);
});
