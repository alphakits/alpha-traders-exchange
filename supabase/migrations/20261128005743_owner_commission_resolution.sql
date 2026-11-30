-- Owner decisions are distinct from blockchain settlement. Existing payment proofs stay immutable.
BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='30s';
SELECT pg_advisory_xact_lock(61422917);

CREATE OR REPLACE FUNCTION alpha_exchange.valid_owner_commission_resolution(fee jsonb)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,alpha_exchange AS $$
  SELECT coalesce(
    fee->'ownerResolution'->'version'='1'::jsonb
    AND fee->'ownerResolution'->>'id'=(fee->'ownerResolution'->>'actorUserId')||':owner-commission:'||(fee->'ownerResolution'->>'operationId')
    AND fee->'ownerResolution'->>'operationId' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    AND fee->'ownerResolution'->>'commissionId'=fee->>'id'
    AND fee->'ownerResolution'->>'sellerId'=fee->>'sellerId'
    AND (fee->'ownerResolution'->>'amountMicros')::numeric=(fee->>'commissionAmount')::numeric*1000000
    AND fee->'ownerResolution'->>'feeCreatedAt'=fee->>'createdAt'
    AND fee->'ownerResolution'->>'outcome'=fee->>'paymentStatus'
    AND length(btrim(fee->'ownerResolution'->>'reason')) BETWEEN 1 AND 500
    AND jsonb_typeof(fee->'ownerResolution'->'retiredCheckoutIds')='array'
    AND jsonb_typeof(fee->'ownerResolution'->'previousPayment')='object'
    AND NOT (fee ?| ARRAY['paymentSignature','paymentNetwork','recipientWalletAddress','paymentBatchSettlement','payerWalletAddress','paymentSubmittedAt'])
    AND ((fee->>'paymentStatus'='paid' AND fee->>'paymentVerificationStatus'='verified'
       AND fee->>'paymentProvider'='owner_manual' AND fee->>'paidAt'=fee->'ownerResolution'->>'recordedAt')
      OR (fee->>'paymentStatus'='waived' AND NOT(fee ?| ARRAY['paymentVerificationStatus','paymentProvider','paidAt'])))
    AND EXISTS (SELECT 1 FROM alpha_exchange.audit_logs a WHERE a.id=fee->'ownerResolution'->>'id'
      AND a.actor_user_id=fee->'ownerResolution'->>'actorUserId' AND a.target_user_id=fee->>'sellerId'
      AND a.created_at=(fee->'ownerResolution'->>'recordedAt')::timestamptz
      AND a.payload->'newValue'=jsonb_build_object('kind','commission_owner_resolution_v1','resolution',fee->'ownerResolution')),false)
$$;

