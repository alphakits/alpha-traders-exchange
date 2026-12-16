import type { Observation } from "./types";

// Mirror the sampler's eligibility checks for historical rows, including
// social posts that may have been stored with an incorrect status.
export function canBenchmark(event:{kind:string;status:string;category:string}):boolean {
  return ["official","report","measurement"].includes(event.kind) &&
    (event.status === "confirmed" || event.status === "developing") &&
    typeof event.category === "string" && event.category !== "social" && event.category !== "health";
}

type Reading = {
  published?: unknown;
  detectedAt?: unknown;
  beforeAt?: unknown;
  before?: unknown;
  afterAt?: unknown;
  after?: unknown;
};

// PostgreSQL emits timestamptz as ISO strings with offsets and up to six
// fractional digits. Keep microseconds for comparisons at window boundaries.
function instant(value: unknown): number {
  if (typeof value !== "string") return NaN;
  const match = /^(\d{4}-\d\d-\d\d)T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.(\d{1,6}))?(?:Z|[+-](?:(?:0\d|1[0-3]):[0-5]\d|14:00))$/.exec(value);
  if (!match) return NaN;
  const day = Date.parse(match[1] + "T00:00:00Z");
  // Date.parse alone silently rolls dates such as February 30 into March.
  if (!Number.isFinite(day) || new Date(day).toISOString().slice(0, 10) !== match[1]) return NaN;
  const micros = Date.parse(value) * 1000 + Number((match[2] ?? "").padEnd(6, "0").slice(3));
  return Number.isSafeInteger(micros) ? micros : NaN;
}

/** Mirror the sampling constraints in reactions.ts on both API read paths.
 * A BTC move over this window does not imply causation or any other asset's move.
 */
export function observedBtc(row: Reading, now: number): Observation | undefined {
  const {before, after} = row;
  if (typeof before !== "number" || typeof after !== "number" ||
      !Number.isFinite(before) || !Number.isFinite(after) || before <= 0 || after <= 0) return;
  const published = instant(row.published);
  const detected = instant(row.detectedAt);
  const start = instant(row.beforeAt);
  const end = instant(row.afterAt);
  const interval = end - start;
  if (![published, detected, start, end, now * 1000].every(Number.isSafeInteger) ||
      detected < published || detected - published > 900_000_000 ||
      start < detected || start - detected > 30_000_000 ||
      interval < 300_000_000 || interval > 330_000_000 || end > now * 1000) return;
  const change = ((after - before) / before) * 100;
  if (!Number.isFinite(change)) return;
  // A small but nonzero price move must not be reported as flat.
  const percent = Number(change.toFixed(3)) || Number(change.toPrecision(2));
  return {percent, seconds:Math.round(interval / 1_000_000)};
}
