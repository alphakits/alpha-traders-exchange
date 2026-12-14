BEGIN;
SET LOCAL lock_timeout = '2s';

-- The original checkout guards still enforce amount tolerance, identity and global receipt reservations.
CREATE FUNCTION alpha_exchange.protect_onchain_fee_route() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, alpha_exchange AS $$
DECLARE route jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.payload ? 'onchainRoute' THEN
      RAISE EXCEPTION 'An issued fee route must be retained' USING ERRCODE = '23514';
    END IF;
    RETURN OLD;
  END IF;
  route := NEW.payload->'onchainRoute';
  IF TG_OP = 'UPDATE' AND route IS DISTINCT FROM OLD.payload->'onchainRoute' THEN
    RAISE EXCEPTION 'Cannot change a fee receiving route after issuance' USING ERRCODE = '23514';
  END IF;
  IF route IS NOT NULL AND (
    jsonb_typeof(route) IS DISTINCT FROM 'object'
    OR coalesce(NEW.payload->>'source','') NOT IN ('trade','admin_manual')
    OR route->'version' IS DISTINCT FROM '2'::jsonb OR route->>'network' IS DISTINCT FROM 'TRC20'
    OR coalesce(route->>'recipient','') !~ '^T[1-9A-HJ-NP-Za-km-z]{33}$') THEN
    RAISE EXCEPTION 'Invalid fee receiving route' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

-- A v1 worker cannot issue a replacement checkout for a fee carrying a new route.
CREATE FUNCTION alpha_exchange.check_onchain_checkout_issuance() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, alpha_exchange AS $$
DECLARE data jsonb := NEW.payload->'newValue'; invoice jsonb := data->'checkout';
BEGIN
  IF data->>'kind' = 'commission_checkout_issued_v1' AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(invoice->'commissions') member
    JOIN alpha_exchange.commissions c ON c.id = member->>'id'
    WHERE c.payload->'onchainRoute' IS DISTINCT FROM invoice->'onchainRoute'
      OR (invoice ? 'onchainRoute' AND invoice->>'network' IS DISTINCT FROM 'TRC20')
  ) THEN
    RAISE EXCEPTION 'Checkout must preserve each original fee recipient' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

-- The reservation may commit after the commission row within the same transaction.
CREATE FUNCTION alpha_exchange.check_onchain_fee_settlement() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, alpha_exchange AS $$
DECLARE fee jsonb; route jsonb;
BEGIN
  SELECT payload INTO fee FROM alpha_exchange.commissions WHERE id=NEW.id;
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

CREATE TRIGGER protect_onchain_fee_route BEFORE INSERT OR UPDATE OR DELETE ON alpha_exchange.commissions
  FOR EACH ROW EXECUTE FUNCTION alpha_exchange.protect_onchain_fee_route();
CREATE TRIGGER check_onchain_checkout_issuance BEFORE INSERT OR UPDATE ON alpha_exchange.audit_logs
  FOR EACH ROW EXECUTE FUNCTION alpha_exchange.check_onchain_checkout_issuance();
CREATE CONSTRAINT TRIGGER check_onchain_fee_settlement AFTER INSERT OR UPDATE ON alpha_exchange.commissions
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.payload ? 'onchainRoute')
  EXECUTE FUNCTION alpha_exchange.check_onchain_fee_settlement();
COMMIT;
