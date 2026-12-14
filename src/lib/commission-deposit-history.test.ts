// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Pool } from "pg";
import { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { discoverCommissionHistory, postgresCommissionHistoryStore } from "./commission-deposit-history";
import { readTronFeeStorageReady } from "./commission-tron-storage";
import { scanBep20CommissionDeposits, scanTronCommissionDeposits, type CommissionDeposit, type DepositScanProgress } from "./commission-deposit-discovery";
import { CANONICAL_TRC20_COMMISSION_WALLET, OFFICIAL_TRON_USDT_CONTRACT } from "./commission-config";

const migration = readFileSync(resolve("supabase/migrations/20261017212857_commission_deposit_scan_progress.sql"), "utf8");
let db: PGlite;
const unavailable = async () => ({ configured: false, complete: false, pages: 0, deposits: [] });
const empty = async () => ({ configured: true, complete: true, pages: 1, deposits: [] });
const receipt = (extra = {}): CommissionDeposit => ({ network: "TRC20", signature: "a".repeat(64), payer: "synthetic", amountMicros: 100_000_000, timestamp: 100_000, ...extra });
const store = () => postgresCommissionHistoryStore(db as unknown as Pick<Pool, "query">);
beforeEach(async () => { db = new PGlite(); await db.exec("CREATE SCHEMA alpha_exchange"); await db.exec(migration); }, 30_000);
afterEach(async () => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); await db.close(); });

