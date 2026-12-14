import "server-only";
import type { Pool } from "pg";
import {
  createEvmCommissionAdapter, httpsEvmRpc, validEvmRoute,
  type EvmNetwork, type EvmRoute, type EvmCursor, type EvmObservation, type EvmCoverage,
} from "../../packages/evm-commission/evm-commission.mjs";

const providers = {
  BEP20: [["BNB Chain", "https://bsc-dataseed-public.bnbchain.org"], ["PublicNode", "https://bsc-rpc.publicnode.com"]],
  ERC20: [["PublicNode", "https://ethereum-rpc.publicnode.com"], ["Flashbots", "https://rpc.flashbots.net"]],
} as const;
export function evmObserver(network: EvmNetwork) {
  const [primary, witness] = providers[network];
  return createEvmCommissionAdapter(httpsEvmRpc(primary[0], primary[1]), httpsEvmRpc(witness[0], witness[1]));
}
export function evmScope(route: EvmRoute) {
  return [route.version, route.chainId, route.recipient, route.tokenContract, route.fromBlock, route.fromBlockHash].join(":");
}
type Progress = { cursor: EvmCursor; observations: EvmObservation[] };
type Release = { complete: boolean; conflict: boolean; advanced?: boolean; deposits: (EvmObservation & { coverage: EvmCoverage })[] };
export async function scanEvmCheckoutHistory(pool: Pick<Pool, "query">, route: EvmRoute, observer = evmObserver(route.network)): Promise<Release> {
  const unavailable: Release = { complete: false, conflict: false, deposits: [] };
  const scope = evmScope(route);
  const read = await pool.query<{ version: string; payload: Progress }>(
    "SELECT version, payload FROM alpha_exchange.commission_evm_scan_progress WHERE scope=$1", [scope]);
  const previous = read.rows[0];
  if (previous && (!previous.payload?.cursor || previous.payload.cursor.scope !== scope
    || !Array.isArray(previous.payload.observations))) return unavailable;
  const page = await observer.scanPage(route, previous?.payload.cursor ?? null, 32);
  if (page.status === "unavailable") return unavailable;
  const byReceipt = new Map<string, EvmObservation>();
  for (const observation of [...(previous?.payload.observations ?? []), ...page.staged]) {
    if (observation.chainId !== route.chainId || observation.recipient !== route.recipient
      || observation.tokenContract !== route.tokenContract || observation.blockNumber < route.fromBlock
      || observation.blockNumber >= page.cursor.nextBlock) return unavailable;
    const prior = byReceipt.get(observation.receiptKey);
    if (prior && (prior.blockHash !== observation.blockHash || prior.amountMicros !== observation.amountMicros
      || prior.signature !== observation.signature || prior.logIndices.join(",") !== observation.logIndices.join(","))) return unavailable;
    byReceipt.set(observation.receiptKey, observation);
  }
  const observations = [...byReceipt.values()];
  const payload = JSON.stringify({ cursor: page.cursor, observations });
  const committed = previous
    ? await pool.query(`UPDATE alpha_exchange.commission_evm_scan_progress SET version=version+1,payload=$2::jsonb,updated_at=now()
        WHERE scope=$1 AND version=$3::bigint RETURNING version`, [scope, payload, previous.version])
    : await pool.query(`INSERT INTO alpha_exchange.commission_evm_scan_progress(scope,payload) VALUES($1,$2::jsonb)
        ON CONFLICT(scope) DO NOTHING RETURNING version`, [scope, payload]);
  if (!committed.rows.length) return { ...unavailable, conflict: true };
  if (page.status !== "complete") return { ...unavailable, advanced: true };
  return { complete: true, conflict: false, deposits: observations.map(receipt => ({ ...receipt, coverage: page.coverage })) };
}

// Every pending invoice for this approved chain has the same contract and receiver. A
// contiguous walk from the oldest anchor covers newer invoices without repeating RPC work.
export async function scanEvmCheckoutNetwork(pool: Pick<Pool, "query">, routes: EvmRoute[], deadline: number,
  readPage = scanEvmCheckoutHistory): Promise<Release> {
  const oldest = [...routes].sort((a,b) => a.fromBlock - b.fromBlock)[0];
  const unavailable: Release = { complete: false, conflict: false, deposits: [] };
  if (!oldest || routes.some(route => !validEvmRoute(route) || route.network !== oldest.network
    || route.fromBlock === oldest.fromBlock && route.fromBlockHash !== oldest.fromBlockHash)) return unavailable;
  // Each partial page is committed separately, and an outage or a competing worker ends the attempt.
  for (let page = 0; page < 12 && Date.now() + 14_000 < deadline; page++) {
    const result = await readPage(pool, oldest);
    if (!result.complete) {
      if (!result.advanced) return result;
      continue;
    }
    const deposits = routes.flatMap(route => result.deposits
      .filter(receipt => receipt.blockNumber >= route.fromBlock)
      .map(receipt => ({ ...receipt, coverage: { ...receipt.coverage, scope: evmScope(route) } })));
    // Settlement re-verifies the individual invoice anchor hash as well as the
    // matched transfer block and the terminal hash against both operators.
    return { complete: true, conflict: false, deposits };
  }
  return unavailable;
}
