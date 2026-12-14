-- Advance only never-submitted, unbound balances to the current wallet policy.
-- An overdue date restricts trading, never access to payment. Do not reuse the
-- retired address, re-date charges, delete reservations or create a settlement.
DO $adopt$
DECLARE
  prior text := pg_get_functiondef('alpha_exchange.guard_evm_fee_cohort()'::regprocedure);
  permanent text;
  during_adoption text;
  entered constant text := $anchor$entering := TG_OP = 'INSERT';$anchor$;
  policy_change constant text := $anchor$IF marker IS DISTINCT FROM OLD.payload->'checkoutPolicy' THEN$anchor$;
  stamp timestamptz;
  n integer;
  journal_count integer;
  write_count integer;
BEGIN
  PERFORM set_config('lock_timeout','4s',true);
  PERFORM pg_advisory_xact_lock(61422917);
  LOCK TABLE alpha_exchange.commissions IN SHARE ROW EXCLUSIVE MODE;
  IF NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid='alpha_exchange.commissions'::regclass
    AND tgfoid='alpha_exchange.guard_evm_fee_cohort()'::regprocedure AND tgenabled IN ('O','A'))
    OR position(entered IN prior)=0 OR position(policy_change IN prior)=0
    OR position('Fee policy must be fixed at birth' IN prior)=0
    OR position('Carried commission already has payment instructions' IN prior)=0
  THEN RAISE EXCEPTION 'Unexpected commission policy guard'; END IF;

  CREATE TEMP TABLE eligible_legacy_commissions ON COMMIT DROP AS
  SELECT c.id, c.seller_id, c.payload AS original,
    c.payload || jsonb_build_object('source',coalesce(c.payload->>'source','trade'),
      'checkoutPolicy','{"version":3,"id":"owner_wallet_usdt_v3"}'::jsonb) AS routed
  FROM alpha_exchange.commissions c
  JOIN alpha_exchange.commission_recipient_policy cut ON cut.singleton
  WHERE c.created_at < cut.retired_at AND cut.retired_at <= clock_timestamp()
    AND EXISTS (SELECT FROM alpha_exchange.commission_evm_rail_policy WHERE enabled_at <= clock_timestamp())
    AND c.payment_status IN ('pending','overdue')
    AND c.payload->>'paymentStatus'=c.payment_status
    AND c.payload->>'id'=c.id AND c.payload->>'sellerId'=c.seller_id
    AND (c.payload->>'createdAt')::timestamptz=c.created_at
    AND jsonb_typeof(c.payload->'commissionAmount')='number'
    AND (c.payload->>'commissionAmount')::numeric*1000000 BETWEEN 1 AND 9007199254740991
    AND trunc((c.payload->>'commissionAmount')::numeric*1000000)=(c.payload->>'commissionAmount')::numeric*1000000
    AND (c.payload->>'source' IN ('trade','admin_manual') OR (
      NOT c.payload ? 'source' AND EXISTS (
        SELECT FROM alpha_exchange.trades t WHERE t.id=c.payload->>'tradeId'
          AND t.seller_id=c.seller_id AND t.buyer_id=c.buyer_id
          AND t.purchase_request_id=c.purchase_request_id AND t.completed_at IS NOT NULL)))
    AND c.payload->>'paymentExpectedAmountMode'='unique_v1'
    AND (c.payload->>'paymentExpectedAmount')::numeric > 0
    AND coalesce(c.payload->>'paymentVerificationStatus','') IN ('','failed')
    AND NOT c.payload ?| ARRAY['checkoutPolicy','onchainRoute','paymentSignature','paymentSubmittedAt',
      'paymentVerifiedAt','paidAt','paymentBatchSettlement','ownerResolution','paymentNetwork','paymentProvider',
      'paymentConfirmationEmailPending','recipientWalletAddress','payerWalletAddress','paymentWalletAddress','paymentAddress']
    AND NOT EXISTS (SELECT FROM alpha_exchange.commission_v3_fee_memberships WHERE fee_id=c.id)
    AND NOT EXISTS (SELECT FROM alpha_exchange.commission_checkouts
      WHERE payload->'commissions' @> jsonb_build_array(jsonb_build_object('id',c.id)))
    AND NOT EXISTS (SELECT FROM alpha_exchange.commission_batch_receipt_reservations WHERE c.id=ANY(commission_ids))
    AND NOT EXISTS (SELECT FROM alpha_exchange.audit_logs a WHERE
      a.payload->'newValue'->'checkout'->'commissions' @> jsonb_build_array(jsonb_build_object('id',c.id))
      OR a.payload->'newValue'->'batch'->'commissionIds' @> jsonb_build_array(c.id))
    AND NOT EXISTS (SELECT FROM alpha_exchange.commission_deposit_scan_progress p
      CROSS JOIN LATERAL jsonb_each(p.payload->'networkWindows') w
      CROSS JOIN LATERAL jsonb_array_elements(w.value->'deposits') d
      WHERE p.scope='legacy' AND (d->>'timestamp')::numeric >=
        extract(epoch FROM (c.payload->>'paymentExpectedAmountAssignedAt')::timestamptz)*1000-300000
        AND (d->>'amountMicros')::numeric IN (
          SELECT 1000000*amount::numeric FROM jsonb_array_elements_text(
            jsonb_build_array(c.payload->'paymentExpectedAmount',c.payload->'commissionAmount')
              || coalesce(c.payload->'paymentReservedExpectedAmounts','[]'::jsonb)) amount)
        AND NOT EXISTS (SELECT FROM alpha_exchange.commissions used
          WHERE used.payment_status='paid' AND lower(used.payload->>'paymentSignature')=lower(d->>'signature')));
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n=0 THEN RETURN; END IF;
  stamp := date_trunc('milliseconds',clock_timestamp());

  -- Snapshot saves run BEFORE INSERT even when ON CONFLICT resolves to an
  -- update. A persisted policy on the same legacy fee is not a new fee birth.
  -- Keep the original checks for new rows, carries, route changes and deletion.
  permanent := replace(prior, entered, entered || $upsert$
  IF entering AND NOT coalesce(carry,false)
    AND marker='{"version":3,"id":"owner_wallet_usdt_v3"}'::jsonb
    AND EXISTS (SELECT FROM alpha_exchange.commission_recipient_policy
                WHERE singleton AND NEW.created_at < retired_at) THEN
    PERFORM 1 FROM alpha_exchange.commissions saved
      WHERE saved.id=NEW.id AND saved.seller_id=NEW.seller_id AND saved.created_at=NEW.created_at
        AND saved.payload->>'createdAt'=NEW.payload->>'createdAt'
        AND saved.payload->>'source'=NEW.payload->>'source'
        AND saved.payload->'checkoutPolicy'=marker
      FOR UPDATE;
    IF FOUND THEN entering := false; END IF;
  END IF;$upsert$);

  -- Only this transaction sees the extra UPDATE case. The exact before/after
  -- pair must be present in its private snapshot. All other triggers stay on.
  during_adoption := replace(permanent, policy_change, policy_change || $once$
      IF (to_jsonb(NEW)-'payload')=(to_jsonb(OLD)-'payload') AND EXISTS (
        SELECT FROM pg_temp.eligible_legacy_commissions m
        WHERE m.id=OLD.id AND m.seller_id=OLD.seller_id
          AND m.original=OLD.payload AND m.routed=NEW.payload)
      THEN RETURN NEW; END IF;$once$);
  IF permanent=prior OR during_adoption=permanent THEN RAISE EXCEPTION 'Cannot install adoption checks'; END IF;
  EXECUTE during_adoption;
  UPDATE alpha_exchange.commissions c SET payload=m.routed
    FROM pg_temp.eligible_legacy_commissions m WHERE m.id=c.id AND m.original=c.payload;
  GET DIAGNOSTICS write_count = ROW_COUNT;
  EXECUTE permanent;
  IF write_count<>n OR position('eligible_legacy_commissions' IN
      pg_get_functiondef('alpha_exchange.guard_evm_fee_cohort()'::regprocedure))<>0
    OR EXISTS (SELECT FROM pg_temp.eligible_legacy_commissions m
      LEFT JOIN alpha_exchange.commissions c ON c.id=m.id
      WHERE c.payload IS DISTINCT FROM m.routed
        OR (c.payload-ARRAY['source','checkoutPolicy']) IS DISTINCT FROM (m.original-'source'))
  THEN RAISE EXCEPTION 'Adoption integrity check failed'; END IF;

  INSERT INTO alpha_exchange.audit_logs(id, action, actor_user_id, target_user_id, created_at, sort_index, payload)
    SELECT 'commission-wallet-adoption-v1:'||id,'commission_recorded','system:marketplace',seller_id,stamp,0,
      jsonb_build_object('id','commission-wallet-adoption-v1:'||id,'action','commission_recorded',
        'actorUserId','system:marketplace','targetUserId',seller_id,
        'createdAt',to_char(stamp AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        'details','Enabled current checkout for an unpaid commission. The amount, dates and status are unchanged.',
        'oldValue',jsonb_build_object('commissionId',id,'source',original->'source'),
        'newValue',jsonb_build_object('kind','commission_wallet_adoption_v1','commissionId',id,
          'source',routed->'source','checkoutPolicy',routed->'checkoutPolicy'))
    FROM pg_temp.eligible_legacy_commissions;
  GET DIAGNOSTICS journal_count = ROW_COUNT;
  IF journal_count<>n THEN RAISE EXCEPTION 'Incomplete adoption journal'; END IF;

  -- Exercise the same insert-on-conflict guard used on subsequent saves,
  -- including after a restart. No conflicting row is actually rewritten.
  INSERT INTO alpha_exchange.commissions
    SELECT c.* FROM alpha_exchange.commissions c JOIN pg_temp.eligible_legacy_commissions m ON m.id=c.id
    ON CONFLICT (id) DO UPDATE SET payload=EXCLUDED.payload
      WHERE alpha_exchange.commissions.payload IS DISTINCT FROM EXCLUDED.payload;
  IF FOUND THEN RAISE EXCEPTION 'Unexpected snapshot change'; END IF;
  UPDATE alpha_exchange.runtime_meta SET version=version+1,updated_at=clock_timestamp() WHERE singleton;
  IF NOT FOUND THEN RAISE EXCEPTION 'Missing exchange runtime version'; END IF;
END
$adopt$;
