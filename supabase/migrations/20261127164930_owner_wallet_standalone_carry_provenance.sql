-- Extend only the deferred provenance proof. Original birth/adoption/receipt guards stay installed.
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';
SELECT pg_advisory_xact_lock(61422917);
CREATE OR REPLACE FUNCTION alpha_exchange.check_v3_carried_fee_provenance() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, alpha_exchange AS $$
DECLARE
  fee alpha_exchange.commissions%ROWTYPE;
  event alpha_exchange.audit_logs%ROWTYPE;
  issued alpha_exchange.audit_logs%ROWTYPE;
  settled alpha_exchange.audit_logs%ROWTYPE;
  paid alpha_exchange.commissions%ROWTYPE;
  invoice jsonb; value jsonb; settlement jsonb; receipt jsonb; route jsonb; payment jsonb; member jsonb;
  source_id text; receipt_key text; ids text[];
  micros numeric; due numeric; received numeric; member_due numeric; member_received numeric; ledger_balance numeric;
  positive_count integer := 0;
  entering boolean := TG_OP='INSERT';
BEGIN
  IF TG_OP='UPDATE' THEN entering := OLD.payload->'checkoutPolicy' IS DISTINCT FROM NEW.payload->'checkoutPolicy'; END IF;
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
  -- Preserve the installed narrow cohort proof, including later genuine payment.
  IF EXISTS (SELECT 1 FROM alpha_exchange.commissions p WHERE p.id<>fee.id AND p.seller_id=fee.seller_id
    AND p.created_at<=fee.created_at AND p.payload->>'sellerId'=fee.seller_id
    AND p.payload->>'source' IN ('trade','admin_manual')
    AND p.payload->'checkoutPolicy'='{"version":3,"id":"owner_wallet_usdt_v3"}'::jsonb
    AND NOT p.payload ? 'onchainRoute'
    AND ((p.payment_status IN ('pending','overdue') AND p.payload->>'paymentStatus'=p.payment_status)
      OR (p.payment_status='paid' AND p.payload->>'paymentStatus'='paid'
        AND p.payload->>'paymentVerificationStatus'='verified'
        AND nullif(p.payload->>'paidAt','') IS NOT NULL
        AND (p.payload->>'paidAt')::timestamptz >= fee.created_at))) THEN
    RETURN NULL;
  END IF;
  -- No genuine fee was unpaid at birth. Older paid fees alone grant no policy.
  -- Do not let a valid historical receipt absorb a simultaneously mixed unpaid cohort.
  IF EXISTS (SELECT 1 FROM alpha_exchange.commissions p WHERE p.id<>fee.id AND p.seller_id=fee.seller_id
    AND p.created_at<=fee.created_at AND p.payment_status IN ('pending','overdue')
    AND (p.payload->'checkoutPolicy' IS DISTINCT FROM '{"version":3,"id":"owner_wallet_usdt_v3"}'::jsonb
      OR p.payload ? 'onchainRoute')) THEN
    RAISE EXCEPTION 'Standalone carried commission has a mixed unpaid cohort' USING ERRCODE='23514';
  END IF;
  -- Check every historical positive event, not merely a convenient owner receipt.
  -- Restrict to birth-time history so later real payments do not invalidate old carries.
  FOR event IN SELECT * FROM alpha_exchange.audit_logs a
    WHERE a.target_user_id=fee.seller_id AND a.created_at<=fee.created_at
      AND a.payload->'newValue'->>'kind'='commission_shortfall_balance_v1'
      AND CASE WHEN jsonb_typeof(a.payload->'newValue'->'deltaMicros')='number'
        THEN (a.payload->'newValue'->>'deltaMicros')::numeric>0 ELSE true END
  LOOP
    positive_count := positive_count+1;
    value := event.payload->'newValue';
    source_id := value->>'sourceSettlementId';
    IF event.action IS DISTINCT FROM 'commission_recorded' OR event.actor_user_id IS DISTINCT FROM fee.seller_id
      OR event.payload->>'id' IS DISTINCT FROM event.id
      OR event.payload->>'actorUserId' IS DISTINCT FROM fee.seller_id
      OR event.payload->>'targetUserId' IS DISTINCT FROM fee.seller_id
      OR (event.payload->>'createdAt')::timestamptz IS DISTINCT FROM event.created_at
      OR value->>'policy' IS DISTINCT FROM 'carry_forward_v1'
      OR value->>'sellerId' IS DISTINCT FROM fee.seller_id
      OR coalesce(source_id,'')='' OR event.id IS DISTINCT FROM source_id||':shortfall'
      OR jsonb_typeof(value->'deltaMicros') IS DISTINCT FROM 'number'
      OR value->'deltaMicros' IS DISTINCT FROM value->'shortfallMicros'
      OR (value->>'deltaMicros')::numeric<>trunc((value->>'deltaMicros')::numeric)
      OR (value->>'deltaMicros')::numeric NOT BETWEEN 1 AND alpha_exchange.commission_checkout_tolerance_micros()
      OR value->'excessMicros' IS DISTINCT FROM '0'::jsonb
      OR value->'appliedExcessMicros' IS DISTINCT FROM '0'::jsonb THEN
      RAISE EXCEPTION 'Standalone carry contains an invalid positive ledger source' USING ERRCODE='23514';
    END IF;
    SELECT * INTO issued FROM alpha_exchange.audit_logs WHERE id=source_id||':issued';
    IF NOT FOUND OR issued.actor_user_id IS DISTINCT FROM fee.seller_id OR issued.target_user_id IS DISTINCT FROM fee.seller_id
      OR issued.payload->'newValue'->>'kind' IS DISTINCT FROM 'commission_checkout_issued_v1' THEN
      RAISE EXCEPTION 'Standalone carry lacks original seller checkout issuance' USING ERRCODE='23514';
    END IF;
    invoice := issued.payload->'newValue'->'checkout';
    route := invoice->'onchainRoute';
    IF invoice->>'id' IS DISTINCT FROM source_id OR invoice->>'sellerId' IS DISTINCT FROM fee.seller_id
      OR invoice->'checkoutPolicy' IS DISTINCT FROM '{"version":3,"id":"owner_wallet_usdt_v3"}'::jsonb
      OR (invoice->>'createdAt')::timestamptz IS DISTINCT FROM issued.created_at OR issued.created_at>event.created_at
      OR route->>'network' IS DISTINCT FROM invoice->>'network' OR coalesce(route->>'recipient','')=''
      OR jsonb_typeof(invoice->'commissions') IS DISTINCT FROM 'array' OR jsonb_array_length(invoice->'commissions')=0
      OR jsonb_typeof(invoice->'dueMicros') IS DISTINCT FROM 'number'
      OR (invoice->>'dueMicros')::numeric NOT BETWEEN 1 AND 9007199254740991
      OR (invoice->>'dueMicros')::numeric<>trunc((invoice->>'dueMicros')::numeric)
      OR NOT EXISTS (SELECT 1 FROM alpha_exchange.commission_checkouts c
        WHERE c.checkout_id=source_id AND c.seller_id=fee.seller_id AND c.payload=invoice) THEN
      RAISE EXCEPTION 'Standalone carry source is not an immutable owner checkout' USING ERRCODE='23514';
    END IF;
    SELECT * INTO settled FROM alpha_exchange.audit_logs WHERE id=source_id||':settled';
    settlement := settled.payload->'newValue';
    receipt := settlement->'receipt';
    IF NOT FOUND OR settled.action IS DISTINCT FROM 'commission_paid'
      OR settled.actor_user_id IS DISTINCT FROM fee.seller_id OR settled.target_user_id IS DISTINCT FROM fee.seller_id
      OR settled.created_at IS DISTINCT FROM event.created_at
      OR settlement->>'kind' IS DISTINCT FROM 'commission_checkout_settled_v1'
      OR settlement->>'checkoutId' IS DISTINCT FROM source_id OR settlement->'checkout' IS DISTINCT FROM invoice
      OR settlement->>'shortfallPolicy' IS DISTINCT FROM 'carry_forward_v1'
      OR settlement->'carriedMicros' IS DISTINCT FROM value->'shortfallMicros'
      OR settlement->'appliedExcessMicros' IS DISTINCT FROM '0'::jsonb
      OR settlement->'plan'->'expectedMicros' IS DISTINCT FROM invoice->'dueMicros'
      OR settlement->'plan'->'receivedMicros' IS DISTINCT FROM receipt->'amountMicros'
      OR settlement->'plan'->'waivedMicros' IS DISTINCT FROM value->'shortfallMicros'
      OR settlement->'plan'->'excessMicros' IS DISTINCT FROM '0'::jsonb
      OR receipt->>'network' IS DISTINCT FROM invoice->>'network'
      OR receipt->>'recipient' IS DISTINCT FROM route->>'recipient'
      OR coalesce(receipt->>'signature','') !~ '^(0x)?[a-fA-F0-9]{64}$'
      OR jsonb_typeof(receipt->'amountMicros') IS DISTINCT FROM 'number'
      OR (receipt->>'amountMicros')::numeric NOT BETWEEN 1 AND 9007199254740991
      OR (invoice->>'dueMicros')::numeric-(receipt->>'amountMicros')::numeric IS DISTINCT FROM (value->>'shortfallMicros')::numeric THEN
      RAISE EXCEPTION 'Standalone carry lacks its final verified shortfall settlement' USING ERRCODE='23514';
    END IF;
    receipt_key := CASE WHEN route->'version'='3'::jsonb THEN receipt->>'receiptKey'
      ELSE alpha_exchange.commission_batch_receipt_key(receipt->>'signature') END;
    ids := ARRAY[]::text[]; due := 0; received := 0;
    FOR member IN SELECT * FROM jsonb_array_elements(invoice->'commissions') LOOP
      IF coalesce(member->>'id','')='' OR member->>'id'=ANY(ids)
        OR jsonb_typeof(member->'dueMicros') IS DISTINCT FROM 'number'
        OR (member->>'dueMicros')::numeric NOT BETWEEN 1 AND 9007199254740991
        OR (member->>'dueMicros')::numeric<>trunc((member->>'dueMicros')::numeric) THEN
        RAISE EXCEPTION 'Standalone carry has invalid source checkout members' USING ERRCODE='23514';
      END IF;
      ids := array_append(ids,member->>'id');
      SELECT * INTO paid FROM alpha_exchange.commissions WHERE id=member->>'id';
      payment := paid.payload->'paymentBatchSettlement';
      member_due := (member->>'dueMicros')::numeric;
      IF NOT FOUND OR paid.seller_id IS DISTINCT FROM fee.seller_id
        OR paid.id=fee.id OR paid.created_at>=fee.created_at
        OR paid.payment_status IS DISTINCT FROM 'paid' OR paid.payload->>'paymentStatus' IS DISTINCT FROM 'paid'
        OR paid.payload->>'paymentVerificationStatus' IS DISTINCT FROM 'verified'
        OR paid.payload->'checkoutPolicy' IS DISTINCT FROM '{"version":3,"id":"owner_wallet_usdt_v3"}'::jsonb
        OR paid.payload ? 'onchainRoute' OR paid.payload->>'createdAt' IS DISTINCT FROM member->>'createdAt'
        OR paid.created_at IS DISTINCT FROM (member->>'createdAt')::timestamptz
        OR (paid.payload->>'paidAt')::timestamptz IS DISTINCT FROM event.created_at
        OR (paid.payload->>'commissionAmount')::numeric*1000000 IS DISTINCT FROM member_due
        OR paid.payload->>'paymentNetwork' IS DISTINCT FROM invoice->>'network'
        OR paid.payload->>'recipientWalletAddress' IS DISTINCT FROM route->>'recipient'
        OR paid.payload->>'paymentSignature' IS DISTINCT FROM receipt->>'signature'
        OR alpha_exchange.fee_ledger_receipt_key(paid.payload) IS DISTINCT FROM receipt_key
        OR payment->>'batchId' IS DISTINCT FROM source_id OR payment->>'shortfallPolicy' IS DISTINCT FROM 'carry_forward_v1'
        OR payment->'amountDueMicros' IS DISTINCT FROM member->'dueMicros'
        OR payment->'groupDueMicros' IS DISTINCT FROM invoice->'dueMicros'
        OR payment->'groupReceivedMicros' IS DISTINCT FROM receipt->'amountMicros'
        OR jsonb_typeof(payment->'receivedMicros') IS DISTINCT FROM 'number'
        OR (payment->>'receivedMicros')::numeric NOT BETWEEN 0 AND member_due
        OR (payment->>'receivedMicros')::numeric<>trunc((payment->>'receivedMicros')::numeric)
        OR NOT EXISTS (SELECT 1 FROM alpha_exchange.commission_v3_fee_memberships m WHERE m.fee_id=paid.id AND m.checkout_id=source_id) THEN
        RAISE EXCEPTION 'Standalone carry source member is not the original paid owner fee' USING ERRCODE='23514';
      END IF;
      member_received := (payment->>'receivedMicros')::numeric;
      due := due+member_due; received := received+member_received;
    END LOOP;
    SELECT array_agg(id_value ORDER BY id_value) INTO ids FROM unnest(ids) id_value;
    IF due IS DISTINCT FROM (invoice->>'dueMicros')::numeric
      OR received IS DISTINCT FROM (receipt->>'amountMicros')::numeric
      OR NOT EXISTS (SELECT 1 FROM alpha_exchange.commission_batch_receipt_reservations r
        WHERE r.signature_key=receipt_key AND r.batch_id=source_id AND r.seller_id=fee.seller_id
          AND r.commission_ids=ids AND r.checkout_settlement=settlement)
      OR (route->'version'='3'::jsonb AND NOT EXISTS (
        SELECT 1 FROM alpha_exchange.commission_evm_receipt_claims proof
        WHERE proof.checkout_id=source_id AND proof.chain_id=(route->>'chainId')::int
          AND proof.tx_hash=substr(receipt->>'signature',3)
          AND proof.received_micros=received AND proof.recipient=lower(route->>'recipient')
          AND proof.token_contract=route->>'tokenContract')) THEN
      RAISE EXCEPTION 'Standalone carry lacks its canonical claimed receipt' USING ERRCODE='23514';
    END IF;
  END LOOP;
  IF positive_count=0 THEN RAISE EXCEPTION 'Carried commission lacks owner-wallet cohort proof' USING ERRCODE='23514'; END IF;
  -- At creation/adoption the exact prior net ledger must be consumed once.
  -- Later source payments can share millisecond timestamps; an existing carry's
  -- immutable amount/APPLIED proof and birth-time source lineage remain sufficient.
  IF entering THEN
    IF EXISTS (SELECT 1 FROM alpha_exchange.audit_logs a WHERE a.target_user_id=fee.seller_id
      AND a.created_at<=fee.created_at AND a.id<>fee.id||':applied'
      AND a.payload->'newValue'->>'kind' IN ('commission_shortfall_balance_v1','commission_shortfall_applied_v1')
      AND (a.payload->'newValue'->>'policy' IS DISTINCT FROM 'carry_forward_v1'
        OR a.payload->'newValue'->>'sellerId' IS DISTINCT FROM fee.seller_id
        OR jsonb_typeof(a.payload->'newValue'->'deltaMicros') IS DISTINCT FROM 'number'
        OR (a.payload->'newValue'->>'deltaMicros')::numeric<>trunc((a.payload->'newValue'->>'deltaMicros')::numeric)
        OR (a.payload->'newValue'->>'kind'='commission_shortfall_applied_v1'
          AND (a.payload->'newValue'->>'deltaMicros')::numeric>=0))) THEN
      RAISE EXCEPTION 'Standalone carry has an invalid prior balance ledger' USING ERRCODE='23514';
    END IF;
    SELECT coalesce(sum((a.payload->'newValue'->>'deltaMicros')::numeric),0) INTO ledger_balance
    FROM alpha_exchange.audit_logs a WHERE a.target_user_id=fee.seller_id AND a.created_at<=fee.created_at
      AND a.id<>fee.id||':applied'
      AND a.payload->'newValue'->>'kind' IN ('commission_shortfall_balance_v1','commission_shortfall_applied_v1');
    IF ledger_balance IS DISTINCT FROM micros THEN
      RAISE EXCEPTION 'Standalone carry does not match the exact unapplied balance' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION alpha_exchange.check_v3_carried_fee_provenance() FROM PUBLIC;
COMMIT;