CREATE OR REPLACE FUNCTION alpha_exchange.guard_owner_commission_resolution() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,alpha_exchange AS $$
DECLARE previous jsonb; resolution jsonb; actor jsonb; expected jsonb; previous_payment jsonb;
BEGIN
  IF TG_OP='DELETE' THEN
    IF OLD.payload ? 'ownerResolution' THEN RAISE EXCEPTION 'Owner commission decisions are retained' USING ERRCODE='23514'; END IF;
    RETURN OLD;
  END IF;
  IF TG_OP='UPDATE' THEN previous:=OLD.payload;
  ELSE SELECT payload INTO previous FROM alpha_exchange.commissions WHERE id=NEW.id FOR UPDATE;
  END IF;
  resolution:=NEW.payload->'ownerResolution';
  -- Legacy normalization may fill missing display/deadline metadata only.
  IF resolution IS NOT NULL OR previous ? 'ownerResolution' THEN
    IF (previous->>'displayNumber' IS NOT NULL AND NEW.payload->'displayNumber' IS DISTINCT FROM previous->'displayNumber')
      OR (previous->>'dueAt' IS NOT NULL AND NEW.payload->'dueAt' IS DISTINCT FROM previous->'dueAt')
      OR (previous->>'displayNumber' IS NULL AND NEW.payload ? 'displayNumber'
        AND (jsonb_typeof(NEW.payload->'displayNumber') IS DISTINCT FROM 'number' OR (NEW.payload->>'displayNumber')::numeric<1
          OR trunc((NEW.payload->>'displayNumber')::numeric)<>(NEW.payload->>'displayNumber')::numeric))
      OR (previous->>'dueAt' IS NULL AND NEW.payload ? 'dueAt'
        AND (jsonb_typeof(NEW.payload->'dueAt') IS DISTINCT FROM 'string'
          OR (NEW.payload->>'dueAt')::timestamptz < (NEW.payload->>'createdAt')::timestamptz))
    THEN RAISE EXCEPTION 'Existing commission metadata is immutable' USING ERRCODE='23514'; END IF;
  END IF;
  IF previous ? 'ownerResolution' THEN
    IF resolution IS DISTINCT FROM previous->'ownerResolution' OR
      (NEW.payload-ARRAY['updatedAt','paymentLastCheckedAt','paymentVerificationNotes','paymentConfirmationEmailPending','displayNumber','dueAt'])
        IS DISTINCT FROM (previous-ARRAY['updatedAt','paymentLastCheckedAt','paymentVerificationNotes','paymentConfirmationEmailPending','displayNumber','dueAt'])
    THEN RAISE EXCEPTION 'An owner commission decision is immutable' USING ERRCODE='23514'; END IF;
    RETURN NEW;
  END IF;
  IF resolution IS NULL THEN
    IF NEW.payment_status='waived' OR NEW.payload->>'paymentProvider'='owner_manual'
      THEN RAISE EXCEPTION 'Audited owner decision required' USING ERRCODE='23514'; END IF;
    RETURN NEW;
  END IF;
  PERFORM pg_advisory_xact_lock(61422917);
  IF previous IS NULL OR previous->>'paymentStatus' NOT IN ('pending','overdue')
    OR previous->>'paymentVerificationStatus'='verified' OR previous ? 'paymentBatchSettlement'
    OR EXISTS(SELECT 1 FROM alpha_exchange.commission_batch_receipt_reservations r WHERE NEW.id=ANY(r.commission_ids))
  THEN RAISE EXCEPTION 'A settled or reserved commission cannot be manually overwritten' USING ERRCODE='23514'; END IF;
  SELECT payload INTO actor FROM alpha_exchange.users WHERE id=resolution->>'actorUserId' FOR SHARE;
  IF actor IS NULL OR coalesce(actor->>'disabled','false')='true'
    OR NOT(coalesce(actor->>'role'='owner',false) OR coalesce(actor->'roles' @> '["owner"]'::jsonb,false))
  THEN RAISE EXCEPTION 'Active owner authorization required' USING ERRCODE='42501'; END IF;
  IF NEW.payload->>'id' IS DISTINCT FROM NEW.id OR NEW.payload->>'sellerId' IS DISTINCT FROM NEW.seller_id
    OR NEW.payload->>'paymentStatus' IS DISTINCT FROM NEW.payment_status
    OR (NEW.payload-ARRAY['displayNumber','dueAt','ownerResolution','paymentStatus','updatedAt','paymentProvider','paymentNetwork','payerWalletAddress',
      'recipientWalletAddress','paymentSignature','paymentVerificationStatus','paymentVerificationNotes','paymentLastCheckedAt',
      'paymentSubmittedAt','paymentBatchSettlement','paymentVerifiedAt','paidAt','paymentConfirmationEmailPending'])
    IS DISTINCT FROM (previous-ARRAY['displayNumber','dueAt','ownerResolution','paymentStatus','updatedAt','paymentProvider','paymentNetwork','payerWalletAddress',
      'recipientWalletAddress','paymentSignature','paymentVerificationStatus','paymentVerificationNotes','paymentLastCheckedAt',
      'paymentSubmittedAt','paymentBatchSettlement','paymentVerifiedAt','paidAt','paymentConfirmationEmailPending'])
  THEN RAISE EXCEPTION 'Owner decision must preserve the issued commission identity' USING ERRCODE='23514'; END IF;
  SELECT coalesce(jsonb_agg(checkout_id ORDER BY checkout_id),'[]'::jsonb) INTO expected
    FROM alpha_exchange.commission_checkouts c WHERE c.seller_id=NEW.seller_id
      AND c.payload->'commissions' @> jsonb_build_array(jsonb_build_object('id',NEW.id));
  SELECT coalesce(jsonb_object_agg(key,value),'{}'::jsonb) INTO previous_payment FROM jsonb_each(previous)
    WHERE key=ANY(ARRAY['paymentProvider','paymentNetwork','payerWalletAddress','recipientWalletAddress','paymentSignature',
      'paymentVerificationStatus','paymentVerificationNotes','paymentLastCheckedAt','paymentSubmittedAt','paymentBatchSettlement',
      'paymentVerifiedAt','paidAt','paymentConfirmationEmailPending']);
  IF resolution->'retiredCheckoutIds' IS DISTINCT FROM expected OR resolution->'previousPayment' IS DISTINCT FROM previous_payment
  THEN RAISE EXCEPTION 'Owner decision must retain the original payment evidence' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_owner_commission_resolution BEFORE INSERT OR UPDATE OR DELETE ON alpha_exchange.commissions
  FOR EACH ROW EXECUTE FUNCTION alpha_exchange.guard_owner_commission_resolution();

