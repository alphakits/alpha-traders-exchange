-- Apply only with the reviewed commission UX release. No payment or fee row is altered.
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';
SELECT pg_advisory_xact_lock(61422917);
-- Alternative instructions retain the first immutable membership and all old
-- addresses/references. They never credit a payment or change a fee's policy.
CREATE OR REPLACE FUNCTION alpha_exchange.assert_owner_checkout_network_switch(invoice jsonb, original_id text)
RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog,alpha_exchange AS $$
DECLARE original jsonb; ids text[];
BEGIN
  PERFORM pg_advisory_xact_lock(61422917);
  SELECT payload INTO original FROM alpha_exchange.commission_checkouts WHERE checkout_id=original_id;
  IF original IS NULL OR invoice->'checkoutPolicy' IS DISTINCT FROM '{"version":3,"id":"owner_wallet_usdt_v3"}'::jsonb
    OR original->'checkoutPolicy' IS DISTINCT FROM invoice->'checkoutPolicy'
    OR invoice->>'sellerId' IS DISTINCT FROM original->>'sellerId'
    OR invoice->'commissions' IS DISTINCT FROM original->'commissions'
    OR invoice->'dueMicros' IS DISTINCT FROM original->'dueMicros'
    OR invoice->'requestedMicros' IS DISTINCT FROM original->'requestedMicros'
    OR (invoice->>'createdAt')::timestamptz < (original->>'createdAt')::timestamptz
  THEN RAISE EXCEPTION 'Network switch must preserve the exact commission group' USING ERRCODE='23514'; END IF;
  SELECT array_agg(member->>'id') INTO ids FROM jsonb_array_elements(invoice->'commissions') member;
  IF EXISTS (SELECT 1 FROM alpha_exchange.commission_checkouts c
      WHERE c.payload->>'sellerId'=original->>'sellerId' AND c.payload->'commissions'=original->'commissions'
        AND c.payload->>'network'=invoice->>'network' AND c.checkout_id<>invoice->>'id')
  THEN RAISE EXCEPTION 'Reuse the existing instructions for this network' USING ERRCODE='23505'; END IF;
  IF EXISTS (SELECT 1 FROM alpha_exchange.commissions c WHERE c.id=ANY(ids) AND (
      c.payment_status NOT IN ('pending','overdue') OR c.payload->>'paymentVerificationStatus' IN ('verified','pending_verification')
      OR nullif(c.payload->>'paymentSignature','') IS NOT NULL OR nullif(c.payload->>'paymentSubmittedAt','') IS NOT NULL))
    OR EXISTS (SELECT 1 FROM alpha_exchange.commission_batch_receipt_reservations r WHERE r.commission_ids && ids)
    OR EXISTS (SELECT 1 FROM alpha_exchange.audit_logs a JOIN alpha_exchange.commission_checkouts c
      ON c.checkout_id=a.payload->'newValue'->>'checkoutId'
      WHERE c.payload->>'sellerId'=original->>'sellerId' AND c.payload->'commissions'=original->'commissions'
        AND a.payload->'newValue'->>'kind' IN ('commission_checkout_attempt_v1','commission_checkout_receipt_recovery_v1','commission_checkout_settled_v1'))
  THEN RAISE EXCEPTION 'A payment is already being checked; keep its instructions' USING ERRCODE='23514'; END IF;
END $$;
REVOKE ALL ON FUNCTION alpha_exchange.assert_owner_checkout_network_switch(jsonb,text) FROM PUBLIC;
-- Grant only to existing server writers; no table/schema privileges are added.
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
    AND has_table_privilege(r.oid,'alpha_exchange.commission_checkouts','SELECT')
    AND has_table_privilege(r.oid,'alpha_exchange.commission_v3_fee_memberships','SELECT')
  LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION alpha_exchange.assert_owner_checkout_network_switch(jsonb,text) TO %I',writer);
  END LOOP;
END $writer_grants$;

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
      PERFORM alpha_exchange.assert_owner_checkout_network_switch(invoice,original_id);
    END IF;
  END LOOP;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION alpha_exchange.check_evm_fee_settlement() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,alpha_exchange AS $$