describe("durable receiving history", () => {
  it("requires all route migrations and enforced recipient triggers for a new-route checkout", async () => {
    const pool = db as unknown as Pick<Pool, "query">;
    expect(await readTronFeeStorageReady(pool)).toBe(false);
    await db.exec(readFileSync(resolve("supabase/migrations/20261127000100_recipient_bound_commission_scan_scope.sql"), "utf8"));
    expect(await readTronFeeStorageReady(pool)).toBe(false);
    await db.exec("CREATE TABLE alpha_exchange.commissions(id text PRIMARY KEY, payload jsonb); CREATE TABLE alpha_exchange.audit_logs(id text PRIMARY KEY, payload jsonb)");
    await db.exec(readFileSync(resolve("supabase/migrations/20261127020000_onchain_checkout_recipient_guard.sql"), "utf8"));
    expect(await readTronFeeStorageReady(pool)).toBe(false);
    await db.exec(readFileSync(resolve("supabase/migrations/20261127020100_retire_legacy_commission_instructions.sql"), "utf8"));
    expect(await readTronFeeStorageReady(pool)).toBe(true);
    await db.exec("ALTER TABLE alpha_exchange.commissions DISABLE TRIGGER check_onchain_fee_settlement");
    expect(await readTronFeeStorageReady(pool)).toBe(false);
  });
  it.each(["legacy", "checkout"] as const)("restarts a too-new %s checkpoint, then resumes only its retired range and discovers late indexing", async scope => {
    const dbStore = store();
    const newer = { schema: 1 as const, since: 1, scanSince: 1, until: 240_000, consumed: false,
      deposits: [receipt({ timestamp: 230_000 })], providers: { TRC20: { configured: true, complete: false,
        progress: { until: 240_000, fingerprint: "too-new" } } } };
    await dbStore.save(scope, null, scope === "legacy" ? { ...newer, networkWindows: { TRC20: newer, BEP20: newer } } : newer);
    const tron = vi.fn(async (_since: number, progress?: DepositScanProgress) => {
      if (!progress?.fingerprint && tron.mock.calls.length === 1) {
        return { configured: true, complete: false, pages: 1, deposits: [receipt()],
          continuation: { until: 199_999, fingerprint: "old-range-page-2" } };
      }
      return { configured: true, complete: true, pages: 1, deposits: [
        receipt({ signature: "b".repeat(64), timestamp: 199_999 }),
        receipt({ signature: "c".repeat(64), timestamp: 200_000 }),
        ...(tron.mock.calls.length > 2 ? [receipt({ signature: "d".repeat(64), timestamp: 175_000 })] : []),
      ] };
    });
    const run = (now: number) => discoverCommissionHistory({ scope, since: 1, now, retiredAt: 200_000, networks: ["TRC20", "BEP20"],
      store: dbStore, scanners: { TRC20: tron, BEP20: empty, BINANCE_DEPOSITS: unavailable } });
    expect(await run(300_000)).toMatchObject({ complete: false, deposits: [] });
    expect(tron.mock.calls[0]).toEqual([1, { until: 199_999 }]);
    const covered = await run(310_000);
    expect(covered.complete).toBe(true);
    expect(covered.deposits.map(item => item.timestamp).sort()).toEqual([100_000, 199_999]);
    expect(tron.mock.calls[1]).toEqual([1, { until: 199_999, fingerprint: "old-range-page-2" }]);
    expect((await run(400_000)).deposits.map(item => item.timestamp)).toContain(175_000);
    expect(tron.mock.calls[2]).toEqual([1, { until: 199_999 }]);
  });

  it("isolates recipient-bound progress from incomplete legacy receiving history", async () => {
    await db.exec(readFileSync(resolve("supabase/migrations/20261127000100_recipient_bound_commission_scan_scope.sql"), "utf8"));
    const recipient = "TJJFw6rH3Vo7RWVooNqFTK7RRRLzHiatqB";
    const scope = `checkout:tron-v2:${recipient}` as const;
    const bounds = { since: 1, now: 200_000, networks: ["TRC20" as const], store: store() };
    const legacyTron = vi.fn(async () => ({ ...await empty(), deposits: [receipt()] }));
    const binance = vi.fn(async () => { throw Error("binance_http_401"); });
    const legacy = await discoverCommissionHistory({ ...bounds, scope: "checkout",
      scanners: { TRC20: legacyTron, BEP20: unavailable, BINANCE_DEPOSITS: binance } });
    expect(legacy.complete).toBe(false);
    expect(legacy.deposits).toEqual([]);
    const boundReceipt = receipt({ recipient });
    const newTron = vi.fn(async () => ({ ...await empty(), deposits: [boundReceipt] }));
    const chain = await discoverCommissionHistory({ ...bounds, scope,
      scanners: { TRC20: newTron, BEP20: unavailable, BINANCE_DEPOSITS: binance } });
    expect(chain.complete).toBe(true);
    expect(chain.deposits).toEqual([boundReceipt]);
    expect(binance).toHaveBeenCalledTimes(1);
    expect((await bounds.store.load("checkout"))?.state.consumed).toBe(false);
    expect((await bounds.store.load(scope))?.state.consumed).toBe(true);
  });
  it("retains rejection diagnostics when a complete provider response contains no eligible deposits", async () => {
    const diagnostics = { observedAt: 200_000, recentWindowMs: 900_000,
      observedRows: 1, acceptedRows: 0, rejectedRows: 1,
      recentObservedRows: 1, recentAcceptedRows: 0, recentRejectedRows: 1,
      rejectedReasons: { unsupported_network: 1 }, recentRejectedReasons: { unsupported_network: 1 },
      latestObservedTimestamp: 150_000, latestAcceptedTimestamp: null,
      latestRejectedAtByReason: { unsupported_network: 150_000 } };
    const historyStore = store();
    const result = await discoverCommissionHistory({ scope: "checkout", since: 1, now: 200_000,
      networks: ["BEP20"], store: historyStore,
      scanners: { TRC20: unavailable, BEP20: unavailable,
        BINANCE_DEPOSITS: async () => ({ configured: true, complete: true, pages: 1, deposits: [], diagnostics }) } });
    expect(result).toMatchObject({ complete: true, deposits: [], scanned: 0,
      providers: { BINANCE_DEPOSITS: { diagnostics } } });
    expect((await historyStore.load("checkout"))?.state.providers.BINANCE_DEPOSITS?.diagnostics).toEqual(diagnostics);
  });
  it.each([false, true])("retains the safe BEP20 block failure while requiring complete fallback coverage: %s", async (fallbackComplete) => {
    vi.stubEnv("ALPHA_EXCHANGE_ETHERSCAN_API_KEY", "index-key");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ status: "0", message: "NOTOK",
      result: "Free API access is not supported for this chain. Please upgrade your api plan. apikey=index-key" }))));
    const historyStore = store();
    const result = await discoverCommissionHistory({ scope: "checkout", since: 1, now: 200_000, networks: ["BEP20"], store: historyStore,
      scanners: { TRC20: unavailable, BEP20: scanBep20CommissionDeposits, BINANCE_DEPOSITS: fallbackComplete ? empty : unavailable } });
    expect(result.providers.BEP20).toMatchObject({ configured: true, complete: false, error: "bep20_index_plan_unsupported" });
    expect(result.complete).toBe(fallbackComplete);
    expect(result.deposits).toEqual([]);
    const saved = await historyStore.load("checkout");
    expect(saved?.state.providers.BEP20?.error).toBe("bep20_index_plan_unsupported");
    expect(saved?.state.consumed).toBe(fallbackComplete);
    expect(JSON.stringify({ result, saved })).not.toContain("index-key");
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("resumes past five TRON pages after restart, catches up, and retains a competing later receipt", async () => {
    const requested: Array<{ fingerprint: string | null; until: string | null; since: number }> = [];
    vi.stubGlobal("fetch", vi.fn(async (input) => {
      const url = new URL(String(input));
      const page = Number(url.searchParams.get("fingerprint") ?? 0);
      const since = Number(url.searchParams.get("min_timestamp"));
      requested.push({ fingerprint: url.searchParams.get("fingerprint"), until: url.searchParams.get("max_timestamp"), since });
      const data = since > 100_000 || page === 6 ? [] : [{ transaction_id: page === 5 ? "b".repeat(64) : "a".repeat(64), from: "synthetic",
        to: CANONICAL_TRC20_COMMISSION_WALLET, type: "Transfer", value: page === 5 ? "102000000" : "100000000",
        block_timestamp: 100_000, token_info: { address: OFFICIAL_TRON_USDT_CONTRACT, decimals: 6 } }];
      return new Response(JSON.stringify({ success: true, data, ...(since <= 100_000 && page < 6 ? { meta: { fingerprint: String(page + 1) } } : {}) }));
    }));
    const run = (now: number) => discoverCommissionHistory({ scope: "checkout", since: 50_000, now, networks: ["TRC20"], store: store(),
      scanners: { TRC20: scanTronCommissionDeposits, BEP20: unavailable, BINANCE_DEPOSITS: unavailable } });
    expect(await run(1_000_000)).toMatchObject({ complete: false, deposits: [], pages: 5 });
    expect(await run(1_001_000)).toMatchObject({ complete: false, deposits: [], pages: 2 });
    expect(requested[5]).toMatchObject({ fingerprint: "5", until: "1000000" });
    const final = await run(1_002_000);
    expect(final.complete).toBe(true);
    expect(final.deposits.map(d => d.amountMicros).sort()).toEqual([100_000_000, 102_000_000]);
    expect(requested[7]).toEqual({ fingerprint: null, until: "1002000", since: 999_000 });
    // Completion starts a full new observation cycle, including late indexing.
    expect(await run(1_003_000)).toMatchObject({ complete: false, deposits: [], pages: 5 });
    expect(requested[8].since).toBe(50_000);
  });
  it("retains the last committed cursor on an outage and does not publish stale historical coverage", async () => {
    const scanner = vi.fn().mockResolvedValueOnce({ configured: true, complete: false, pages: 5, deposits: [receipt()], continuation: { until: 200_000, fingerprint: "six" } })
      .mockRejectedValueOnce(new Error("tron_http_503"))
      .mockResolvedValueOnce({ configured: true, complete: true, pages: 1, deposits: [] }).mockImplementation(empty);
    const run = (now: number) => discoverCommissionHistory({ scope: "checkout", since: 1, now, networks: ["TRC20"], store: store(),
      scanners: { TRC20: scanner, BEP20: unavailable, BINANCE_DEPOSITS: unavailable } });
    await run(200_000);
    expect(await run(201_000)).toMatchObject({ complete: false, deposits: [], providers: { TRC20: { error: "tron_http_503" } } });
    expect(await run(202_000)).toMatchObject({ complete: false, deposits: [] });
    expect(scanner.mock.calls[2][1]).toEqual({ until: 200_000, fingerprint: "six" });
    expect(await run(203_000)).toMatchObject({ complete: true, deposits: [receipt()] });
  });
  it("publishes progress once when two workers read the same version", async () => {
    let started = 0;
    let release!: () => void;
    const barrier = new Promise<void>(resolve => { release = resolve; });
    const scanner = async () => { if (++started === 2) release(); await barrier; return { configured: true, complete: true, pages: 1, deposits: [receipt()] }; };
    const run = () => discoverCommissionHistory({ scope: "checkout", since: 1, now: 200_000, networks: ["TRC20"], store: store(),
      scanners: { TRC20: scanner, BEP20: unavailable, BINANCE_DEPOSITS: unavailable } });
    const results = await Promise.all([run(), run()]);
    expect(results.filter(r => r.complete)).toHaveLength(1);
    expect(results.filter(r => r.checkpointConflict)).toHaveLength(1);
    expect(results.reduce((n, r) => n + r.deposits.length, 0)).toBe(1);
  });
  it("blocks configured incomplete Binance history even when both chains are complete", async () => {
    const result = await discoverCommissionHistory({ scope: "legacy", since: 1, now: 200_000, networks: ["TRC20", "BEP20"], store: store(),
      scanners: { TRC20: async () => ({ configured: true, complete: true, pages: 1, deposits: [receipt()] }), BEP20: empty,
        BINANCE_DEPOSITS: async () => ({ configured: true, complete: false, pages: 5, deposits: [], continuation: { until: 200_000, offset: 1000 } }) } });
    expect(result).toMatchObject({ complete: false, incompleteNetworks: ["TRC20", "BEP20"], deposits: [] });
  });
  it("restarts at an earlier lower bound and rechecks newly configured providers", async () => {
    const scanner = vi.fn(async (_since: number, progress?: DepositScanProgress) => ({ configured: true, complete: false, pages: 5,
      deposits: [], continuation: { until: progress!.until, fingerprint: "next" } }));
    const binance = vi.fn().mockImplementationOnce(unavailable).mockImplementation(empty);
    const run = (since: number, now: number) => discoverCommissionHistory({ scope: "checkout", since, now, networks: ["TRC20"], store: store(),
      scanners: { TRC20: scanner, BEP20: unavailable, BINANCE_DEPOSITS: binance } });
    await run(100, 200_000); await run(1, 201_000);
    expect(scanner.mock.calls[1]).toEqual([1, { until: 201_000 }]);
    expect(binance).toHaveBeenCalledTimes(2);
  });
  it("keeps conflicting observations and does not release receipts after failed persistence", async () => {
    const scanner = async () => ({ configured: true, complete: true, pages: 1, deposits: [receipt(), receipt(), receipt({ amountMicros: 101_000_000 })] });
    const base = { scope: "checkout" as const, since: 1, now: 200_000, networks: ["TRC20" as const], scanners: { TRC20: scanner, BEP20: unavailable, BINANCE_DEPOSITS: unavailable } };
    expect((await discoverCommissionHistory({ ...base, store: store() })).deposits).toHaveLength(2);
    await expect(discoverCommissionHistory({ ...base, store: { load: async () => null, save: async () => { throw new Error("storage unavailable"); } } })).rejects.toThrow("storage unavailable");
  });
  it("keeps private progress outside the public API and applies the migration idempotently", async () => {
    await db.exec(migration);
    const rls = await db.query<{ relrowsecurity: boolean }>("SELECT relrowsecurity FROM pg_class WHERE oid='alpha_exchange.commission_deposit_scan_progress'::regclass");
    expect(rls.rows[0].relrowsecurity).toBe(true);
    await db.exec("CREATE ROLE history_reader; GRANT USAGE ON SCHEMA alpha_exchange TO history_reader; SET ROLE history_reader");
    await expect(db.query("SELECT * FROM alpha_exchange.commission_deposit_scan_progress")).rejects.toThrow(/permission denied/);
  });
});