CREATE OR REPLACE FUNCTION alpha_exchange.check_owner_commission_resolution() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,alpha_exchange AS $$
DECLARE fee jsonb; resolution jsonb;
BEGIN
  IF TG_TABLE_NAME='audit_logs' THEN
    IF NEW.payload->'newValue'->>'kind' IS DISTINCT FROM 'commission_owner_resolution_v1' THEN RETURN NULL; END IF;
    resolution:=NEW.payload->'newValue'->'resolution';
    SELECT payload INTO fee FROM alpha_exchange.commissions WHERE id=resolution->>'commissionId';
    IF fee->'ownerResolution' IS DISTINCT FROM resolution THEN
      RAISE EXCEPTION 'Owner decision journal and commission must commit together' USING ERRCODE='23514'; END IF;
  ELSE SELECT payload INTO fee FROM alpha_exchange.commissions WHERE id=NEW.id;
  END IF;
  IF fee ? 'ownerResolution' AND NOT alpha_exchange.valid_owner_commission_resolution(fee) THEN
    RAISE EXCEPTION 'Invalid owner commission decision journal' USING ERRCODE='23514';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER check_owner_commission_resolution AFTER INSERT OR UPDATE ON alpha_exchange.commissions
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION alpha_exchange.check_owner_commission_resolution();
CREATE CONSTRAINT TRIGGER check_owner_commission_journal AFTER INSERT OR UPDATE ON alpha_exchange.audit_logs
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION alpha_exchange.check_owner_commission_resolution();

CREATE OR REPLACE FUNCTION alpha_exchange.protect_owner_commission_journal() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,alpha_exchange AS $$
DECLARE previous jsonb; resolution jsonb; actor jsonb;
BEGIN
  IF TG_OP='DELETE' THEN
    IF OLD.payload->'newValue'->>'kind'='commission_owner_resolution_v1' THEN
      RAISE EXCEPTION 'Owner commission journal is immutable' USING ERRCODE='23514'; END IF;
    RETURN OLD;
  END IF;
  IF TG_OP='UPDATE' THEN previous:=OLD.payload;
  ELSE SELECT payload INTO previous FROM alpha_exchange.audit_logs WHERE id=NEW.id FOR UPDATE;
  END IF;
  IF previous->'newValue'->>'kind'='commission_owner_resolution_v1' THEN
    IF previous IS DISTINCT FROM NEW.payload THEN RAISE EXCEPTION 'Owner commission journal is immutable' USING ERRCODE='23514'; END IF;
    RETURN NEW;
  END IF;
  IF NEW.payload->'newValue'->>'kind' IS DISTINCT FROM 'commission_owner_resolution_v1' THEN RETURN NEW; END IF;
  IF previous IS NOT NULL THEN RAISE EXCEPTION 'Owner operation identity already exists' USING ERRCODE='23505'; END IF;
  resolution:=NEW.payload->'newValue'->'resolution';
  PERFORM pg_advisory_xact_lock(61422917);
  SELECT payload INTO actor FROM alpha_exchange.users WHERE id=NEW.actor_user_id FOR SHARE;
  IF actor IS NULL OR coalesce(actor->>'disabled','false')='true'
    OR NOT(coalesce(actor->>'role'='owner',false) OR coalesce(actor->'roles' @> '["owner"]'::jsonb,false))
    OR resolution->>'actorUserId' IS DISTINCT FROM NEW.actor_user_id
    OR resolution->>'sellerId' IS DISTINCT FROM NEW.target_user_id
    OR resolution->>'id' IS DISTINCT FROM NEW.id
  THEN RAISE EXCEPTION 'Active owner authorization required' USING ERRCODE='42501'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER protect_owner_commission_journal BEFORE INSERT OR UPDATE OR DELETE ON alpha_exchange.audit_logs
  FOR EACH ROW EXECUTE FUNCTION alpha_exchange.protect_owner_commission_journal();

