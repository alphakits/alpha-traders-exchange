import "server-only";
import { readNewTronRoute } from "./commission-tron-route";
import type { Pool } from "pg";
import { getRuntimePostgresPool } from "./postgres-runtime";
import { isExplicitLocalProductionE2eRuntime } from "./runtime-safety";

export async function readTronFeeStorageReady(pool: Pick<Pool, "query">): Promise<boolean> {
  const result = await pool.query<{ ready: boolean }>(`SELECT
    EXISTS (SELECT 1 FROM pg_constraint
      WHERE conrelid = to_regclass('alpha_exchange.commission_deposit_scan_progress')
      AND conname = 'commission_deposit_scan_progress_route_scope' AND convalidated)
    AND (SELECT count(*) = 2 FROM pg_trigger WHERE NOT tgisinternal AND tgenabled IN ('O','A') AND (
      (tgrelid = to_regclass('alpha_exchange.commission_recipient_policy') AND tgname='preserve_commission_recipient_policy'
        AND tgfoid=to_regprocedure('alpha_exchange.preserve_commission_recipient_policy()'))
      OR (tgrelid = to_regclass('alpha_exchange.audit_logs') AND tgname='a_reject_retired_commission_checkout'
        AND tgfoid=to_regprocedure('alpha_exchange.reject_retired_commission_checkout()'))))
    AND (SELECT count(*) = 3 FROM pg_trigger
      WHERE NOT tgisinternal AND tgenabled IN ('O', 'A') AND (
        (tgrelid = to_regclass('alpha_exchange.commissions') AND tgname = 'protect_onchain_fee_route'
          AND tgfoid = to_regprocedure('alpha_exchange.protect_onchain_fee_route()'))
        OR (tgrelid = to_regclass('alpha_exchange.audit_logs') AND tgname = 'check_onchain_checkout_issuance'
          AND tgfoid = to_regprocedure('alpha_exchange.check_onchain_checkout_issuance()'))
        OR (tgrelid = to_regclass('alpha_exchange.commissions') AND tgname = 'check_onchain_fee_settlement'
          AND tgfoid = to_regprocedure('alpha_exchange.check_onchain_fee_settlement()')
          AND tgdeferrable AND tginitdeferred))) AS ready`);
  return result.rows[0]?.ready === true;
}

export async function assertNewTronFeeStorageReady(pool: Pick<Pool, "query"> | null = getRuntimePostgresPool()): Promise<void> {
  if (!pool || !await readTronFeeStorageReady(pool)) throw new Error("Recipient-bound checkout storage is unavailable");
  const policy = await pool.query<{active:boolean}>(
    "SELECT coalesce(retired_at <= clock_timestamp(),false) AS active FROM alpha_exchange.commission_recipient_policy WHERE singleton");
  if (policy.rows[0]?.active !== true) throw new Error("Fee routing cutover is not confirmed");
}

/** A scheduled retirement is irreversible. Use the earliest effective cutoff when hosts disagree. */
export async function commissionRecipientCutoverAt(pool: Pick<Pool, "query"> | null = getRuntimePostgresPool()): Promise<number | null> {
  const local = readNewTronRoute(process.env);
  const localTime = local ? Date.parse(local.activatedAt) : null;
  const localActive = localTime !== null && localTime <= Date.now() ? localTime : null;
  if (!pool) {
    // The loopback browser fixture stores trades in memory and has no persisted routing policy.
    const isolatedFixture = process.env.ALPHA_EXCHANGE_FORCE_INMEMORY_REPOSITORY === "1"
      && isExplicitLocalProductionE2eRuntime();
    if (process.env.NODE_ENV === "production" && !isolatedFixture) throw new Error("Fee routing policy is unavailable");
    return localActive;
  }
  const relation = await pool.query<{ exists: boolean }>(
    "SELECT to_regclass('alpha_exchange.commission_recipient_policy') IS NOT NULL AS exists");
  if (relation.rows[0]?.exists !== true) {
    if (process.env.NODE_ENV === "production" && !localActive) throw new Error("Fee routing policy is unavailable");
    return localActive;
  }
  const policy = await pool.query<{ confirmed: boolean; cutoff_ms: string | null }>(
    "SELECT true AS confirmed, CASE WHEN retired_at <= clock_timestamp() THEN floor(extract(epoch FROM retired_at)*1000)::bigint::text END AS cutoff_ms FROM alpha_exchange.commission_recipient_policy WHERE singleton");
  if (policy.rows[0]?.confirmed !== true) throw new Error("Fee routing policy is unavailable");
  const raw = policy.rows[0].cutoff_ms;
  const recordedTime = raw === null ? null : Number(raw);
  if (recordedTime !== null && (!Number.isSafeInteger(recordedTime) || recordedTime <= 0)) throw new Error("Invalid fee routing policy");
  if (localActive === null) return recordedTime;
  return recordedTime === null ? localActive : Math.min(recordedTime, localActive);
}

export async function isCommissionRecipientCutoverActive(pool: Pick<Pool, "query"> | null = getRuntimePostgresPool()): Promise<boolean> {
  return (await commissionRecipientCutoverAt(pool)) !== null;
}