DECLARE fee jsonb; route jsonb; key text; id text;
BEGIN
  SELECT payload INTO fee FROM alpha_exchange.commissions WHERE alpha_exchange.commissions.id=NEW.id;
  IF fee->>'paymentStatus' IS DISTINCT FROM 'paid' AND fee->>'paymentVerificationStatus' IS DISTINCT FROM 'verified' THEN RETURN NULL; END IF;
  id := fee->'paymentBatchSettlement'->>'batchId';
  IF fee->>'paymentStatus' IS DISTINCT FROM 'paid' OR fee->>'paymentVerificationStatus' IS DISTINCT FROM 'verified' OR NOT EXISTS (
    SELECT 1 FROM alpha_exchange.commission_v3_fee_memberships m
      JOIN alpha_exchange.commission_checkouts original ON original.checkout_id=m.checkout_id
      JOIN alpha_exchange.commission_checkouts chosen ON chosen.checkout_id=id
      WHERE m.fee_id=NEW.id AND (m.checkout_id=id OR (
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
-- Keep every existing reservation check; exempt only chain-bound alternatives for this exact fee group.
CREATE OR REPLACE FUNCTION alpha_exchange.reserve_commission_checkout()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, alpha_exchange AS $$
DECLARE
  data jsonb; checkout jsonb; existing jsonb; ids text[]; key text;
  reservation alpha_exchange.commission_batch_receipt_reservations%ROWTYPE;
  expected_count integer; found_count integer; amounts bigint[];
BEGIN
  data := NEW.payload->'newValue';
  IF data->>'kind'='commission_checkout_receipt_recovery_v1' THEN
    PERFORM pg_advisory_xact_lock(61422917);
    SELECT payload INTO checkout FROM alpha_exchange.commission_checkouts WHERE checkout_id=data->>'checkoutId';
    IF checkout IS NULL OR NEW.id IS DISTINCT FROM ((data->>'checkoutId') || ':receipt-recovery')
      OR NEW.target_user_id IS DISTINCT FROM checkout->>'sellerId' THEN
      RAISE EXCEPTION 'Invalid checkout recovery target' USING ERRCODE='23514';
    END IF;
    SELECT payload INTO existing FROM alpha_exchange.commission_checkout_receipt_recoveries WHERE checkout_id=data->>'checkoutId';
    IF existing IS NOT NULL THEN
      IF existing IS DISTINCT FROM data OR NOT EXISTS(SELECT 1 FROM alpha_exchange.commission_checkout_receipt_recoveries
        WHERE checkout_id=data->>'checkoutId' AND approved_by_user_id=NEW.actor_user_id) THEN
        RAISE EXCEPTION 'Immutable checkout recovery changed' USING ERRCODE='23514';
      END IF;
      RETURN NEW;
    END IF;
    IF NOT EXISTS(SELECT 1 FROM alpha_exchange.users WHERE id=NEW.actor_user_id
      AND (payload->>'role'='owner' OR payload->'roles' @> '["owner"]'::jsonb)
      AND coalesce(payload->>'disabled','false')<>'true')
      OR data->>'network' IS DISTINCT FROM checkout->>'network'
      OR jsonb_typeof(data->'amountMicros') IS DISTINCT FROM 'number'
      OR (data->>'amountMicros')::numeric<>trunc((data->>'amountMicros')::numeric)
      OR (data->>'amountMicros')::numeric NOT BETWEEN greatest(1,(checkout->>'dueMicros')::numeric-alpha_exchange.commission_checkout_tolerance_micros()) AND (checkout->>'dueMicros')::numeric+alpha_exchange.commission_checkout_tolerance_micros()
      OR jsonb_typeof(data->'timestamp') IS DISTINCT FROM 'number'
      OR (data->>'timestamp')::numeric<>trunc((data->>'timestamp')::numeric)
      OR (data->>'timestamp')::numeric < extract(epoch FROM (checkout->>'createdAt')::timestamptz)*1000
      OR jsonb_typeof(data->'timestampToleranceMs') IS DISTINCT FROM 'number'
      OR (data->>'timestampToleranceMs')::numeric<>trunc((data->>'timestampToleranceMs')::numeric)
      OR (data->>'timestampToleranceMs')::numeric NOT BETWEEN 0 AND 60000 THEN
      RAISE EXCEPTION 'Owner deposit recovery required' USING ERRCODE='23514';
    END IF;
    INSERT INTO alpha_exchange.commission_checkout_receipt_recoveries(checkout_id,approved_by_user_id,created_at,payload)
    VALUES(data->>'checkoutId',NEW.actor_user_id,NEW.created_at,data);
    RETURN NEW;
  END IF;
  IF data->>'kind' NOT IN ('commission_checkout_issued_v1', 'commission_checkout_settled_v1') OR data->>'kind' IS NULL THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(61422917);
  checkout := data->'checkout';
  IF jsonb_typeof(checkout) IS DISTINCT FROM 'object' OR checkout->>'id' IS NULL
    OR checkout->>'sellerId' IS DISTINCT FROM NEW.actor_user_id OR checkout->>'sellerId' IS DISTINCT FROM NEW.target_user_id
    OR coalesce(checkout->>'network','') NOT IN ('TRC20', 'BEP20', 'ERC20')
    OR jsonb_typeof(checkout->'commissions') IS DISTINCT FROM 'array'
    OR jsonb_typeof(checkout->'expectedMicros') IS DISTINCT FROM 'number'
    OR jsonb_typeof(checkout->'dueMicros') IS DISTINCT FROM 'number'
    OR (checkout->>'expectedMicros')::numeric <> trunc((checkout->>'expectedMicros')::numeric)
    OR (checkout->>'dueMicros')::numeric <> trunc((checkout->>'dueMicros')::numeric)
    OR (checkout->>'expectedMicros')::numeric NOT BETWEEN 1 AND 9007199254740991
    OR (checkout->>'dueMicros')::numeric NOT BETWEEN 1 AND 9007199254740991
    OR abs((checkout->>'expectedMicros')::numeric - (checkout->>'dueMicros')::numeric) > alpha_exchange.commission_checkout_tolerance_micros() THEN
    RAISE EXCEPTION 'Invalid automatic checkout' USING ERRCODE='23514';
  END IF;
  IF checkout ? 'roundedMicros' AND (
    jsonb_typeof(checkout->'roundedMicros') IS DISTINCT FROM 'number'
    OR (checkout->>'roundedMicros')::numeric <> trunc((checkout->>'roundedMicros')::numeric)
    OR (checkout->>'roundedMicros')::numeric <> ceil((checkout->>'expectedMicros')::numeric/1000000)*1000000
    OR (checkout->>'roundedMicros')::numeric <= (checkout->>'expectedMicros')::numeric
    OR (checkout->>'roundedMicros')::numeric < (checkout->>'dueMicros')::numeric
    OR (checkout->>'roundedMicros')::numeric - (checkout->>'dueMicros')::numeric > alpha_exchange.commission_checkout_tolerance_micros()
    OR checkout->>'expectedMicros' IS DISTINCT FROM checkout->>'requestedMicros') THEN
    RAISE EXCEPTION 'Invalid rounded checkout reference' USING ERRCODE='23514';
  END IF;
  amounts := ARRAY[(checkout->>'expectedMicros')::bigint];
  IF checkout ? 'roundedMicros' THEN amounts := array_append(amounts,(checkout->>'roundedMicros')::bigint); END IF;
  SELECT array_agg(value->>'id' ORDER BY value->>'id'), count(*) INTO ids, expected_count
  FROM jsonb_array_elements(checkout->'commissions');
  IF expected_count NOT BETWEEN 1 AND 100 OR expected_count <> (SELECT count(DISTINCT id) FROM unnest(ids) AS id)
    OR (SELECT sum((value->>'dueMicros')::numeric) FROM jsonb_array_elements(checkout->'commissions')) IS DISTINCT FROM (checkout->>'dueMicros')::numeric THEN
    RAISE EXCEPTION 'Invalid automatic checkout membership' USING ERRCODE='23514';
  END IF;
  SELECT payload INTO existing FROM alpha_exchange.commission_checkouts WHERE checkout_id=checkout->>'id';
  IF data->>'kind'='commission_checkout_issued_v1' THEN
    IF NEW.id IS DISTINCT FROM ((checkout->>'id') || ':issued') OR NEW.created_at IS DISTINCT FROM (checkout->>'createdAt')::timestamptz THEN
      RAISE EXCEPTION 'Invalid automatic checkout issuance' USING ERRCODE='23514';
    END IF;
    IF existing IS NOT NULL THEN
      IF existing IS DISTINCT FROM checkout THEN RAISE EXCEPTION 'Immutable checkout changed' USING ERRCODE='23514'; END IF;
      RETURN NEW;
    END IF;
    SELECT count(*) INTO found_count FROM jsonb_array_elements(checkout->'commissions') AS wanted
    JOIN alpha_exchange.commissions AS commission ON commission.id=wanted->>'id'
    WHERE commission.seller_id=checkout->>'sellerId' AND commission.payment_status IN ('pending','overdue')
      AND commission.payload->>'paymentVerificationStatus' IS DISTINCT FROM 'verified'
      AND commission.payload->>'paymentVerificationStatus' IS DISTINCT FROM 'pending_verification'
      AND coalesce(commission.payload->>'paymentSignature','')=''
      AND (commission.payload->>'commissionAmount')::numeric*1000000=(wanted->>'dueMicros')::numeric
      AND commission.payload->>'createdAt'=wanted->>'createdAt';
    IF found_count<>expected_count THEN RAISE EXCEPTION 'Checkout commissions changed' USING ERRCODE='23514'; END IF;
    IF EXISTS (SELECT 1 FROM alpha_exchange.commissions WHERE
      round((payload->>'paymentExpectedAmount')::numeric*1000000)=ANY(amounts)) THEN
      RAISE EXCEPTION 'Checkout amount already issued to legacy payment' USING ERRCODE='23505';
    END IF;
    INSERT INTO alpha_exchange.commission_checkouts(checkout_id,seller_id,expected_micros,created_at,payload)
    VALUES(checkout->>'id',checkout->>'sellerId',(checkout->>'expectedMicros')::bigint,NEW.created_at,checkout);
    INSERT INTO alpha_exchange.commission_checkout_amount_reservations(amount_micros,checkout_id,created_at)
    SELECT amount,checkout->>'id',NEW.created_at FROM unnest(amounts) AS amount;
    RETURN NEW;
  END IF;
  IF existing IS NULL OR existing IS DISTINCT FROM checkout OR data->>'checkoutId' IS DISTINCT FROM checkout->>'id'
    OR NEW.id IS DISTINCT FROM ((checkout->>'id') || ':settled') THEN
    RAISE EXCEPTION 'Unissued automatic checkout settlement' USING ERRCODE='23514';
  END IF;
  key := CASE WHEN checkout->'onchainRoute'->'version'='3'::jsonb THEN data->'receipt'->>'receiptKey' ELSE alpha_exchange.commission_batch_receipt_key(data->'receipt'->>'signature') END;
  SELECT * INTO reservation FROM alpha_exchange.commission_batch_receipt_reservations WHERE signature_key=key;
  IF FOUND THEN
    IF reservation.batch_id IS DISTINCT FROM checkout->>'id' OR reservation.seller_id IS DISTINCT FROM checkout->>'sellerId'
      OR reservation.commission_ids IS DISTINCT FROM ids THEN
      RAISE EXCEPTION 'Automatic checkout receipt already reserved' USING ERRCODE='23505';
    END IF;
    IF reservation.checkout_settlement IS NOT NULL THEN
      IF reservation.checkout_settlement IS DISTINCT FROM data THEN
        RAISE EXCEPTION 'Immutable checkout settlement changed' USING ERRCODE='23514';
      END IF;
      RETURN NEW;
    END IF;
  END IF;
  IF key IS NULL OR data->'receipt'->>'network' IS DISTINCT FROM checkout->>'network'
    OR jsonb_typeof(data->'receipt'->'amountMicros') IS DISTINCT FROM 'number'
    OR (data->'receipt'->>'amountMicros')::numeric <> trunc((data->'receipt'->>'amountMicros')::numeric)
    OR (data->'receipt'->>'amountMicros')::numeric NOT BETWEEN 1 AND 9007199254740991
    OR abs((data->'receipt'->>'amountMicros')::numeric-(checkout->>'dueMicros')::numeric)>alpha_exchange.commission_checkout_tolerance_micros()
    OR jsonb_typeof(data->'receipt'->'timestamp') IS DISTINCT FROM 'number'
    OR (data->'receipt'->>'timestamp')::numeric <> trunc((data->'receipt'->>'timestamp')::numeric)
    OR ((data->'receipt'->>'amountMicros')::numeric <> ALL(amounts)
      AND NOT (coalesce(data->>'attribution','')='unambiguous_checkout_tolerance_v1'
        AND alpha_exchange.commission_checkout_tolerance_matches(checkout,data->'receipt'))
      AND NOT EXISTS (
      SELECT 1 FROM alpha_exchange.commission_checkout_receipt_recoveries AS approval
      JOIN alpha_exchange.users AS owner ON owner.id=approval.approved_by_user_id
      WHERE approval.checkout_id=checkout->>'id'
        AND (((owner.payload->>'role'='owner' OR owner.payload->'roles' @> '["owner"]'::jsonb)
          AND coalesce(owner.payload->>'disabled','false')<>'true')
          OR EXISTS(SELECT 1 FROM alpha_exchange.commission_batch_receipt_reservations
            WHERE signature_key=key AND batch_id=checkout->>'id' AND seller_id=checkout->>'sellerId'))
        AND approval.payload->>'kind'='commission_checkout_receipt_recovery_v1'
        AND approval.payload->>'checkoutId'=checkout->>'id'
        AND approval.payload->>'network'=checkout->>'network'
        AND (approval.payload->>'amountMicros')::numeric=(data->'receipt'->>'amountMicros')::numeric
        AND (approval.payload->>'amountMicros')::numeric BETWEEN
          greatest(1,(checkout->>'dueMicros')::numeric-alpha_exchange.commission_checkout_tolerance_micros()) AND (checkout->>'dueMicros')::numeric+alpha_exchange.commission_checkout_tolerance_micros()
        AND (approval.payload->>'timestampToleranceMs')::numeric BETWEEN 0 AND 60000
        AND abs((approval.payload->>'timestamp')::numeric-(data->'receipt'->>'timestamp')::numeric)
          <= (approval.payload->>'timestampToleranceMs')::numeric
    ))
    OR (data->'receipt'->>'timestamp')::numeric < extract(epoch FROM (checkout->>'createdAt')::timestamptz)*1000 THEN
    RAISE EXCEPTION 'Checkout receipt does not match issued instructions' USING ERRCODE='23514';
  END IF;
  IF EXISTS(SELECT 1 FROM alpha_exchange.commission_checkout_amount_reservations AS prior
    WHERE prior.amount_micros=(data->'receipt'->>'amountMicros')::bigint AND prior.checkout_id<>checkout->>'id'
      AND NOT alpha_exchange.is_earlier_checkout_received_amount(prior.checkout_id,
        (data->'receipt'->>'amountMicros')::bigint,(data->'receipt'->>'timestamp')::numeric)
      AND NOT alpha_exchange.is_closed_checkout_rounded_reference(prior.checkout_id,
        (data->'receipt'->>'amountMicros')::bigint,extract(epoch FROM (checkout->>'createdAt')::timestamptz)*1000)
      AND NOT alpha_exchange.is_closed_same_seller_checkout_reference(prior.checkout_id,
        checkout,(data->'receipt'->>'amountMicros')::bigint)
      -- owner_switch_same_group_amount_reference_v1: chain-bound siblings settle one immutable fee group.
      AND NOT EXISTS (SELECT 1 FROM alpha_exchange.commission_checkouts AS sibling
        WHERE sibling.checkout_id=prior.checkout_id AND sibling.seller_id=checkout->>'sellerId'
          AND checkout->'checkoutPolicy'='{"version":3,"id":"owner_wallet_usdt_v3"}'::jsonb
          AND sibling.payload->'checkoutPolicy'=checkout->'checkoutPolicy'
          AND sibling.payload->'commissions'=checkout->'commissions'
          AND sibling.payload->'dueMicros'=checkout->'dueMicros'
          AND sibling.payload->'requestedMicros'=checkout->'requestedMicros'
          AND sibling.payload->>'network'<>checkout->>'network'
          AND sibling.payload->'onchainRoute'->>'network'=sibling.payload->>'network'
          AND checkout->'onchainRoute'->>'network'=checkout->>'network'
          AND data->'receipt'->>'network'=checkout->>'network'
          AND data->'receipt'->>'recipient'=checkout->'onchainRoute'->>'recipient')) THEN
    RAISE EXCEPTION 'Receipt amount reserved for another checkout' USING ERRCODE='23505';
  END IF;
  IF EXISTS(SELECT 1 FROM alpha_exchange.commissions AS other WHERE NOT(other.id=ANY(ids))
    AND NOT EXISTS(SELECT 1 FROM alpha_exchange.commission_checkouts AS prior,
      jsonb_array_elements(prior.payload->'commissions') AS member
      WHERE prior.seller_id=other.seller_id AND member->>'id'=other.id
        AND alpha_exchange.is_closed_same_seller_checkout_reference(prior.checkout_id,
          checkout,(data->'receipt'->>'amountMicros')::bigint)) AND (
    round((other.payload->>'paymentExpectedAmount')::numeric*1000000)=(data->'receipt'->>'amountMicros')::numeric
    OR ((other.payload->>'paymentExpectedAmountMode'='legacy_base' OR other.payload->>'paymentExpectedAmount' IS NULL)
      AND round((other.payload->>'commissionAmount')::numeric*1000000)=(data->'receipt'->>'amountMicros')::numeric)
    OR (EXISTS(SELECT 1 FROM jsonb_array_elements_text(coalesce(other.payload->'paymentReservedExpectedAmounts','[]'::jsonb)) AS amount
      WHERE round(amount::numeric*1000000)=(data->'receipt'->>'amountMicros')::numeric)
      AND NOT (alpha_exchange.is_earlier_checkout_received_amount(other.payload->'paymentBatchSettlement'->>'batchId',
        (data->'receipt'->>'amountMicros')::bigint,(data->'receipt'->>'timestamp')::numeric)
        AND EXISTS(SELECT 1 FROM alpha_exchange.commission_checkouts AS prior,
          jsonb_array_elements(prior.payload->'commissions') AS member
          WHERE prior.checkout_id=other.payload->'paymentBatchSettlement'->>'batchId'
            AND prior.seller_id=other.seller_id AND member->>'id'=other.id))
      AND NOT EXISTS(SELECT 1 FROM alpha_exchange.commission_checkouts AS prior,
        jsonb_array_elements(prior.payload->'commissions') AS member
        WHERE prior.seller_id=other.seller_id AND member->>'id'=other.id
          AND alpha_exchange.is_closed_checkout_rounded_reference(prior.checkout_id,
            (data->'receipt'->>'amountMicros')::bigint,extract(epoch FROM (checkout->>'createdAt')::timestamptz)*1000)))
  )) THEN RAISE EXCEPTION 'Receipt amount belongs to another commission' USING ERRCODE='23505'; END IF;
  SELECT * INTO reservation FROM alpha_exchange.commission_batch_receipt_reservations WHERE signature_key=key;
  IF FOUND THEN
    IF reservation.batch_id IS DISTINCT FROM checkout->>'id' OR reservation.seller_id IS DISTINCT FROM checkout->>'sellerId'
      OR reservation.commission_ids IS DISTINCT FROM ids THEN
      RAISE EXCEPTION 'Automatic checkout receipt already reserved' USING ERRCODE='23505';
    END IF;
    UPDATE alpha_exchange.commission_batch_receipt_reservations SET checkout_settlement=data WHERE signature_key=key;
    RETURN NEW;
  END IF;
  IF EXISTS(SELECT 1 FROM alpha_exchange.commissions WHERE alpha_exchange.fee_ledger_receipt_key(payload)=key
    AND (seller_id IS DISTINCT FROM checkout->>'sellerId' OR NOT(id=ANY(ids)))) THEN
    RAISE EXCEPTION 'Checkout receipt already assigned' USING ERRCODE='23505';
  END IF;
  SELECT count(*) INTO found_count FROM jsonb_array_elements(checkout->'commissions') AS wanted
  JOIN alpha_exchange.commissions AS commission ON commission.id=wanted->>'id'
  WHERE commission.seller_id=checkout->>'sellerId' AND commission.payment_status='paid'
    AND commission.payload->>'paymentVerificationStatus'='verified'
    AND alpha_exchange.fee_ledger_receipt_key(commission.payload)=key
    AND commission.payload->'paymentBatchSettlement'->>'batchId'=checkout->>'id'
    AND (commission.payload->>'commissionAmount')::numeric*1000000=(wanted->>'dueMicros')::numeric;
  IF found_count<>expected_count THEN RAISE EXCEPTION 'Checkout settlement must include all commissions' USING ERRCODE='23514'; END IF;
  INSERT INTO alpha_exchange.commission_checkout_amount_reservations(amount_micros,checkout_id,created_at)
  VALUES((data->'receipt'->>'amountMicros')::bigint,checkout->>'id',NEW.created_at)
  ON CONFLICT(amount_micros) DO NOTHING;
  INSERT INTO alpha_exchange.commission_batch_receipt_reservations(signature_key,batch_id,seller_id,commission_ids,approved_by_user_id,created_at,checkout_settlement)
  VALUES(key,checkout->>'id',checkout->>'sellerId',ids,checkout->>'sellerId',NEW.created_at,data);
  RETURN NEW;
END
$$;

COMMIT;
