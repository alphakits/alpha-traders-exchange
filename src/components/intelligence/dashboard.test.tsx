import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import Dashboard from "./dashboard";

const start = Date.parse("2026-12-20T12:00:00Z");
const at = (delta:number) => new Date(start + delta).toISOString();
const advance = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const snapshot = {
  stats: { workerAt: at(-3_000) },
  health: [{ name: "Test", lastSuccess: at(-8_000), nextAttempt: at(20_000) }],
  quotes: [{ source: "Test", symbol: "BTC", currency: "USD", price: 42, at: at(-20_000) }],
  calendar: [{ source: "Test", id: "soon", title: "Test release", at: at(60_000), url: "" }],
  events: [], sensitivity: "high",
};
function reply(stamp?:string) {
  return Response.json(snapshot, { headers: stamp ? { "X-Alpha-News-Time": stamp } : {} });
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it.each([-16, 16])("corrects a %i minute owner clock while keeping the private snapshot deadline local", async minutes => {
  vi.setSystemTime(start + minutes * 60_000);
  const read = vi.fn().mockResolvedValueOnce(reply(String(start)))
    .mockResolvedValue(new Response(null, { status: 503, headers: { "Retry-After": "100" } }));
  vi.stubGlobal("fetch", read);
  render(<Dashboard/>);
  await advance();
  expect(screen.getByText("Worker online")).toBeTruthy();
  expect(screen.getByText("20.0 s ago")).toBeTruthy();
  expect(screen.getByText("00:01:00")).toBeTruthy();
  await advance(7_999);
  expect(read).toHaveBeenCalledOnce();
  expect(screen.getByText("00:00:53")).toBeTruthy();
  await advance(1);
  expect(read).toHaveBeenCalledTimes(2);
  expect(screen.getByText("Offline")).toBeTruthy();
  await advance(81_999);
  expect(screen.getByText("No scheduled events available.")).toBeTruthy();
  expect(screen.getByRole("group", { name: /Market prices/ })).toBeTruthy();
  await advance(1);
  expect(screen.queryByRole("group", { name: /Market prices/ })).toBeNull();
  expect(read).toHaveBeenCalledTimes(2);
});

it.each([undefined, "invalid"])("uses device time without a usable server timestamp (%s)", async stamp => {
  vi.setSystemTime(start + 5_000);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(reply(stamp)));
  render(<Dashboard/>);
  await advance();
  expect(screen.getByText("25.0 s ago")).toBeTruthy();
  expect(screen.getByText("00:00:55")).toBeTruthy();
});

it("counts time spent reading a slow body and clears the snapshot on denial", async () => {
  vi.setSystemTime(start + 16 * 60_000);
  const slow = reply(String(start));
  vi.spyOn(slow, "json").mockImplementation(() => new Promise(resolve => setTimeout(() => resolve(snapshot), 4_000)));
  const read = vi.fn().mockResolvedValueOnce(slow).mockResolvedValueOnce(new Response(null, { status: 403 }));
  vi.stubGlobal("fetch", read);
  render(<Dashboard/>);
  await advance(4_000);
  expect(screen.getByText("00:00:56")).toBeTruthy();
  expect(screen.getByText("24.0 s ago")).toBeTruthy();
  await advance(8_000);
  expect(screen.getByRole("alert").textContent).toContain("Owner authorization required");
  expect(screen.queryByRole("group", { name: /Market prices/ })).toBeNull();
});