CREATE OR REPLACE FUNCTION alpha_exchange.owner_checkout_successor(invoice jsonb, original jsonb)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,alpha_exchange AS $$
SELECT coalesce(
  original->'checkoutPolicy'='{"version":3,"id":"owner_wallet_usdt_v3"}'::jsonb
  AND invoice->'checkoutPolicy'=original->'checkoutPolicy' AND invoice->>'sellerId'=original->>'sellerId'
  AND (invoice->>'createdAt')::timestamptz >= (original->>'createdAt')::timestamptz
  AND EXISTS (SELECT 1 FROM jsonb_array_elements(original->'commissions') m
    JOIN alpha_exchange.commissions c ON c.id=m->>'id' WHERE alpha_exchange.valid_owner_commission_resolution(c.payload)
      AND c.payload->'ownerResolution'->'retiredCheckoutIds' ? (original->>'id'))
  AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(original->'commissions') m
    JOIN alpha_exchange.commissions c ON c.id=m->>'id' WHERE alpha_exchange.valid_owner_commission_resolution(c.payload)
      AND (invoice->>'createdAt')::timestamptz < (c.payload->'ownerResolution'->>'recordedAt')::timestamptz)
  AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(original->'commissions') m
    LEFT JOIN alpha_exchange.commissions c ON c.id=m->>'id'
    WHERE c.id IS NULL OR (NOT alpha_exchange.valid_owner_commission_resolution(c.payload)
      AND NOT(invoice->'commissions' @> jsonb_build_array(m))))
  AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(invoice->'commissions') m
    LEFT JOIN alpha_exchange.commissions c ON c.id=m->>'id'
    WHERE c.id IS NULL OR c.seller_id IS DISTINCT FROM invoice->>'sellerId'
      OR c.payload ? 'ownerResolution'
      OR c.payload->>'createdAt' IS DISTINCT FROM m->>'createdAt'
      OR (c.payload->>'commissionAmount')::numeric*1000000 IS DISTINCT FROM (m->>'dueMicros')::numeric),false)
$$;

CREATE OR REPLACE FUNCTION alpha_exchange.guard_owner_retired_receipt() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,alpha_exchange AS $$
DECLARE issued jsonb; old_invoice jsonb;
BEGIN
  PERFORM pg_advisory_xact_lock(61422917);
  IF EXISTS(SELECT 1 FROM alpha_exchange.commissions c WHERE c.id=ANY(NEW.commission_ids) AND c.payload ? 'ownerResolution')
    THEN RAISE EXCEPTION 'Owner-resolved commission cannot receive an automatic credit' USING ERRCODE='23514'; END IF;
  SELECT payload INTO issued FROM alpha_exchange.commission_checkouts WHERE checkout_id=NEW.batch_id;
  IF issued IS NULL OR NEW.checkout_settlement IS NULL THEN RETURN NEW; END IF;
  -- A late payment to a retired group cannot be misattributed to its smaller successor,
  -- even when the amount happens to equal the successor's exact reference.
  FOR old_invoice IN SELECT c.payload FROM alpha_exchange.commission_checkouts c WHERE c.checkout_id<>NEW.batch_id
    AND c.seller_id=NEW.seller_id AND c.payload->>'network'=issued->>'network'
    AND c.payload->'onchainRoute'->>'recipient'=issued->'onchainRoute'->>'recipient'
    AND EXISTS(SELECT 1 FROM jsonb_array_elements(c.payload->'commissions') m WHERE m->>'id'=ANY(NEW.commission_ids))
    AND EXISTS(SELECT 1 FROM alpha_exchange.commissions f WHERE alpha_exchange.valid_owner_commission_resolution(f.payload)
      AND f.payload->'ownerResolution'->'retiredCheckoutIds' ? c.checkout_id)
  LOOP
    IF abs((NEW.checkout_settlement->'receipt'->>'amountMicros')::numeric-(old_invoice->>'dueMicros')::numeric)
      <=alpha_exchange.commission_checkout_tolerance_micros() THEN
      RAISE EXCEPTION 'Retired invoice receipt requires owner review' USING ERRCODE='23514';
    END IF;
  END LOOP;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_owner_retired_receipt BEFORE INSERT OR UPDATE ON alpha_exchange.commission_batch_receipt_reservations
  FOR EACH ROW EXECUTE FUNCTION alpha_exchange.guard_owner_retired_receipt();

