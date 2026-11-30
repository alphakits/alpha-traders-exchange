// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { createCommissionNetworkAvailabilityCache } from "./commission-network-availability";
afterEach(() => vi.useRealTimers());

it("shares one readiness probe across 500 simultaneous seller reads", async () => {
  const available = createCommissionNetworkAvailabilityCache();
  const pool = {};
  const probe = vi.fn(async () => ({ privateRoute: "not cached" }));
  expect(await Promise.all(Array.from({ length: 500 }, () => available(pool, "BEP20:active", probe))))
    .toEqual(Array.from({ length: 500 }, () => true));
  expect(probe).toHaveBeenCalledOnce();
  expect(await available(pool, "BEP20:active", probe)).toBe(true);
  expect(probe).toHaveBeenCalledOnce();
});

it("returns a fast ready rail while bounding a slow rail and reuses its completed probe next poll", async () => {
  vi.useFakeTimers();
  const available = createCommissionNetworkAvailabilityCache();
  const pool = {};
  let finish!: () => void;
  const slow = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
  const fast = vi.fn(async () => undefined);
  const states = Promise.all([available(pool, "TRC20:active", fast), available(pool, "BEP20:active", slow)]);
  await vi.advanceTimersByTimeAsync(2_000);
  expect(await states).toEqual([true, false]);
  const repeated = available(pool, "BEP20:active", slow);
  await vi.advanceTimersByTimeAsync(2_000);
  expect(await repeated).toBe(false);
  expect(slow).toHaveBeenCalledOnce();
  finish();
  await vi.advanceTimersByTimeAsync(0);
  expect(await available(pool, "BEP20:active", slow)).toBe(true);
  expect(slow).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it("refreshes readiness after 30 seconds without returning expired success", async () => {
  let now = 0;
  const available = createCommissionNetworkAvailabilityCache({ now: () => now });
  const pool = {};
  const probe = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(Error("provider outage"));
  expect(await available(pool, "ERC20:active", probe)).toBe(true);
  now = 29_999;
  expect(await available(pool, "ERC20:active", probe)).toBe(true);
  now = 30_000;
  expect(await available(pool, "ERC20:active", probe)).toBe(false);
  expect(probe).toHaveBeenCalledTimes(2);
});

it("retries failed availability after a short interval and handles synchronous errors", async () => {
  let now = 0;
  const available = createCommissionNetworkAvailabilityCache({ now: () => now });
  const pool = {};
  const probe = vi.fn().mockImplementationOnce(() => { throw Error("unavailable"); }).mockResolvedValueOnce(undefined);
  expect(await available(pool, "BEP20:active", probe)).toBe(false);
  now = 4_999;
  expect(await available(pool, "BEP20:active", probe)).toBe(false);
  now = 5_000;
  expect(await available(pool, "BEP20:active", probe)).toBe(true);
  expect(probe).toHaveBeenCalledTimes(2);
});

it("isolates different pools, rails and eligibility configurations", async () => {
  const available = createCommissionNetworkAvailabilityCache();
  const first = {}, second = {};
  const probe = vi.fn(async () => undefined);
  await Promise.all([available(first, "TRC20:active", probe), available(first, "BEP20:active", probe),
    available(second, "TRC20:active", probe), available(first, "TRC20:changed-policy", probe)]);
  expect(probe).toHaveBeenCalledTimes(4);
});
