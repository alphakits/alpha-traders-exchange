-- Preserve fixed fee cohorts; admit only unissued, ledger-backed carried debt.
-- No customer amount, status, recipient or issued checkout is changed here.
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';
SELECT pg_advisory_xact_lock(61422917);
LOCK TABLE alpha_exchange.commissions, alpha_exchange.audit_logs,
  alpha_exchange.commission_checkouts, alpha_exchange.commission_v3_fee_memberships,
  alpha_exchange.commission_batch_receipt_reservations IN SHARE ROW EXCLUSIVE MODE;

CREATE OR REPLACE FUNCTION alpha_exchange.guard_evm_fee_cohort() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, alpha_exchange AS $$
DECLARE marker jsonb; entering boolean := false; carry boolean; micros numeric;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.payload ? 'checkoutPolicy' THEN RAISE EXCEPTION 'Cannot erase an issued fee cohort' USING ERRCODE='23514'; END IF;
    RETURN OLD;
  END IF;
  marker := NEW.payload->'checkoutPolicy';
  carry := NEW.payload->>'source' = 'tolerance_carry_forward';
  entering := TG_OP = 'INSERT';
  IF TG_OP = 'UPDATE' THEN
    IF (OLD.payload->>'source' = 'tolerance_carry_forward' OR carry)
      AND OLD.payload->'checkoutPolicy' IS NOT NULL
      AND NEW.payload->>'source' IS DISTINCT FROM OLD.payload->>'source' THEN
      RAISE EXCEPTION 'Cannot change a carried fee source' USING ERRCODE='23514';
    END IF;
    IF marker IS DISTINCT FROM OLD.payload->'checkoutPolicy' THEN
      IF OLD.payload ? 'checkoutPolicy' OR NOT coalesce(carry,false)
        OR marker IS DISTINCT FROM '{"version":3,"id":"owner_wallet_usdt_v3"}'::jsonb
        OR (to_jsonb(NEW)-'payload') IS DISTINCT FROM (to_jsonb(OLD)-'payload')
        OR (NEW.payload-'checkoutPolicy') IS DISTINCT FROM OLD.payload THEN
        RAISE EXCEPTION 'Fee policy must be fixed at birth' USING ERRCODE='23514';
      END IF;
      entering := true;
    END IF;
  END IF;
  IF marker IS NULL THEN RETURN NEW; END IF;
  IF marker IS DISTINCT FROM '{"version":3,"id":"owner_wallet_usdt_v3"}'::jsonb OR NEW.payload ? 'onchainRoute'
    OR jsonb_typeof(NEW.payload->'createdAt') IS DISTINCT FROM 'string'
    OR coalesce(NEW.payload->>'source','') NOT IN ('trade','admin_manual','tolerance_carry_forward') THEN
    RAISE EXCEPTION 'Invalid fee route policy' USING ERRCODE='23514';
  END IF;
  IF entering AND NOT EXISTS (SELECT 1 FROM alpha_exchange.commission_evm_rail_policy r,
    alpha_exchange.commission_recipient_policy cutoff WHERE cutoff.singleton
    AND cutoff.retired_at <= least(clock_timestamp(),(NEW.payload->>'createdAt')::timestamptz)
    AND r.enabled_at <= least(clock_timestamp(),(NEW.payload->>'createdAt')::timestamptz)) THEN
    RAISE EXCEPTION 'Fee route policy is not enabled' USING ERRCODE='23514';
  END IF;
  IF coalesce(carry,false) THEN
    IF NEW.id !~ '^carry-[a-f0-9]{32}$' OR NEW.payload->>'id' IS DISTINCT FROM NEW.id
      OR NEW.payload->>'sellerId' IS DISTINCT FROM NEW.seller_id
      OR NEW.created_at IS DISTINCT FROM (NEW.payload->>'createdAt')::timestamptz
      OR NEW.payload->>'commissionCalculationVersion' IS DISTINCT FROM 'usdt_6dp_v2'
      OR NEW.payload->'rate' IS DISTINCT FROM '0'::jsonb OR NEW.payload->'grossAmount' IS DISTINCT FROM '0'::jsonb
      OR jsonb_typeof(NEW.payload->'commissionAmount') IS DISTINCT FROM 'number' THEN
      RAISE EXCEPTION 'Invalid carried commission identity' USING ERRCODE='23514';
    END IF;
    micros := (NEW.payload->>'commissionAmount')::numeric * 1000000;
    IF micros < 1 OR micros > 9007199254740991 OR trunc(micros) <> micros THEN
      RAISE EXCEPTION 'Invalid carried commission amount' USING ERRCODE='23514';
    END IF;
    IF entering THEN
      IF NEW.payment_status IS DISTINCT FROM 'pending' OR NEW.payload->>'paymentStatus' IS DISTINCT FROM 'pending'
        OR nullif(NEW.payload->>'paymentVerificationStatus','') IS NOT NULL
        OR nullif(NEW.payload->>'paymentNetwork','') IS NOT NULL
        OR NEW.payload ?| ARRAY['paymentSignature','paymentSubmittedAt','paymentVerifiedAt','paidAt','paymentBatchSettlement','onchainRoute','recipientWalletAddress','paymentWalletAddress','paymentAddress','paymentProvider']
        OR EXISTS (SELECT 1 FROM alpha_exchange.commission_v3_fee_memberships WHERE fee_id=NEW.id)
        OR EXISTS (SELECT 1 FROM alpha_exchange.commission_checkouts WHERE payload->'commissions' @> jsonb_build_array(jsonb_build_object('id',NEW.id)))
        OR EXISTS (SELECT 1 FROM alpha_exchange.commission_batch_receipt_reservations WHERE NEW.id=ANY(commission_ids))
        OR EXISTS (SELECT 1 FROM alpha_exchange.audit_logs WHERE
          (payload->'newValue'->'checkout'->'commissions' @> jsonb_build_array(jsonb_build_object('id',NEW.id)))
          OR (payload->'newValue'->'batch'->'commissionIds' @> jsonb_build_array(NEW.id))) THEN
        RAISE EXCEPTION 'Carried commission already has payment instructions' USING ERRCODE='23514';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- Repository transactions persist commissions before their audit events.
