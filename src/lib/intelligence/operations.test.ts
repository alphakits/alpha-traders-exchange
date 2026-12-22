// @vitest-environment node
import { expect, it, vi } from "vitest";
import type { Pool } from "pg";
import { workerLimits, coverage, usageWarnings } from "./operations";
import { snapshot } from "./snapshot";

const limits = { maxCalls: 4000, maxBytes: 10000, maxStorage: 50000 };
const stats = { limits, requests: 3200, bytes: 7999, dbBytes: 50000, p50:null, p95:null,
  samples:0, alerts:0, events:0, workerAt:null, monthlyUsd:null };

it("preserves the date without assigning a false delay to a noon placeholder",async()=>{
  const entry={source:"UN peace and security",kind:"report",category:"politics",latencyMs:1500000,
    detectedAt:"2026-12-16T12:25:00.000Z",publishedAt:"2026-12-16T12:00:00.000Z"};
  const query=vi.fn().mockResolvedValue({rows:[{stats:{},events:[entry]}]});
  const result=await snapshot({query} as unknown as Pool,new URLSearchParams(),"owner");
  expect(result.events[0]).toMatchObject({publishedAt:"2026-12-16",latencyMs:null});
  expect(entry.latencyMs).toBe(1500000);
});

it("validates the checkpoint limits without substituting defaults", () => {
  expect(workerLimits(undefined)).toBeUndefined();
  expect(workerLimits({ ...limits, maxBytes: -1 })).toBeUndefined();
  expect(workerLimits({ ...limits, maxCalls: "4000" })).toBeUndefined();
  expect(workerLimits({ ...limits, maxStorage: Number.NaN })).toBeUndefined();
  expect(workerLimits({ ...limits, seconds: 123 })).toEqual(limits);
  expect(usageWarnings({ ...stats, limits:undefined })).toEqual([]);
});

it("warns at 80% without rounding early and handles disabled budgets", () => {
  expect(usageWarnings(stats)).toEqual(["Daily requests at 80%", "Intelligence storage at or above the limit"]);
  expect(usageWarnings({ ...stats, bytes:9999, requests:0, dbBytes:0 })).toEqual(["Daily data intake at 99%"]);
  expect(usageWarnings({ ...stats, limits: {...limits, maxBytes:0} })).toContain("Daily data intake disabled by configured limit");
});

it("keeps unavailable coverage distinct from zero timely releases", () => {
  expect(coverage(0,0)).toBe("No timed data");
  expect(coverage(4,3)).toBe("No timed data");
  expect(coverage(0,3)).toBe("0 of 3 · 0.0%");
  expect(coverage(2,3)).toBe("2 of 3 · 66.7%");
});

it("includes only selected worker limits and separated coverage in the snapshot", async () => {
  const query = vi.fn().mockResolvedValue({rows:[{stats: {officialTimely:1, officialTimed:4},
    usage_sample:{...limits, raw:"private"}, requests:12, bytes:45, db_bytes:78}]});
  const result = await snapshot({query} as unknown as Pool,new URLSearchParams(),"owner");
  expect(result.stats.limits).toEqual(limits);
  expect(result.stats.officialTimely).toBe(1);
  expect(query).toHaveBeenCalledOnce();
  const sql = query.mock.calls[0][0];
  expect(sql).toContain("payload->>'kind'='official' and latency <= 300000");
  expect(sql).toContain("payload->>'kind'='report' and latency <= 300000");
  expect(sql).toContain("latency >= 0 and not (payload ? 'backfill')");
  expect(sql).toContain("payload->>'category' in ('macro','news','security','regulation','politics')");
});

it("does not confuse source age with the interval between reads",async()=>{
  const {sampleAge}=await import("./operations");
  const now=Date.parse("2026-12-16T18:00:00Z");
  expect(sampleAge("2026-12-16T17:59:50.000Z",now)).toBe(10000);
  expect(sampleAge("2026-12-16T12:00:00Z",now)).toBe(21600000);
  for(const stamp of [null,undefined,"","2026-12-16","2026-11-31T12:00:00Z","2026-12-16T18:00:01.000Z"])
    expect(sampleAge(stamp,now)).toBeNull();
});
it("separates news quantiles from high-volume ticks and excludes date placeholders",async()=>{
  const query=vi.fn().mockResolvedValue({rows:[{stats:{newsP50:null,newsP95:null,newsSamples:0}}]});
  const result=await snapshot({query} as unknown as Pool,new URLSearchParams(),"");
  expect(result.stats.newsSamples).toBe(0);
  expect(result.stats.newsP50).toBeNull();
  const sql=query.mock.calls[0][0];
  expect(sql).toContain("'newsP95',percentile_disc(.95)");
  expect(sql).toContain("'newsP50',percentile_disc(.50)");
  expect(sql).toContain("payload->>'kind' in ('official','report')");
  expect(sql).toContain("UN peace and security");
  expect(sql).not.toContain("using(enrolled)");
});