CREATE OR REPLACE FUNCTION alpha_exchange.check_onchain_checkout_issuance() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog,alpha_exchange AS $$
DECLARE data jsonb := NEW.payload->'newValue'; invoice jsonb := data->'checkout'; route jsonb := invoice->'onchainRoute';
  policy jsonb := invoice->'checkoutPolicy'; member jsonb; existing boolean; original_id text;
BEGIN
  IF data->>'kind' IS DISTINCT FROM 'commission_checkout_issued_v1' THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(61422917);
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(invoice->'commissions') m JOIN alpha_exchange.commissions c ON c.id=m->>'id'
    WHERE c.payload->'checkoutPolicy' IS DISTINCT FROM policy) THEN RAISE EXCEPTION 'Checkout cohort mismatch' USING ERRCODE='23514'; END IF;
  IF policy IS NULL THEN
    IF (route IS NOT NULL AND (route->'version' IS DISTINCT FROM '2'::jsonb OR invoice->>'network' IS DISTINCT FROM 'TRC20'))
      OR EXISTS (SELECT 1 FROM jsonb_array_elements(invoice->'commissions') m JOIN alpha_exchange.commissions c ON c.id=m->>'id'
        WHERE c.payload->'onchainRoute' IS DISTINCT FROM route) THEN RAISE EXCEPTION 'Checkout recipient mismatch' USING ERRCODE='23514'; END IF;
    RETURN NEW;
  END IF;
  IF policy IS DISTINCT FROM '{"version":3,"id":"owner_wallet_usdt_v3"}'::jsonb
    OR route->>'network' IS DISTINCT FROM invoice->>'network' OR coalesce(invoice->>'network','') NOT IN ('TRC20','ERC20','BEP20') THEN
    RAISE EXCEPTION 'Unrecognized receiving route' USING ERRCODE='23514';
  END IF;
  SELECT EXISTS (SELECT 1 FROM alpha_exchange.commission_checkouts c WHERE c.checkout_id=invoice->>'id' AND c.payload=invoice) INTO existing;
  IF invoice->>'network'='TRC20' THEN
    IF route IS DISTINCT FROM '{"version":2,"network":"TRC20","recipient":"TMJSbY4sKzPn5rDbnuDPwCuuqrS3SiC63Z"}'::jsonb THEN
      RAISE EXCEPTION 'Unapproved TRON receiver' USING ERRCODE='23514'; END IF;
  ELSIF route->'version' IS DISTINCT FROM '3'::jsonb OR jsonb_typeof(route->'fromBlock') IS DISTINCT FROM 'number'
    OR coalesce(route->>'fromBlock','') !~ '^(0|[1-9][0-9]{0,15})$' OR (route->>'fromBlock')::numeric>9007199254740991
    OR coalesce(route->>'fromBlockHash','') !~ '^0x[a-f0-9]{64}$'
    OR NOT EXISTS (SELECT 1 FROM alpha_exchange.commission_evm_rail_policy r
      WHERE r.network=route->>'network' AND to_jsonb(r.chain_id)=route->'chainId' AND to_jsonb(r.decimals)=route->'decimals'
      AND r.contract=route->>'tokenContract' AND r.recipient=route->>'recipient' AND (existing OR r.enabled_at<=clock_timestamp())) THEN
    RAISE EXCEPTION 'Unapproved EVM checkout destination or anchor' USING ERRCODE='23514';
  END IF;
  FOR member IN SELECT value FROM jsonb_array_elements(invoice->'commissions') LOOP
    INSERT INTO alpha_exchange.commission_v3_fee_memberships(fee_id,checkout_id) VALUES(member->>'id',invoice->>'id')
      ON CONFLICT(fee_id) DO NOTHING;
    SELECT checkout_id INTO original_id FROM alpha_exchange.commission_v3_fee_memberships WHERE fee_id=member->>'id';
    IF original_id IS DISTINCT FROM invoice->>'id' AND NOT existing THEN
      IF alpha_exchange.owner_checkout_successor(invoice,(SELECT payload FROM alpha_exchange.commission_checkouts WHERE checkout_id=original_id)) THEN
        IF EXISTS(SELECT 1 FROM alpha_exchange.commission_checkouts c WHERE c.checkout_id<>invoice->>'id'
          AND c.payload->>'sellerId'=invoice->>'sellerId' AND c.payload->'commissions'=invoice->'commissions'
          AND c.payload->>'network'=invoice->>'network') THEN
          RAISE EXCEPTION 'Reuse the current owner-adjusted checkout instructions' USING ERRCODE='23505';
        END IF;
      ELSE
        PERFORM alpha_exchange.assert_owner_checkout_network_switch(invoice,original_id);
      END IF;
    END IF;
  END LOOP;
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION alpha_exchange.check_evm_fee_settlement() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,alpha_exchange AS $$
DECLARE fee jsonb; route jsonb; key text; id text;
BEGIN
  SELECT payload INTO fee FROM alpha_exchange.commissions WHERE alpha_exchange.commissions.id=NEW.id;
  IF fee ? 'ownerResolution' THEN
    IF NOT alpha_exchange.valid_owner_commission_resolution(fee) THEN RAISE EXCEPTION 'Invalid owner commission decision journal' USING ERRCODE='23514'; END IF;
    RETURN NULL;
  END IF;
  IF fee->>'paymentStatus' IS DISTINCT FROM 'paid' AND fee->>'paymentVerificationStatus' IS DISTINCT FROM 'verified' THEN RETURN NULL; END IF;
  id := fee->'paymentBatchSettlement'->>'batchId';
  IF fee->>'paymentStatus' IS DISTINCT FROM 'paid' OR fee->>'paymentVerificationStatus' IS DISTINCT FROM 'verified' OR NOT EXISTS (
    SELECT 1 FROM alpha_exchange.commission_v3_fee_memberships m
      JOIN alpha_exchange.commission_checkouts original ON original.checkout_id=m.checkout_id
      JOIN alpha_exchange.commission_checkouts chosen ON chosen.checkout_id=id
      WHERE m.fee_id=NEW.id AND (m.checkout_id=id OR alpha_exchange.owner_checkout_successor(chosen.payload,original.payload) OR (
        original.payload->'checkoutPolicy'='{"version":3,"id":"owner_wallet_usdt_v3"}'::jsonb
        AND chosen.payload->'checkoutPolicy'=original.payload->'checkoutPolicy'
        AND chosen.payload->>'sellerId'=original.payload->>'sellerId'
        AND chosen.payload->'commissions'=original.payload->'commissions'
        AND chosen.payload->'dueMicros'=original.payload->'dueMicros'
        AND chosen.payload->'requestedMicros'=original.payload->'requestedMicros'))
  ) THEN RAISE EXCEPTION 'Missing original fee checkout' USING ERRCODE='23514'; END IF;
  IF EXISTS (SELECT 1 FROM alpha_exchange.commission_batch_receipt_reservations r
    WHERE NEW.id=ANY(r.commission_ids) AND r.batch_id<>id) THEN
    RAISE EXCEPTION 'The commission group already has a different settled receipt' USING ERRCODE='23505';
  END IF;
  SELECT payload->'onchainRoute' INTO route FROM alpha_exchange.commission_checkouts WHERE checkout_id=id;
  key := alpha_exchange.fee_ledger_receipt_key(fee);
  IF route IS NULL OR fee->>'paymentNetwork' IS DISTINCT FROM route->>'network' OR fee->>'recipientWalletAddress' IS DISTINCT FROM route->>'recipient'
    OR NOT EXISTS (SELECT 1 FROM alpha_exchange.commission_batch_receipt_reservations r
      WHERE r.signature_key=key AND r.batch_id=id AND r.seller_id=fee->>'sellerId' AND NEW.id=ANY(r.commission_ids)
        AND r.checkout_settlement->'receipt'->>'recipient'=route->>'recipient'
        AND r.checkout_settlement->'receipt'->>'signature'=fee->>'paymentSignature'
        AND r.checkout_settlement->'receipt'->>'network'=route->>'network')
    OR (route->'version'='3'::jsonb AND (key IS DISTINCT FROM ('evm:'||(route->>'chainId')||':'||substr(fee->>'paymentSignature',3))
      OR NOT EXISTS(SELECT 1 FROM alpha_exchange.commission_evm_receipt_claims proof
        WHERE proof.checkout_id=id AND proof.chain_id=(route->>'chainId')::int AND proof.tx_hash=substr(fee->>'paymentSignature',3))))
    THEN RAISE EXCEPTION 'Finalized proof differs from commission receiving route' USING ERRCODE='23514'; END IF;
  RETURN NULL;
