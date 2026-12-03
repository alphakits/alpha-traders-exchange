import "server-only";
import type { Pool } from "pg";
import { getRuntimePostgresPool } from "./postgres-runtime";
import type { CommissionDeposit, DepositScan, DepositScanProgress } from "./commission-deposit-discovery";

export type CommissionHistoryScope = "checkout" | "legacy" | `checkout:tron-v2:${string}`;
type Network = "TRC20" | "BEP20";
type Provider = "TRC20" | "BEP20" | "BINANCE_DEPOSITS";
type Scanner = (since: number, progress?: DepositScanProgress) => Promise<DepositScan>;
type ProviderState = { configured: boolean; complete: boolean; pages?: number; deposits?: number; progress?: DepositScanProgress; error?: string; diagnostics?: DepositScan["diagnostics"] };
interface HistoryState {
  schema: 1;
  since: number;
  scanSince: number;
  until: number;
  consumed: boolean;
  deposits: CommissionDeposit[];
  providers: Partial<Record<Provider, ProviderState>>;
  networkWindows?: Partial<Record<Network, HistoryState>>;
}
export interface HistoryStore {
  load(scope: string): Promise<{ version: number; state: HistoryState } | null>;
  save(scope: string, version: number | null, state: HistoryState): Promise<boolean>;
}
export function getCommissionHistoryStore() {
  const pool = getRuntimePostgresPool();
  if (!pool) throw new Error("Durable commission receiving history is required");
  return postgresCommissionHistoryStore(pool);
}
export function postgresCommissionHistoryStore(pool: Pick<Pool, "query">): HistoryStore {
  return {
    async load(scope) {
      const result = await pool.query<{ version: string; payload: HistoryState }>(
        "SELECT version, payload FROM alpha_exchange.commission_deposit_scan_progress WHERE scope=$1", [scope]);
      const row = result.rows[0];
      return row ? { version: Number(row.version), state: row.payload } : null;
    },
    async save(scope, version, state) {
      const result = version === null
        ? await pool.query(`INSERT INTO alpha_exchange.commission_deposit_scan_progress(scope,version,payload)
            VALUES($1,1,$2::jsonb) ON CONFLICT (scope) DO NOTHING RETURNING version`, [scope, JSON.stringify(state)])
        : await pool.query(`UPDATE alpha_exchange.commission_deposit_scan_progress
            SET version=version+1,payload=$3::jsonb,updated_at=now() WHERE scope=$1 AND version=$2 RETURNING version`,
          [scope, version, JSON.stringify(state)]);
      return result.rows.length === 1;
    },
  };
}

function mergeDeposits(previous: CommissionDeposit[], incoming: CommissionDeposit[]) {
  // Keep conflicting amounts/networks visible to attribution; only identical
  // observations are deduplicated. Never turn conflicting proofs into one.
  const found = new Map<string, CommissionDeposit>();
  for (const deposit of [...previous, ...incoming]) {
    const key = `${deposit.network}:${deposit.signature.toLowerCase()}:${deposit.amountMicros}`;
    const old = found.get(key);
    found.set(key, old ? { ...old, timestamp: Math.min(old.timestamp, deposit.timestamp), payer: old.payer || deposit.payer } : deposit);
  }
  return [...found.values()];
}

/** Bounded requests, durable continuation and a fresh common time horizon.
 * Partial history never becomes payment proof. A completed historical sweep
 * catches up through the current invocation before old receipts are released.
 * The next completed cycle starts a full sweep again, including late indexing.
 */
type DiscoveryInput = {
  scope: CommissionHistoryScope;
  since: number;
  networks: Network[];
  store: HistoryStore;
  scanners: Record<Provider, Scanner>;
  now?: number;
  /** Exclusive retirement time of the original receiving addresses. */
  retiredAt?: number;
};

function legacyHistoryHorizon(input: DiscoveryInput, wallNow: number) {
  if (input.retiredAt === undefined) return wallNow;
  if ((input.scope !== "legacy" && input.scope !== "checkout") || !Number.isSafeInteger(input.retiredAt) || input.retiredAt < 1) {
    throw new Error("Invalid commission recipient retirement bound");
  }
  return Math.min(wallNow, input.retiredAt - 1);
}

function validateHistoryCheckpoint(saved: Awaited<ReturnType<HistoryStore["load"]>>, now: number) {
  if (saved && (saved.state.schema !== 1 || !Number.isSafeInteger(saved.version) || saved.version < 1
    || !Number.isSafeInteger(saved.state.since) || !Number.isSafeInteger(saved.state.scanSince)
    || !Number.isSafeInteger(saved.state.until) || !Array.isArray(saved.state.deposits) || !saved.state.providers
    || saved.state.since < 0 || saved.state.scanSince < saved.state.since || typeof saved.state.consumed !== "boolean"
    || (saved.state.until !== 0 && (saved.state.until < saved.state.scanSince || saved.state.until > now)))) {
    throw new Error("Commission history checkpoint is invalid");
  }
}