describe("independent legacy network windows", () => {
  it("discovers later TRC20 receipts while missing BEP20 remains degraded", async () => {
    const tron = vi.fn(async (_since: number, progress?: DepositScanProgress) => ({
      configured: true, complete: true, pages: 1, deposits: [receipt(),
        ...(progress!.until >= 300_000 ? [receipt({ signature: "b".repeat(64), timestamp: 250_000 })] : [])] }));
    const run = (now: number) => discoverCommissionHistory({ scope: "legacy", since: 1, now,
      networks: ["TRC20", "BEP20"], store: store(),
      scanners: { TRC20: tron, BEP20: unavailable, BINANCE_DEPOSITS: unavailable } });
    expect(await run(200_000)).toMatchObject({ complete: false, incompleteNetworks: ["BEP20"], deposits: [receipt()] });
    const next = await run(300_000);
    expect(next.incompleteNetworks).toEqual(["BEP20"]);
    expect(next.deposits.map(item => item.signature)).toContain("b".repeat(64));
    expect(tron).toHaveBeenCalledTimes(2);
    expect(tron.mock.calls[1]).toEqual([1, { until: 300_000 }]);
    const saved = await store().load("legacy");
    expect(saved?.state).toMatchObject({ consumed: true, deposits: [], providers: {} });
    expect(saved?.state.networkWindows?.TRC20?.consumed).toBe(true);
    expect(saved?.state.networkWindows?.BEP20?.consumed).toBe(false);
  });
  it("upgrades a frozen shared checkpoint and requires fresh catch-up before releasing old receipts", async () => {
    const historyStore = store();
    await historyStore.save("legacy", null, { schema: 1, since: 1, scanSince: 1, until: 200_000,
      consumed: false, deposits: [receipt()], providers: {
        TRC20: { configured: true, complete: true }, BEP20: { configured: false, complete: false },
        BINANCE_DEPOSITS: { configured: false, complete: false } } });
    const later = receipt({ signature: "b".repeat(64), timestamp: 201_500 });
    const tron = vi.fn(async () => ({ configured: true, complete: true, pages: 1, deposits: [later] }));
    const run = (now: number) => discoverCommissionHistory({ scope: "legacy", since: 1, now,
      networks: ["TRC20", "BEP20"], store: historyStore,
      scanners: { TRC20: tron, BEP20: unavailable, BINANCE_DEPOSITS: unavailable } });
    expect(await run(201_000)).toMatchObject({ complete: false, deposits: [] });
    expect(tron).not.toHaveBeenCalled();
    const next = await run(202_000);
    expect(next.incompleteNetworks).toEqual(["BEP20"]);
    expect(next.deposits).toEqual([receipt(), later]);
    expect(tron).toHaveBeenCalledWith(199_000, { until: 202_000 });
    const saved = await historyStore.load("legacy");
    expect(saved?.state.networkWindows?.TRC20?.since).toBe(1);
    expect(saved?.state.networkWindows?.BEP20?.until).toBe(200_000);
  });
  it("preserves an incomplete BEP20 cursor while healthy TRC20 continues", async () => {
    const historyStore = store();
    const bepReceipt = receipt({ network: "BEP20", signature: "0x" + "c".repeat(64) });
    const bep = vi.fn(async (_since: number, progress?: DepositScanProgress) => ({
      configured: true, complete: false, pages: 5, deposits: [bepReceipt],
      continuation: { until: progress!.until, page: (progress?.page ?? 1) + 5, endBlock: "123" } }));
    const tron = vi.fn(async () => ({ configured: true, complete: true, pages: 1, deposits: [receipt()] }));
    const run = (now: number) => discoverCommissionHistory({ scope: "legacy", since: 1, now,
      networks: ["TRC20", "BEP20"], store: historyStore,
      scanners: { TRC20: tron, BEP20: bep, BINANCE_DEPOSITS: unavailable } });
    expect((await run(200_000)).deposits).toEqual([receipt()]);
    expect((await run(300_000)).deposits).toEqual([receipt()]);
    expect(bep.mock.calls[1]).toEqual([1, { until: 200_000, page: 6, endBlock: "123" }]);
    expect((await historyStore.load("legacy"))?.state.networkWindows?.BEP20?.providers.BEP20?.progress)
      .toEqual({ until: 200_000, page: 11, endBlock: "123" });
    expect(tron).toHaveBeenCalledTimes(2);
  });
  it("keeps configured incomplete Binance history fail-closed for both networks", async () => {
    const binance = vi.fn(async (_since: number, progress?: DepositScanProgress) => ({
      configured: true, complete: false, pages: 5, deposits: [],
      continuation: { until: progress!.until, offset: (progress?.offset ?? 0) + 1000 } }));
    const run = (now: number) => discoverCommissionHistory({ scope: "legacy", since: 1, now,
      networks: ["TRC20", "BEP20"], store: store(), scanners: {
        TRC20: async () => ({ configured: true, complete: true, pages: 1, deposits: [receipt()] }),
        BEP20: empty, BINANCE_DEPOSITS: binance } });
    expect(await run(200_000)).toMatchObject({ complete: false, deposits: [], incompleteNetworks: ["TRC20", "BEP20"] });
    expect(await run(300_000)).toMatchObject({ complete: false, deposits: [], incompleteNetworks: ["TRC20", "BEP20"] });
    expect(binance).toHaveBeenCalledTimes(2);
  });
  it("withholds every receipt when the outer checkpoint commit loses a concurrent race", async () => {
    const save = vi.fn(async () => false);
    const result = await discoverCommissionHistory({ scope: "legacy", since: 1, now: 200_000,
      networks: ["TRC20", "BEP20"], store: { load: async () => null, save }, scanners: {
        TRC20: async () => ({ configured: true, complete: true, pages: 1, deposits: [receipt()] }),
        BEP20: empty, BINANCE_DEPOSITS: unavailable } });
    expect(result).toMatchObject({ complete: false, deposits: [], checkpointConflict: true,
      incompleteNetworks: ["TRC20", "BEP20"] });
    expect(save).toHaveBeenCalledTimes(1);
  });
});
