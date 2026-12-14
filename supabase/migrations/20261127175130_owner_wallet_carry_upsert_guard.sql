-- Treat an existing v3 carried fee as an update during repository UPSERT.
-- Birth/adoption checks, immutable policy, provenance and receipt guards remain.
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';
SELECT pg_advisory_xact_lock(61422917);
LOCK TABLE alpha_exchange.commissions IN SHARE ROW EXCLUSIVE MODE;

-- Refuse schema drift rather than replacing an unreviewed guard definition.
DO $precondition$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_proc p
    WHERE p.oid=to_regprocedure('alpha_exchange.guard_evm_fee_cohort()')
      AND md5(p.prosrc)='9a2a0ebffe56925b3eb116ca8aec7e55' AND NOT p.prosecdef
      AND p.prorettype='trigger'::regtype) THEN
    RAISE EXCEPTION 'Unexpected carried fee guard definition; refusing UPSERT patch'
      USING ERRCODE='23514';
  END IF;
END $precondition$;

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
  -- Repository snapshot writes use INSERT ... ON CONFLICT DO UPDATE. The
  -- existing row is not a new fee birth; lock it so this distinction cannot
  -- race a deletion or cohort change. All common checks still run below, and
  -- PostgreSQL runs this guard again for the actual conflict UPDATE.
  IF entering AND coalesce(carry,false)
    AND marker = '{"version":3,"id":"owner_wallet_usdt_v3"}'::jsonb THEN
    PERFORM 1 FROM alpha_exchange.commissions existing
      WHERE existing.id=NEW.id AND existing.seller_id=NEW.seller_id
        AND existing.payload->>'source'='tolerance_carry_forward'
        AND existing.payload->'checkoutPolicy'=marker
      FOR UPDATE;
    IF FOUND THEN entering := false; END IF;
  END IF;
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
COMMIT;
