import "server-only";
import type { Pool } from "pg";
import { getRuntimePostgresPool } from "./postgres-runtime";

export type EvmCommissionNetwork = "BEP20" | "ERC20";
export const OWNER_WALLET_FEE_POLICY = { version: 3, id: "owner_wallet_usdt_v3" } as const;

export async function readEvmCheckoutPolicy(pool: Pick<Pool, "query">, effectiveAt?: string): Promise<{ active: boolean; networks: EvmCommissionNetwork[] }> {
  const absent = { active: false, networks: [] as EvmCommissionNetwork[] };
  const relation = await pool.query<{available:boolean}>(
    "SELECT to_regclass('alpha_exchange.commission_evm_rail_policy') IS NOT NULL AS available");
  if (relation.rows[0]?.available !== true) return absent;
  const result = await pool.query<{network:EvmCommissionNetwork}>(`SELECT network FROM alpha_exchange.commission_evm_rail_policy
    WHERE enabled_at IS NOT NULL AND enabled_at <= least(clock_timestamp(),coalesce($1::timestamptz,clock_timestamp()))
      AND EXISTS (SELECT 1 FROM alpha_exchange.commission_recipient_policy WHERE singleton
        AND retired_at <= least(clock_timestamp(),coalesce($1::timestamptz,clock_timestamp())))
      AND to_regclass('alpha_exchange.commission_evm_scan_progress') IS NOT NULL
      AND to_regclass('alpha_exchange.commission_evm_receipt_claims') IS NOT NULL
      AND (SELECT count(*)=3 FROM pg_trigger WHERE tgenabled IN('O','A') AND (
        (tgrelid=to_regclass('alpha_exchange.commissions') AND tgname='protect_evm_fee_cohort')
        OR (tgrelid=to_regclass('alpha_exchange.commissions') AND tgname='check_evm_fee_settlement' AND tgdeferrable AND tginitdeferred)
        OR (tgrelid=to_regclass('alpha_exchange.audit_logs') AND tgname='persist_evm_commission_claim')))
    ORDER BY chain_id`,[effectiveAt ?? null]);
  const networks=result.rows.map(row=>row.network).filter(network=>network === "BEP20" || network === "ERC20");
  return { active: networks.length>0, networks };
}

export async function newEvmFeePolicy(createdAt:string, pool: Pick<Pool, "query"> | null = getRuntimePostgresPool()) {
  if (!pool || !(await readEvmCheckoutPolicy(pool,createdAt)).active) return undefined;
  return OWNER_WALLET_FEE_POLICY;
}