END $$;
CREATE OR REPLACE FUNCTION alpha_exchange.check_onchain_fee_settlement() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, alpha_exchange AS $$
DECLARE fee jsonb; route jsonb;
BEGIN
  SELECT payload INTO fee FROM alpha_exchange.commissions WHERE id=NEW.id;
  IF fee ? 'ownerResolution' THEN
    IF NOT alpha_exchange.valid_owner_commission_resolution(fee) THEN RAISE EXCEPTION 'Invalid owner commission decision journal' USING ERRCODE='23514'; END IF;
    RETURN NULL;
  END IF;
  route := fee->'onchainRoute';
  IF route IS NULL OR (fee->>'paymentStatus' IS DISTINCT FROM 'paid'
    AND fee->>'paymentVerificationStatus' IS DISTINCT FROM 'verified') THEN RETURN NULL; END IF;
  IF fee->>'paymentStatus' IS DISTINCT FROM 'paid' OR fee->>'paymentVerificationStatus' IS DISTINCT FROM 'verified'
    OR fee->>'paymentNetwork' IS DISTINCT FROM 'TRC20' OR fee->>'recipientWalletAddress' IS DISTINCT FROM route->>'recipient'
    OR coalesce(fee->>'paymentSignature','') !~ '^[0-9a-f]{64}$' OR NOT EXISTS (
      SELECT 1 FROM alpha_exchange.commission_batch_receipt_reservations proof
      JOIN alpha_exchange.commission_checkouts issued ON issued.checkout_id=proof.batch_id
      WHERE proof.signature_key=fee->>'paymentSignature' AND proof.batch_id=fee->'paymentBatchSettlement'->>'batchId'
        AND proof.seller_id=fee->>'sellerId' AND NEW.id=ANY(proof.commission_ids)
        AND issued.payload->'onchainRoute'=route
        AND proof.checkout_settlement->'receipt'->>'network'='TRC20'
        AND proof.checkout_settlement->'receipt'->>'recipient'=route->>'recipient'
        AND proof.checkout_settlement->'receipt'->>'signature'=fee->>'paymentSignature'
    ) THEN
    RAISE EXCEPTION 'Missing receipt for the issued on-chain fee recipient' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION alpha_exchange.valid_owner_commission_resolution(jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION alpha_exchange.guard_owner_commission_resolution() FROM PUBLIC;
REVOKE ALL ON FUNCTION alpha_exchange.check_owner_commission_resolution() FROM PUBLIC;
REVOKE ALL ON FUNCTION alpha_exchange.protect_owner_commission_journal() FROM PUBLIC;
REVOKE ALL ON FUNCTION alpha_exchange.owner_checkout_successor(jsonb,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION alpha_exchange.guard_owner_retired_receipt() FROM PUBLIC;
DO $writer_grants$
DECLARE writer name;
BEGIN
  FOR writer IN SELECT rolname FROM pg_roles r WHERE rolname NOT IN ('anon','authenticated')
    AND has_schema_privilege(r.oid,'alpha_exchange','USAGE')
    AND has_table_privilege(r.oid,'alpha_exchange.audit_logs','SELECT')
    AND has_table_privilege(r.oid,'alpha_exchange.audit_logs','INSERT')
    AND has_table_privilege(r.oid,'alpha_exchange.audit_logs','UPDATE')
    AND has_table_privilege(r.oid,'alpha_exchange.commissions','SELECT')
    AND has_table_privilege(r.oid,'alpha_exchange.commissions','INSERT')
    AND has_table_privilege(r.oid,'alpha_exchange.commissions','UPDATE')
    AND has_table_privilege(r.oid,'alpha_exchange.users','SELECT')
    AND has_table_privilege(r.oid,'alpha_exchange.commission_checkouts','SELECT')
  LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION alpha_exchange.valid_owner_commission_resolution(jsonb),alpha_exchange.owner_checkout_successor(jsonb,jsonb) TO %I',writer);
  END LOOP;
END $writer_grants$;
COMMIT;
