-- Owner review only. Use a fresh, authorized read-only session with the two
-- UTC settings in docs/production-recovery.md. No application bootstrap.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '15s';
SET LOCAL lock_timeout = '2s';
SET LOCAL idle_in_transaction_session_timeout = '30s';

DO $$
DECLARE
  last_good text := current_setting('alpha_review.last_good_utc');
  recovered text := current_setting('alpha_review.recovered_utc');
  utc_pattern text := '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$';
BEGIN
  IF current_setting('transaction_read_only') <> 'on'
     OR current_setting('transaction_isolation') <> 'repeatable read'
     OR last_good !~ utc_pattern OR recovered !~ utc_pattern
     OR last_good::timestamptz >= recovered::timestamptz OR recovered::timestamptz > now() THEN
    RAISE EXCEPTION 'Invalid recovery review session or observation window';
  END IF;
END $$;

WITH bounds AS (
  SELECT current_setting('alpha_review.last_good_utc')::timestamptz AS last_good,
         current_setting('alpha_review.recovered_utc')::timestamptz AS recovered
), requests AS MATERIALIZED (
  SELECT r.*,
    r.status IN ('accepted','payment_sent','funds_received','usdt_release_pending','usdt_sent') AS active,
    r.status = 'pending' AND nullif(r.payload->>'usdtDemandId','') IS NOT NULL AS reserved_match,
    r.status IN ('completed','locked','review_open') AS finished,
    r.payload->'completionReceipt' AS receipt,
    r.payload#>>'{trustReconciliation,requestedAt}' IS NOT NULL
      AND r.payload#>>'{trustReconciliation,reconciledAt}' IS NULL AS pending_trust
  FROM alpha_exchange.purchase_requests r
), valid_locks AS (
  -- A pending Buy Request match can already hold the representative pointer.
  SELECT l.id, l.seller_id FROM alpha_exchange.listings l
  JOIN requests r ON r.id = l.active_trade_request_id AND (r.active OR r.reserved_match)
    AND r.listing_id = l.id AND r.seller_id = l.seller_id
  WHERE l.status IN ('matched','in_trade')
), activity AS (
  SELECT purchase_request_id, max(at) AS last_activity,
         bool_or(kind = 'evidence') AS has_evidence, bool_or(kind = 'open') AS open_dispute
  FROM (
    SELECT purchase_request_id, created_at AS at, 'audit' AS kind FROM alpha_exchange.audit_logs
    UNION ALL SELECT purchase_request_id, uploaded_at, 'evidence' FROM alpha_exchange.evidence
    UNION ALL SELECT purchase_request_id, updated_at, status FROM alpha_exchange.disputes
    UNION ALL SELECT purchase_request_id, updated_at, 'fee' FROM alpha_exchange.commissions
  ) events WHERE purchase_request_id IS NOT NULL GROUP BY purchase_request_id
), original_fees AS (
  SELECT purchase_request_id, count(*) AS total
  FROM alpha_exchange.commissions
  WHERE purchase_request_id IS NOT NULL AND payload->>'correctionForRequestId' IS NULL
    AND coalesce(payload->>'source', 'trade') = 'trade'
  GROUP BY purchase_request_id
), trade_review AS (
  SELECT r.id, greatest(r.created_at, r.updated_at, r.completed_at, a.last_activity) AS last_activity,
    array_remove(ARRAY[
      CASE WHEN r.status = 'pending' THEN 'pending_request' END,
      CASE WHEN r.active THEN 'active_trade' END,
      CASE WHEN (r.active OR r.reserved_match) AND l.id IS NULL THEN 'unlinked_active_trade' END,
      CASE WHEN a.open_dispute THEN 'open_dispute' END,
      CASE WHEN r.pending_trust THEN 'pending_trust' END,
      CASE WHEN NOT r.finished AND (r.status IN ('payment_sent','funds_received','usdt_release_pending','usdt_sent')
        OR a.has_evidence OR r.payload->>'paymentSentAt' IS NOT NULL OR r.payload->>'fundsReceivedAt' IS NOT NULL
        OR r.payload->>'usdtSentAt' IS NOT NULL OR r.payload->>'sensitivePaymentSharedAt' IS NOT NULL)
        THEN 'unresolved_payment_or_evidence' END,
      CASE WHEN r.finished AND (r.completed_at IS NULL OR nullif(btrim(r.receipt->>'receiptNumber'), '') IS NULL
        OR nullif(r.receipt->>'usdtAmount','') IS NULL OR nullif(r.receipt->>'fiatAmount','') IS NULL
        OR r.receipt->>'usdtAmount' IS DISTINCT FROM r.payload->>'usdtAmount'
        OR r.receipt->>'fiatAmount' IS DISTINCT FROM r.payload->>'fiatAmount')
        OR NOT r.finished AND (r.completed_at IS NOT NULL OR r.receipt->>'receiptNumber' IS NOT NULL)
        THEN 'check_completion_receipt' END,
      CASE WHEN r.finished AND coalesce(f.total, 0) <> 1 AND r.payload->>'historicalCompletion' IS NULL
        OR NOT r.finished AND f.total > 0 THEN 'check_original_fee_link' END,
      CASE WHEN r.status IS DISTINCT FROM r.payload->>'status' THEN 'status_mismatch' END
    ], NULL) AS flags
  FROM requests r
  LEFT JOIN valid_locks l ON l.id = r.listing_id AND l.seller_id = r.seller_id
  LEFT JOIN activity a ON a.purchase_request_id = r.id
  LEFT JOIN original_fees f ON f.purchase_request_id = r.id
), signatures AS (
  SELECT c.id, c.seller_id, c.payment_status, c.payload->>'paymentNetwork' AS network,
    c.payload->'paymentBatchSettlement' AS batch, c.payload->'checkoutPolicy' AS policy,
    CASE WHEN btrim(c.payload->>'paymentSignature') ~* '^(0x)?[0-9a-f]{64}$'
         THEN regexp_replace(lower(btrim(c.payload->>'paymentSignature')), '^0x', '')
         ELSE btrim(c.payload->>'paymentSignature') END AS signature
  FROM alpha_exchange.commissions c
  WHERE nullif(btrim(c.payload->>'paymentSignature'), '') IS NOT NULL
), receipts AS (
  -- Only canonical v3 EVM allocations have chain-specific keys. Legacy
  -- references still reserve the unqualified hash across networks.
  SELECT s.*, CASE WHEN policy @> '{"version":3,"id":"owner_wallet_usdt_v3"}'
    AND signature ~ '^[0-9a-f]{64}$' AND batch->>'signatureKey' =
      'evm:' || CASE network WHEN 'BEP20' THEN '56' WHEN 'ERC20' THEN '1' END || ':' || signature
    THEN batch->>'signatureKey' ELSE signature END AS receipt_key
  FROM signatures s
), repeated AS (
  SELECT DISTINCT a.id FROM receipts a JOIN receipts b ON a.id <> b.id AND a.signature = b.signature
    AND (a.receipt_key = b.receipt_key OR a.receipt_key = a.signature OR b.receipt_key = b.signature)
  WHERE (a.payment_status = 'paid' AND b.payment_status = 'paid' AND a.seller_id = b.seller_id
    AND a.network = b.network AND nullif(a.batch->>'batchId', '') = b.batch->>'batchId'
    AND a.batch->>'signatureKey' = a.receipt_key AND b.batch->>'signatureKey' = b.receipt_key) IS NOT TRUE
), fee_review AS (
  SELECT c.id, greatest(c.created_at, c.updated_at) AS last_activity,
    array_remove(ARRAY[
      CASE WHEN d.id IS NOT NULL THEN 'review_shared_receipt' END,
      CASE WHEN c.payload ? 'paymentStatus' AND c.payment_status IS DISTINCT FROM c.payload->>'paymentStatus'
        THEN 'status_mismatch' END,
      CASE WHEN c.payload->>'paymentVerificationStatus' IN ('pending_verification','failed')
        OR c.payment_status IN ('pending','overdue') AND (c.payload->>'paymentSubmittedAt' IS NOT NULL
          OR c.payload->>'paymentSignature' IS NOT NULL OR c.payload->>'paymentVerificationStatus' = 'verified')
        THEN 'unresolved_submission' END,
      CASE WHEN c.payment_status = 'overdue' OR c.payment_status = 'pending' AND c.due_at <= now()
        THEN 'overdue_fee' END,
      CASE WHEN c.payment_status = 'paid' AND c.payload->>'paymentProvider' = 'crypto_wallet'
        AND (c.payload->>'paymentVerificationStatus' IS DISTINCT FROM 'verified'
          OR nullif(btrim(c.payload->>'paymentSignature'), '') IS NULL) THEN 'check_payment_proof' END,
      CASE WHEN c.purchase_request_id IS NOT NULL AND (r.id IS NULL OR r.seller_id <> c.seller_id
        OR r.listing_id IS DISTINCT FROM c.listing_id OR r.buyer_id IS DISTINCT FROM c.buyer_id)
        THEN 'check_trade_link' END
    ], NULL) AS flags
  FROM alpha_exchange.commissions c LEFT JOIN requests r ON c.purchase_request_id = r.id
  LEFT JOIN repeated d ON c.id = d.id
), journal AS (
  SELECT id AS log_id, created_at, payload->'newValue' AS event,
    nullif(coalesce(payload#>>'{newValue,checkoutId}', payload#>>'{newValue,checkout,id}',
      payload#>>'{newValue,batchId}', payload#>>'{newValue,batch,id}'), '') AS intent_id,
    CASE WHEN payload#>>'{newValue,kind}' LIKE 'commission_checkout_%' THEN 'checkout' ELSE 'batch' END AS entity
  FROM alpha_exchange.audit_logs
  WHERE payload#>>'{newValue,kind}' IN (
    'commission_checkout_issued_v1', 'commission_checkout_attempt_v1', 'commission_checkout_receipt_recovery_v1',
    'commission_checkout_settled_v1', 'commission_batch_receipt_approval_v1',
    'commission_batch_receipt_attempt_v1', 'commission_batch_receipt_settled_v1')
), intents AS (
  SELECT entity, intent_id AS id,
    max(created_at) AS last_activity,
    count(*) FILTER (WHERE event->>'kind' IN ('commission_checkout_issued_v1','commission_batch_receipt_approval_v1')) AS issuances,
    count(*) FILTER (WHERE event->>'kind' IN ('commission_checkout_settled_v1','commission_batch_receipt_settled_v1')) AS settlements
  FROM journal WHERE intent_id IS NOT NULL GROUP BY 1, 2
), review AS (
  SELECT 'request' AS entity, id, last_activity, flags FROM trade_review
  UNION ALL SELECT 'commission', id, last_activity, flags FROM fee_review
  UNION ALL SELECT entity, id, last_activity,
    array_remove(ARRAY[
      CASE WHEN issuances <> 1 THEN 'check_intent_issuance' END,
      CASE WHEN settlements = 0 THEN 'check_unsettled_intent' END,
      CASE WHEN settlements > 1 THEN 'check_repeated_settlement' END
    ], NULL)
    FROM intents
  UNION ALL SELECT 'journal', log_id, created_at, ARRAY['check_missing_intent_id']
    FROM journal WHERE intent_id IS NULL
  UNION ALL SELECT 'orphan_event', a.purchase_request_id, a.last_activity, ARRAY['check_missing_request']
    FROM activity a LEFT JOIN requests r ON r.id = a.purchase_request_id WHERE r.id IS NULL
  UNION ALL SELECT 'listing', l.id, l.updated_at, ARRAY['orphaned_listing_lock']
    FROM alpha_exchange.listings l LEFT JOIN valid_locks v ON v.id = l.id
    WHERE (l.active_trade_request_id IS NOT NULL OR l.status IN ('matched','in_trade')) AND v.id IS NULL
)
SELECT entity, encode(sha256(convert_to(entity || ':' || id, 'UTF8')), 'hex') AS review_ref,
       CASE WHEN last_activity > recovered THEN 'after_recovery'
            WHEN last_activity >= last_good THEN 'observation_window' ELSE 'pre_existing' END AS latest_activity,
       flags
FROM review CROSS JOIN bounds
WHERE last_activity >= last_good OR cardinality(flags) > 0
ORDER BY entity, review_ref;
ROLLBACK;