async function discoverCommissionHistoryWindow(input: DiscoveryInput) {
  const wallNow = input.now ?? Date.now();
  const now = legacyHistoryHorizon(input, wallNow);
  if (!Number.isSafeInteger(input.since) || input.since < 0 || input.since > now) throw new Error("Invalid commission history bounds");
  const routeRecipient = input.scope.startsWith("checkout:tron-v2:") ? input.scope.slice("checkout:tron-v2:".length) : null;
  if (routeRecipient !== null && (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(routeRecipient)
    || input.networks.length !== 1 || input.networks[0] !== "TRC20")) throw new Error("Invalid recipient scan scope");
  const saved = await input.store.load(input.scope);
  validateHistoryCheckpoint(saved, wallNow);
  // A pre-upgrade cursor can be anchored after retirement. Re-scan from
  // the original lower bound under the same CAS version, never reuse that cursor.
  const state: HistoryState = !saved || saved.state.consumed || input.since < saved.state.since
    || saved.state.until > now || saved.state.scanSince > now
    ? { schema: 1, since: input.since, scanSince: input.since, until: now, consumed: false, deposits: [], providers: {} }
    : structuredClone(saved.state);
  if (state.until === 0) state.until = now; // Begin the catch-up window now, not when the prior run ended.
  const providers: readonly Provider[] = routeRecipient ? ["TRC20"] : ["TRC20", "BEP20", "BINANCE_DEPOSITS"];
  const scans = await Promise.allSettled(providers.map(async (provider) => {
    const current = state.providers[provider];
    if (current?.complete) return null;
    return input.scanners[provider](state.scanSince, current?.progress ?? { until: state.until });
  }));
  let pages = 0;
  for (let index = 0; index < providers.length; index++) {
    const provider = providers[index];
    const scan = scans[index];
    if (scan.status === "rejected") {
      const reason = scan.reason instanceof Error && /^(?:tron|bep20|binance)_[a-z0-9_]+$/.test(scan.reason.message)
        ? scan.reason.message : "provider_unavailable";
      state.providers[provider] = { ...state.providers[provider], configured: true, complete: false, error: reason };
    } else if (scan.value) {
      const value = scan.value;
      pages += value.pages;
      if (value.configured && !value.complete && (!value.continuation || value.continuation.until !== state.until)) {
        // Older scanner implementations remain fail-closed; no fabricated cursor.
        state.providers[provider] = { configured: true, complete: false, pages: value.pages, deposits: value.deposits.length, error: "provider_continuation_unavailable",
          ...(value.diagnostics ? { diagnostics: value.diagnostics } : {}) };
      } else {
        state.providers[provider] = { configured: value.configured, complete: value.complete, pages: value.pages, deposits: value.deposits.length, progress: value.continuation,
          ...(value.diagnostics ? { diagnostics: value.diagnostics } : {}) };
      }
      state.deposits = mergeDeposits(state.deposits, value.deposits.filter(deposit => deposit.timestamp <= state.until));
    }
  }
  const binance = state.providers.BINANCE_DEPOSITS;
  const binanceComplete = binance?.configured === true && binance.complete;
  const binanceCovered = binanceComplete || binance?.configured === false;
  const coverage: Record<Network, boolean> = routeRecipient ? {
    TRC20: state.providers.TRC20?.configured === true && state.providers.TRC20.complete,
    BEP20: false,
  } : {
    TRC20: state.providers.TRC20?.complete === true && binanceCovered,
    BEP20: (state.providers.BEP20?.complete === true || binanceComplete) && binanceCovered,
  };
  const health = structuredClone(state.providers);
  const fresh = state.until >= now;
  const completeNetworks = input.networks.filter(network => coverage[network] && fresh);
  const allCovered = input.networks.every(network => coverage[network]);
  const deposits = state.deposits.filter(deposit => deposit.timestamp >= input.since && deposit.timestamp <= now &&
    (routeRecipient ? deposit.network === "TRC20" && deposit.recipient === routeRecipient && /^[a-f0-9]{64}$/i.test(deposit.signature)
      : deposit.recipient === undefined));
  if (allCovered && !fresh) {
    // Include the boundary second again. Receipt deduplication prevents replay.
    state.scanSince = Math.max(state.since, state.until - 1000);
    state.until = 0;
    state.providers = {};
  } else if (allCovered && fresh) state.consumed = true;
  // Losing concurrent requests cannot publish uncommitted progress or receipts.
  const committed = await input.store.save(input.scope, saved?.version ?? null, state);
  const allowed = committed ? completeNetworks : [];
  return { deposits: deposits.filter(deposit => allowed.includes(deposit.network as Network)),
    scanned: deposits.length, pages, providers: health, complete: input.networks.every(network => allowed.includes(network)),
    incompleteNetworks: input.networks.filter(network => !allowed.includes(network)), checkpointConflict: !committed };
}

