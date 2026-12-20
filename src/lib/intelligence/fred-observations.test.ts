// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { marketPollers } from "./markets";
import type { Read } from "./types";
import { sourceHealth } from "./engine";
import { Meter, Problem, Transport } from "./transport";

const now = Date.parse("2026-12-18T16:00:00Z");
const key = "a1".repeat(16);
const poller = (name = "Nasdaq") => marketPollers().find(p => p.name === "FRED " + name)!;
const previous = { date: "2026-12-16", value: "100.45" };
const latest = { date: "2026-12-18", value: "103.75" };
const response = (overrides = {}) => JSON.stringify({
  units: "lin", output_type: 1, file_type: "json", order_by: "observation_date", sort_order: "desc",
  count: 15, offset: 0, limit: 10, observations: [latest, { date: "2026-12-17", value: "." }, previous],
  ...overrides,
});

beforeEach(() => {
  vi.useFakeTimers().setSystemTime(now);
  vi.stubEnv("INTELLIGENCE_FRED_API_KEY", key);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it.each([["S&P 500", "SP500", "pts"], ["Nasdaq", "NASDAQCOM", "pts"], ["WTI", "DCOILWTICO", "USD"]])(
  "uses the official API for %s with private, bounded reads and date-only reference points", async (symbol, series, currency) => {
    const p = poller(symbol);
    const read = vi.fn<Read>().mockResolvedValue(response());
    const batch = await p.poll(read);
    expect(read).toHaveBeenCalledOnce();
    const url = new URL(read.mock.calls[0][0]);
    expect(url.origin + url.pathname).toBe("https://api.stlouisfed.org/fred/series/observations");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      series_id: series, api_key: key, file_type: "json", observation_start: "2026-11-27",
      limit: "10", sort_order: "desc", units: "lin", output_type: "1",
    });
    expect(batch.quotes).toEqual([{ symbol, price: 103.75, currency, source: "FRED daily", at: latest.date,
      changePct: expect.closeTo((103.75 / 100.45 - 1) * 100, 8) }]);
    expect(batch.signals).toEqual([]);
    batch.onSaved?.();
    vi.setSystemTime(now + 4 * 86400000);
    const update = await p.poll(async () => response({ observations: [{ date: "2026-12-21", value: "112.11" }, latest] }));
    expect(update.signals).toHaveLength(1);
    expect(update.signals?.[0]).toMatchObject({ publishedAt: null, url: "https://fred.stlouisfed.org/series/" + series });
    expect(JSON.stringify(update)).not.toContain(key);
  },
);

it.each([undefined, "  "])("retains the CSV path with no configured key (%s)", async blank => {
  vi.stubEnv("INTELLIGENCE_FRED_API_KEY", blank);
  const read = vi.fn<Read>().mockResolvedValue("observation_date,NASDAQCOM\n2026-12-16,100.45\n2026-12-17,.\n2026-12-18,103.75");
  const batch = await poller().poll(read);
  expect(read).toHaveBeenCalledExactlyOnceWith("https://fred.stlouisfed.org/graph/fredgraph.csv?id=NASDAQCOM&cosd=2026-11-27");
  expect(batch.quotes?.[0]).toMatchObject({ symbol: "Nasdaq", at: latest.date, price: 103.75 });
});

it.each(["short", key.toUpperCase(), "x".repeat(31) + "&"])("rejects malformed configuration before dispatch", async invalid => {
  vi.stubEnv("INTELLIGENCE_FRED_API_KEY", invalid);
  const read = vi.fn();
  await expect(poller().poll(read)).rejects.toThrow("Invalid FRED API key");
  expect(read).not.toHaveBeenCalled();
});

it.each([
  { units: "chg" }, { output_type: 2 }, { offset: 1 }, { observations: [] }, { observations: [latest] },
  { observations: [latest, latest] }, { observations: [previous, latest] },
  { observations: [{ ...latest, date: "2026-12-19" }, previous] },
  { observations: [latest, { ...previous, date: "2026-11-31" }] },
  { observations: [latest, { ...previous, date: "2025-12-15" }] },
  { observations: [{ date: "2026-12-02", value: "1" }, { date: "2026-12-01", value: "1" }] },
  { observations: [latest, { ...previous, value: "." }] },
  { observations: [latest, { ...previous, value: "NaN" }] },
  { observations: [latest, { ...previous, value: "0" }] },
  { observations: [latest, { ...previous, value: ["100.45"] }] },
  { observations: Array.from({ length: 11 }, (_, i) => ({ date: "2026-12-" + String(18-i).padStart(2, "0"), value: "1" })) },
])("rejects unverified dates, units, sizes or values %#", async overrides => {
  await expect(poller().poll(async () => response(overrides))).rejects.toThrow();
});

it.each(["body", "network", "label"])("redacts a key echoed by the %s and never retries via CSV", async source => {
  const read = vi.fn(async (url: string) => {
    if (source === "network") throw new Error("Cannot fetch " + url);
    if (source === "label") throw new Problem("Rejected " + url);
    return key + " is not JSON";
  });
  const result = await poller().poll(read).catch((error: Error) => error);
  expect(result).toBeInstanceOf(Error);
  expect(String(result)).not.toContain(key);
  expect((result as Error).stack).not.toContain(key);
  expect(read).toHaveBeenCalledOnce();
});

it("keeps safe transport status and backoff intact", async () => {
  const read = vi.fn(async () => { throw new Problem("HTTP 429", 1800000); });
  await expect(poller().poll(read)).rejects.toMatchObject({ label: "HTTP 429", delay: 1800000 });
  expect(read).toHaveBeenCalledOnce();
});

it("never keeps private FRED response bodies or validators and never follows a redirect", async () => {
  const send = vi.fn<typeof fetch>().mockImplementation(async () =>
    new Response(response({ echoed: key }), { headers: { etag: key } }));
  const transport = new Transport(new Meter(), send);
  const p = poller();
  const health = sourceHealth(p.name);
  await p.poll(transport.reader(health));
  vi.setSystemTime(now + 1000);
  await p.poll(transport.reader(health));
  expect(transport["cache"].size).toBe(0);
  expect(send.mock.calls[1][1]?.redirect).toBe("error");
  expect(send.mock.calls[1][1]?.headers).not.toHaveProperty("If-None-Match");
  expect(health.requests).toBe(2);
  expect(JSON.stringify(health)).not.toContain(key);
});