-- Validate provenance at commit and use the final record, so subsequent genuine
-- settlement is permitted even when the original cohort peer has been paid.
CREATE FUNCTION alpha_exchange.check_v3_carried_fee_provenance() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, alpha_exchange AS $$
DECLARE fee alpha_exchange.commissions%ROWTYPE; micros numeric;
BEGIN
  SELECT * INTO fee FROM alpha_exchange.commissions WHERE id=NEW.id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Carried commission disappeared' USING ERRCODE='23514'; END IF;
  IF fee.payload->'checkoutPolicy' IS DISTINCT FROM '{"version":3,"id":"owner_wallet_usdt_v3"}'::jsonb
    OR fee.payload->>'source' IS DISTINCT FROM 'tolerance_carry_forward' THEN
    RAISE EXCEPTION 'Carried commission policy changed' USING ERRCODE='23514';
  END IF;
  micros := (fee.payload->>'commissionAmount')::numeric * 1000000;
  IF NOT EXISTS (SELECT 1 FROM alpha_exchange.audit_logs a WHERE a.id=fee.id||':applied'
    AND a.action='commission_recorded' AND a.actor_user_id=fee.seller_id AND a.target_user_id=fee.seller_id
    AND a.created_at=fee.created_at AND a.payload->>'id'=a.id
    AND a.payload->>'actorUserId'=fee.seller_id AND a.payload->>'targetUserId'=fee.seller_id
    AND a.payload->'newValue'->>'kind'='commission_shortfall_applied_v1'
    AND a.payload->'newValue'->>'policy'='carry_forward_v1'
    AND a.payload->'newValue'->>'sellerId'=fee.seller_id
    AND a.payload->'newValue'->>'commissionId'=fee.id
    AND jsonb_typeof(a.payload->'newValue'->'deltaMicros')='number'
    AND a.payload->'newValue'->'deltaMicros'=to_jsonb(-micros)) THEN
    RAISE EXCEPTION 'Carried commission lacks exact ledger proof' USING ERRCODE='23514';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM alpha_exchange.commissions p WHERE p.id<>fee.id AND p.seller_id=fee.seller_id
    AND p.created_at<=fee.created_at AND p.payload->>'sellerId'=fee.seller_id
    AND p.payload->>'source' IN ('trade','admin_manual')
    AND p.payload->'checkoutPolicy'='{"version":3,"id":"owner_wallet_usdt_v3"}'::jsonb
    AND NOT p.payload ? 'onchainRoute'
    AND ((p.payment_status IN ('pending','overdue') AND p.payload->>'paymentStatus'=p.payment_status)
      OR (p.payment_status='paid' AND p.payload->>'paymentStatus'='paid'
        AND p.payload->>'paymentVerificationStatus'='verified'
        AND nullif(p.payload->>'paidAt','') IS NOT NULL
        AND (p.payload->>'paidAt')::timestamptz >= fee.created_at))) THEN
    RAISE EXCEPTION 'Carried commission lacks owner-wallet cohort proof' USING ERRCODE='23514';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION alpha_exchange.check_v3_carried_fee_provenance() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER protect_v3_carried_fee_provenance
AFTER INSERT OR UPDATE ON alpha_exchange.commissions DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW WHEN (NEW.payload->'checkoutPolicy'='{"version":3,"id":"owner_wallet_usdt_v3"}'::jsonb
  AND NEW.payload->>'source'='tolerance_carry_forward')
EXECUTE FUNCTION alpha_exchange.check_v3_carried_fee_provenance();
COMMIT;