/** Keep both legacy networks required for health while advancing their durable
 * receiving-history windows independently. Only the outer CAS releases proof. */
export async function discoverCommissionHistory(input: DiscoveryInput) {
  const networks = [...new Set(input.networks)];
  if (input.scope !== "legacy" || networks.length < 2) return discoverCommissionHistoryWindow(input);
  const wallNow = input.now ?? Date.now();
  const now = legacyHistoryHorizon(input, wallNow);
  const saved = await input.store.load(input.scope);
  validateHistoryCheckpoint(saved, wallNow);
  const stored = saved?.state.networkWindows;
  if (stored !== undefined && (!stored || typeof stored !== "object" || Array.isArray(stored)
    || Object.keys(stored).some(key => key !== "TRC20" && key !== "BEP20"))) {
    throw new Error("Commission network history checkpoint is invalid");
  }
  const cache = new Map<string, Promise<DepositScan>>();
  const scanners = Object.fromEntries((["TRC20", "BEP20", "BINANCE_DEPOSITS"] as const).map(provider => [
    provider, (since: number, progress?: DepositScanProgress) => {
      const key = JSON.stringify([provider, since, progress ?? null]);
      let pending = cache.get(key);
      if (!pending) {
        pending = Promise.resolve().then(() => input.scanners[provider](since, progress));
        cache.set(key, pending);
      }
      return pending;
    },
  ])) as Record<Provider, Scanner>;
  const unavailable: Scanner = async () => ({ configured: false, complete: false, pages: 0, deposits: [] });
  const windows: Partial<Record<Network, HistoryState>> = {};
  const results = await Promise.all(networks.map(async network => {
    // Existing common state seeds both windows without changing its horizon.
    // Stale completed providers still have to finish the normal catch-up phase.
    const seed = saved ? structuredClone(stored?.[network] ?? saved.state) : null;
    if (seed) {
      delete seed.networkWindows;
      seed.deposits = seed.deposits.filter(deposit => deposit.network === network);
      delete seed.providers[network === "TRC20" ? "BEP20" : "TRC20"];
    }
    const version = seed ? saved!.version : null;
    const store: HistoryStore = {
      async load() { return seed ? { version: version!, state: seed } : null; },
      async save(_scope, expectedVersion, state) {
        if (expectedVersion !== version || windows[network]) throw new Error("Invalid commission network checkpoint update");
        windows[network] = state;
        return true;
      },
    };
    const result = await discoverCommissionHistoryWindow({ ...input, now: wallNow, networks: [network], store,
      scanners: { ...scanners, [network === "TRC20" ? "BEP20" : "TRC20"]: unavailable } });
    return { network, result };
  }));
  const binanceStates = results.map(item => item.result.providers.BINANCE_DEPOSITS!);
  const binance = binanceStates.find(state => state.configured && !state.complete)
    ?? binanceStates.find(state => state.error) ?? binanceStates[0];
  const providers: Partial<Record<Provider, ProviderState>> = {
    TRC20: results.find(item => item.network === "TRC20")!.result.providers.TRC20,
    BEP20: results.find(item => item.network === "BEP20")!.result.providers.BEP20,
    BINANCE_DEPOSITS: { ...binance, configured: binanceStates.some(state => state.configured),
      complete: binanceStates.every(state => state.configured && state.complete) },
  };
  // Older workers ignore the new windows and must start a fresh full sweep.
  // The compatibility envelope never exposes merged partial receipts.
  const envelope: HistoryState = { schema: 1, since: input.since, scanSince: input.since, until: now,
    consumed: true, deposits: [], providers: {}, networkWindows: windows };
  const committed = await input.store.save(input.scope, saved?.version ?? null, envelope);
  const allowed = committed ? results.filter(item => item.result.complete).map(item => item.network) : [];
  const deposits = mergeDeposits([], results.flatMap(item => item.result.deposits));
  const observations = mergeDeposits([], Object.values(windows).flatMap(state => state?.deposits ?? []))
    .filter(deposit => deposit.timestamp >= input.since && deposit.timestamp <= now && deposit.recipient === undefined);
  const scanned = await Promise.allSettled(cache.values());
  const pages = scanned.reduce((total, result) => total + (result.status === "fulfilled" ? result.value.pages : 0), 0);
  return { deposits: deposits.filter(deposit => allowed.includes(deposit.network as Network)),
    scanned: observations.length, pages, providers,
    complete: networks.every(network => allowed.includes(network)),
    incompleteNetworks: networks.filter(network => !allowed.includes(network)), checkpointConflict: !committed };
}
