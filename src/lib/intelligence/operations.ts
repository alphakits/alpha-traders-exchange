import type { Snapshot } from "./types";

// Check age and publication age are independent of notification delivery time.
export function sampleAge(stamp:string|null|undefined,now:number) {
  if(!stamp||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(stamp))return null;
  const ms=Date.parse(stamp);
  if(!Number.isFinite(now)||!Number.isFinite(ms)||ms>now||new Date(ms).toISOString().slice(0,19)!==stamp.slice(0,19))return null;
  return now-ms;
}

export function workerLimits(sample: unknown) {
  if (!sample || typeof sample !== "object") return undefined;
  const { maxCalls, maxBytes, maxStorage } = sample as Record<string, unknown>;
  const valid = (value: unknown): value is number =>
    typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
  if (!valid(maxCalls) || !valid(maxBytes) || !valid(maxStorage)) return undefined;
  return { maxCalls, maxBytes, maxStorage };
}

export function usageWarnings(stats: Snapshot["stats"]) {
  const limits = stats.limits;
  if (!limits) return [];
  const items = [
    ["Daily requests", stats.requests, limits.maxCalls],
    ["Daily data intake", stats.bytes, limits.maxBytes],
    ["Intelligence storage", stats.dbBytes, limits.maxStorage],
  ] as const;
  return items.flatMap(([label, used, limit]) => {
    if (limit === 0) return [label + " disabled by configured limit"];
    if (!Number.isFinite(used) || used < 0) return [label + " unavailable"];
    if (used >= limit) return [label + " at or above the limit"];
    return used >= limit * 0.8 ? [label + " at " + Math.floor(used * 100 / limit) + "%"] : [];
  });
}

export function coverage(timely?: number, timed?: number) {
  if (timed == null || timely == null || !Number.isSafeInteger(timed) || !Number.isSafeInteger(timely)
    || timed < 1 || timely < 0 || timely > timed) return "No timed data";
  return timely.toLocaleString() + " of " + timed.toLocaleString() + " · " +
    (100 * timely / timed).toFixed(1) + "%";
}
