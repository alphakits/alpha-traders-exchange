BEGIN;
SET LOCAL lock_timeout = '2s';
CREATE TABLE alpha_exchange.commission_recipient_policy (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  retired_at timestamptz CHECK(retired_at IS NULL OR retired_at >= timestamptz '2026-01-01 00:00:00+00')
);
ALTER TABLE alpha_exchange.commission_recipient_policy ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON alpha_exchange.commission_recipient_policy FROM PUBLIC;
INSERT INTO alpha_exchange.commission_recipient_policy(singleton,retired_at) VALUES(true,NULL);
CREATE FUNCTION alpha_exchange.preserve_commission_recipient_policy() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, alpha_exchange AS $$
BEGIN
  IF TG_OP = 'DELETE' OR (OLD.retired_at IS NOT NULL AND OLD.retired_at IS DISTINCT FROM NEW.retired_at) THEN
    RAISE EXCEPTION 'Cannot reverse the historical receiving-address cutoff' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER preserve_commission_recipient_policy BEFORE UPDATE OR DELETE ON alpha_exchange.commission_recipient_policy
FOR EACH ROW EXECUTE FUNCTION alpha_exchange.preserve_commission_recipient_policy();
CREATE FUNCTION alpha_exchange.reject_retired_commission_checkout() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, alpha_exchange AS $$
DECLARE data jsonb := NEW.payload->'newValue'; cutoff timestamptz;
BEGIN
  IF data->>'kind' IS DISTINCT FROM 'commission_checkout_issued_v1' THEN RETURN NEW; END IF;
  IF data->'checkout' ? 'onchainRoute' THEN RETURN NEW; END IF;
  SELECT retired_at INTO STRICT cutoff FROM alpha_exchange.commission_recipient_policy WHERE singleton;
  IF cutoff <= clock_timestamp() AND NOT EXISTS (
    SELECT 1 FROM alpha_exchange.commission_checkouts existing
    WHERE existing.checkout_id=data->'checkout'->>'id' AND existing.payload=data->'checkout'
  ) THEN
    RAISE EXCEPTION 'Legacy commission payment instructions have been retired' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
-- Order this ahead of reserve_commission_checkout, which materializes new checkout rows.
CREATE TRIGGER a_reject_retired_commission_checkout BEFORE INSERT OR UPDATE ON alpha_exchange.audit_logs
FOR EACH ROW EXECUTE FUNCTION alpha_exchange.reject_retired_commission_checkout();
COMMIT;
