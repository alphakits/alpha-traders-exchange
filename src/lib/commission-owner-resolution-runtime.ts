import "server-only";
import { getRuntimePostgresPool } from "./postgres-runtime";
import { OwnerCommissionValidationError } from "./commission-owner-resolution";
export async function assertOwnerCommissionStorageReady() {
  const pool = getRuntimePostgresPool();
  if (!pool) {
    if (process.env.NODE_ENV === "test") return;
    throw new OwnerCommissionValidationError("Manual commission resolution is temporarily unavailable. Please try again shortly.");
  }
  const result = await pool.query<{ ready: boolean }>(`SELECT
    to_regprocedure('alpha_exchange.valid_owner_commission_resolution(jsonb)') IS NOT NULL
    AND coalesce(has_function_privilege(to_regprocedure('alpha_exchange.valid_owner_commission_resolution(jsonb)'),'EXECUTE'),false)
    AND to_regprocedure('alpha_exchange.owner_checkout_successor(jsonb,jsonb)') IS NOT NULL
    AND (SELECT count(*)=6 FROM pg_trigger WHERE NOT tgisinternal AND tgenabled IN ('O','A') AND
      ((tgrelid=to_regclass('alpha_exchange.commissions') AND tgname IN ('guard_owner_commission_resolution','check_owner_commission_resolution'))
       OR (tgrelid=to_regclass('alpha_exchange.audit_logs') AND tgname IN ('protect_owner_commission_journal','check_owner_commission_journal'))
       OR (tgrelid=to_regclass('alpha_exchange.commission_batch_receipt_reservations') AND tgname='guard_owner_retired_receipt')
       OR (tgrelid=to_regclass('alpha_exchange.commissions') AND tgname='check_evm_fee_settlement' AND tgdeferrable AND tginitdeferred)))
    AND EXISTS(SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('alpha_exchange.check_evm_fee_settlement()')
      AND position('valid_owner_commission_resolution' in prosrc)>0)
    AND EXISTS(SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('alpha_exchange.check_onchain_fee_settlement()')
      AND position('valid_owner_commission_resolution' in prosrc)>0) AS ready`);
  if (!result.rows[0]?.ready) throw new OwnerCommissionValidationError("Manual commission resolution is temporarily unavailable. Please try again shortly.");
}
