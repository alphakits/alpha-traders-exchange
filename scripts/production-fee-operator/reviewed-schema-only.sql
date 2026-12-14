BEGIN;

SET LOCAL statement_timeout='120s';

SET LOCAL lock_timeout='2s';

SELECT pg_advisory_xact_lock(61422917);

DO $$ DECLARE summary record; BEGIN SELECT * INTO STRICT summary FROM (SELECT
  current_database()='postgres' AS expected_database,
  to_regclass('supabase_migrations.schema_migrations') IS NOT NULL AS has_migration_history,
  to_regclass('alpha_exchange.commission_checkouts') IS NOT NULL AS has_checkouts,
  to_regclass('alpha_exchange.commission_batch_receipt_reservations') IS NOT NULL AS has_receipt_reservations,
  to_regclass('alpha_exchange.commission_deposit_scan_progress') IS NOT NULL AS has_scan_progress,
  EXISTS(SELECT FROM pg_constraint WHERE conrelid=to_regclass('alpha_exchange.commission_deposit_scan_progress') AND conname='commission_deposit_scan_progress_scope_check' AND convalidated) AS original_scope_guard,
  EXISTS(SELECT FROM pg_constraint WHERE conrelid=to_regclass('alpha_exchange.commission_batch_receipt_reservations') AND conname='commission_batch_receipt_reservations_signature_key_check' AND convalidated) AS original_receipt_guard,
  EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('alpha_exchange.reserve_commission_checkout()') AND md5(replace(prosrc,chr(13)||chr(10),chr(10)))='f58c845f4e5031d346ec5170acc56076') AS exact_original_checkout_guard,
  NOT EXISTS (SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='alpha_exchange' AND c.relname IN('commission_recipient_policy','commission_evm_scan_progress','commission_evm_rail_policy','commission_receipt_hash_namespaces','commission_evm_receipt_claims','commission_v3_fee_memberships')) AS clean_destination,
  (SELECT count(*)=4 FROM pg_trigger WHERE tgenabled IN('O','A') AND NOT tgisinternal AND
    ((tgrelid=to_regclass('alpha_exchange.audit_logs') AND tgname IN('reserve_commission_checkout','reserve_approved_commission_batch_receipt')) OR
     (tgrelid=to_regclass('alpha_exchange.commissions') AND tgname IN('protect_commission_checkout_amount','enforce_commission_batch_receipt_reservation')))) AS original_write_guards) preflight;

IF EXISTS(SELECT FROM jsonb_each(to_jsonb(summary)) val WHERE val.value IS DISTINCT FROM 'true'::jsonb) THEN RAISE EXCEPTION 'Private preflight did not match exact predecessor. No changes applied'; END IF;

IF EXISTS(SELECT FROM supabase_migrations.schema_migrations WHERE version IN ('20261127000100','20261127020000','20261127020100','20261127025900','20261127030000')) THEN RAISE EXCEPTION 'Previous migration history must be inspected'; END IF; END $$;

-- 20261127000100_recipient_bound_commission_scan_scope.sql SHA256 a45b695156224ef3e63d1c1b0740b0ef5ce3d04b712262a246d1ac138d135f5b

SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '10s';
ALTER TABLE alpha_exchange.commission_deposit_scan_progress
  DROP CONSTRAINT commission_deposit_scan_progress_scope_check,
  ADD CONSTRAINT commission_deposit_scan_progress_route_scope
    CHECK (scope IN ('checkout', 'legacy') OR scope ~ '^checkout:tron-v2:T[1-9A-HJ-NP-Za-km-z]{33}$');

INSERT INTO supabase_migrations.schema_migrations(version,name,statements) VALUES('20261127000100','recipient_bound_commission_scan_scope',ARRAY[$alpha_reviewed_migration$SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '10s';
ALTER TABLE alpha_exchange.commission_deposit_scan_progress
  DROP CONSTRAINT commission_deposit_scan_progress_scope_check,
  ADD CONSTRAINT commission_deposit_scan_progress_route_scope
    CHECK (scope IN ('checkout', 'legacy') OR scope ~ '^checkout:tron-v2:T[1-9A-HJ-NP-Za-km-z]{33}$');$alpha_reviewed_migration$]);

-- 20261127020000_onchain_checkout_recipient_guard.sql SHA256 e4bd1c35bbc9c7cb2d4d62707150f18e24fbcbd45da63c53a3cd72b28326c5b4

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

INSERT INTO supabase_migrations.schema_migrations(version,name,statements) VALUES('20261127020000','onchain_checkout_recipient_guard',ARRAY[$alpha_reviewed_migration$SET LOCAL lock_timeout = '2s';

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
  EXECUTE FUNCTION alpha_exchange.check_onchain_fee_settlement();$alpha_reviewed_migration$]);

-- 20261127020100_retire_legacy_commission_instructions.sql SHA256 e0b5f704c643ecf97e56e3cfa74c28a626d37004f418d5f867f854ee569fe957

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

INSERT INTO supabase_migrations.schema_migrations(version,name,statements) VALUES('20261127020100','retire_legacy_commission_instructions',ARRAY[$alpha_reviewed_migration$SET LOCAL lock_timeout = '2s';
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
FOR EACH ROW EXECUTE FUNCTION alpha_exchange.reject_retired_commission_checkout();$alpha_reviewed_migration$]);

-- 20261127025900_evm_commission_scan_progress.sql SHA256 58f65ff091dcc54a5b5a52830a38c8f7d5b6b0eaaa7cdb6e84a6fd26825af468

SET LOCAL lock_timeout='2s';
CREATE TABLE alpha_exchange.commission_evm_scan_progress (
  scope text PRIMARY KEY,
  version bigint NOT NULL DEFAULT 1 CHECK(version > 0),
  payload jsonb NOT NULL CHECK(jsonb_typeof(payload->'cursor') = 'object'
    AND payload->'cursor'->>'scope' = scope AND jsonb_typeof(payload->'observations') = 'array'),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE alpha_exchange.commission_evm_scan_progress ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON alpha_exchange.commission_evm_scan_progress FROM PUBLIC;
DO $$ DECLARE r name; BEGIN
  FOR r IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated') LOOP
    EXECUTE format('REVOKE ALL ON alpha_exchange.commission_evm_scan_progress FROM %I',r);
  END LOOP;
END $$;

INSERT INTO supabase_migrations.schema_migrations(version,name,statements) VALUES('20261127025900','evm_commission_scan_progress',ARRAY[$alpha_reviewed_migration$SET LOCAL lock_timeout='2s';
CREATE TABLE alpha_exchange.commission_evm_scan_progress (
  scope text PRIMARY KEY,
  version bigint NOT NULL DEFAULT 1 CHECK(version > 0),
  payload jsonb NOT NULL CHECK(jsonb_typeof(payload->'cursor') = 'object'
    AND payload->'cursor'->>'scope' = scope AND jsonb_typeof(payload->'observations') = 'array'),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE alpha_exchange.commission_evm_scan_progress ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON alpha_exchange.commission_evm_scan_progress FROM PUBLIC;
DO $$ DECLARE r name; BEGIN
  FOR r IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated') LOOP
    EXECUTE format('REVOKE ALL ON alpha_exchange.commission_evm_scan_progress FROM %I',r);
  END LOOP;
END $$;$alpha_reviewed_migration$]);

-- 20261127030000_owner_wallet_evm_checkout_policy.sql SHA256 5b79c6fdc0bdf71176a427bdc14abf69af28709f0d46f4a2e9c7ee89ac5d4a69

SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '120s';
LOCK TABLE alpha_exchange.commission_batch_receipt_reservations, alpha_exchange.commissions IN SHARE ROW EXCLUSIVE MODE;

-- An unscoped historical hash claims every chain permanently. New EVM hashes may be consumed once on each chain.
CREATE TABLE alpha_exchange.commission_receipt_hash_namespaces (
  tx_hash text PRIMARY KEY CHECK (tx_hash ~ '^[a-f0-9]{64}$'),
  kind text NOT NULL CHECK (kind IN ('legacy','evm3'))
);
CREATE TABLE alpha_exchange.commission_evm_receipt_claims (
  chain_id int NOT NULL CHECK (chain_id IN (1,56)),
  tx_hash text NOT NULL CHECK (tx_hash ~ '^[a-f0-9]{64}$'),
  checkout_id text NOT NULL UNIQUE REFERENCES alpha_exchange.commission_checkouts(checkout_id),
  recipient text NOT NULL CHECK (recipient = '0x0392a8e26894fa0cf6fac4e74b8009e3860cf4ff'),
  block_number bigint NOT NULL CHECK (block_number >= 0),
  block_hash text NOT NULL CHECK (block_hash ~ '^0x[a-f0-9]{64}$'),
  coverage_through bigint NOT NULL CHECK (coverage_through >= block_number),
  coverage_hash text NOT NULL CHECK (coverage_hash ~ '^0x[a-f0-9]{64}$'),
  log_indices int[] NOT NULL CHECK (cardinality(log_indices)>0 AND array_position(log_indices,NULL) IS NULL AND 0 <= ALL(log_indices)),
  received_micros bigint NOT NULL CHECK (received_micros BETWEEN 1 AND 9007199254740991),
  token_contract text NOT NULL CHECK (
    (chain_id = 1 AND token_contract = '0xdac17f958d2ee523a2206206994597c13d831ec7')
    OR (chain_id = 56 AND token_contract = '0x55d398326f99059ff775485246999027b3197955')),
  PRIMARY KEY(chain_id, tx_hash)
);
ALTER TABLE alpha_exchange.commission_receipt_hash_namespaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE alpha_exchange.commission_evm_receipt_claims ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON alpha_exchange.commission_receipt_hash_namespaces, alpha_exchange.commission_evm_receipt_claims FROM PUBLIC;
DO $$ DECLARE r name; BEGIN
  FOR r IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated') LOOP
    EXECUTE format('REVOKE ALL ON alpha_exchange.commission_receipt_hash_namespaces, alpha_exchange.commission_evm_receipt_claims FROM %I',r);
  END LOOP;
END $$;

CREATE FUNCTION alpha_exchange.reserve_commission_hash_namespace(v_hash text,v_kind text)
RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog, alpha_exchange AS $$
BEGIN
  IF v_hash IS NULL OR v_hash !~ '^[a-f0-9]{64}$' THEN RETURN; END IF;
  INSERT INTO alpha_exchange.commission_receipt_hash_namespaces AS existing (tx_hash, kind) VALUES (v_hash,v_kind)
    ON CONFLICT(tx_hash) DO UPDATE SET kind = existing.kind WHERE existing.kind = EXCLUDED.kind;
  IF NOT FOUND THEN RAISE EXCEPTION 'Receipt already reserved by incompatible payment family' USING ERRCODE='23505'; END IF;
END $$;
REVOKE ALL ON FUNCTION alpha_exchange.reserve_commission_hash_namespace(text,text) FROM PUBLIC;

INSERT INTO alpha_exchange.commission_receipt_hash_namespaces(tx_hash,kind)
SELECT DISTINCT hash,'legacy' FROM (
  SELECT alpha_exchange.commission_batch_receipt_key(signature_key) AS hash FROM alpha_exchange.commission_batch_receipt_reservations
  UNION
  SELECT alpha_exchange.commission_batch_receipt_key(payload->>'paymentSignature') FROM alpha_exchange.commissions
) existing WHERE hash ~ '^[a-f0-9]{64}$';

CREATE FUNCTION alpha_exchange.guard_legacy_commission_hash_namespace() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, alpha_exchange AS $$
DECLARE hash text;
BEGIN
  IF TG_TABLE_NAME = 'commission_batch_receipt_reservations' THEN
    IF NEW.signature_key ~ '^evm:(1|56):[a-f0-9]{64}$' THEN
      PERFORM alpha_exchange.reserve_commission_hash_namespace(split_part(NEW.signature_key,':',3),'evm3'); RETURN NEW; END IF;
    hash := alpha_exchange.commission_batch_receipt_key(NEW.signature_key);
  ELSE
    IF NEW.payload->'checkoutPolicy'='{"version":3,"id":"owner_wallet_usdt_v3"}'::jsonb AND NEW.payload->'paymentBatchSettlement'->>'signatureKey' ~ '^evm:(1|56):[a-f0-9]{64}$' THEN
      PERFORM alpha_exchange.reserve_commission_hash_namespace(alpha_exchange.commission_batch_receipt_key(NEW.payload->>'paymentSignature'),'evm3'); RETURN NEW; END IF;
    hash := alpha_exchange.commission_batch_receipt_key(NEW.payload->>'paymentSignature');
  END IF;
  PERFORM alpha_exchange.reserve_commission_hash_namespace(hash,'legacy');
  RETURN NEW;
END $$;
CREATE TRIGGER retain_legacy_batch_hash_namespace BEFORE INSERT OR UPDATE OF signature_key
ON alpha_exchange.commission_batch_receipt_reservations FOR EACH ROW EXECUTE FUNCTION alpha_exchange.guard_legacy_commission_hash_namespace();
CREATE TRIGGER retain_legacy_fee_hash_namespace BEFORE INSERT OR UPDATE OF payload
ON alpha_exchange.commissions FOR EACH ROW EXECUTE FUNCTION alpha_exchange.guard_legacy_commission_hash_namespace();

CREATE FUNCTION alpha_exchange.guard_evm_commission_claim() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, alpha_exchange AS $$
DECLARE route jsonb;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'Finalized commission claims are immutable' USING ERRCODE='23514'; END IF;
  SELECT payload->'onchainRoute' INTO route FROM alpha_exchange.commission_checkouts WHERE checkout_id=NEW.checkout_id;
  IF route->'version' IS DISTINCT FROM '3'::jsonb OR route->'chainId' IS DISTINCT FROM to_jsonb(NEW.chain_id)
    OR route->>'network' IS DISTINCT FROM (CASE NEW.chain_id WHEN 1 THEN 'ERC20' ELSE 'BEP20' END)
    OR route->'decimals' IS DISTINCT FROM to_jsonb(CASE NEW.chain_id WHEN 1 THEN 6 ELSE 18 END)
    OR route->>'tokenContract' IS DISTINCT FROM NEW.token_contract OR lower(route->>'recipient') IS DISTINCT FROM NEW.recipient
    OR jsonb_typeof(route->'fromBlock') IS DISTINCT FROM 'number' OR coalesce(route->>'fromBlock','') !~ '^(0|[1-9][0-9]{0,15})$'
    OR (route->>'fromBlock')::bigint > NEW.block_number
    OR coalesce(route->>'fromBlockHash','') !~ '^0x[a-f0-9]{64}$'
    OR (NEW.block_number = (route->>'fromBlock')::bigint AND route->>'fromBlockHash' IS DISTINCT FROM NEW.block_hash)
    OR (NEW.block_number = NEW.coverage_through AND NEW.coverage_hash <> NEW.block_hash)
    OR cardinality(NEW.log_indices) <> (SELECT count(DISTINCT i) FROM unnest(NEW.log_indices) i)
  THEN RAISE EXCEPTION 'Receipt differs from issued on-chain commission route' USING ERRCODE='23514'; END IF;
  PERFORM alpha_exchange.reserve_commission_hash_namespace(NEW.tx_hash,'evm3');
  RETURN NEW;
END $$;
CREATE TRIGGER reserve_evm_commission_claim BEFORE INSERT OR UPDATE OR DELETE ON alpha_exchange.commission_evm_receipt_claims
FOR EACH ROW EXECUTE FUNCTION alpha_exchange.guard_evm_commission_claim();

-- Supports additional routes only for fees born into the explicitly enabled policy.
CREATE TABLE alpha_exchange.commission_evm_rail_policy (
  network text PRIMARY KEY, chain_id integer UNIQUE NOT NULL, contract text NOT NULL,
  decimals integer NOT NULL, recipient text NOT NULL, enabled_at timestamptz,
  CHECK (recipient = '0x0392a8E26894FA0cF6fAC4E74b8009E3860cf4FF'),
  CHECK ((network='ERC20' AND chain_id=1 AND decimals=6 AND contract='0xdac17f958d2ee523a2206206994597c13d831ec7')
    OR (network='BEP20' AND chain_id=56 AND decimals=18 AND contract='0x55d398326f99059ff775485246999027b3197955'))
);
INSERT INTO alpha_exchange.commission_evm_rail_policy(network,chain_id,contract,decimals,recipient)
VALUES ('ERC20',1,'0xdac17f958d2ee523a2206206994597c13d831ec7',6,'0x0392a8E26894FA0cF6fAC4E74b8009E3860cf4FF'),
       ('BEP20',56,'0x55d398326f99059ff775485246999027b3197955',18,'0x0392a8E26894FA0cF6fAC4E74b8009E3860cf4FF');
CREATE TABLE alpha_exchange.commission_v3_fee_memberships (
  fee_id text PRIMARY KEY REFERENCES alpha_exchange.commissions(id),
  checkout_id text NOT NULL REFERENCES alpha_exchange.commission_checkouts(checkout_id) DEFERRABLE INITIALLY DEFERRED
);
ALTER TABLE alpha_exchange.commission_evm_rail_policy ENABLE ROW LEVEL SECURITY;
ALTER TABLE alpha_exchange.commission_v3_fee_memberships ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON alpha_exchange.commission_evm_rail_policy,alpha_exchange.commission_v3_fee_memberships FROM PUBLIC;

-- Preserve the existing reservation guards and amounts. Carry the transaction identity at its correct chain scope.
ALTER TABLE alpha_exchange.commission_batch_receipt_reservations DROP CONSTRAINT commission_batch_receipt_reservations_signature_key_check;
ALTER TABLE alpha_exchange.commission_batch_receipt_reservations ADD CONSTRAINT commission_batch_receipt_reservations_signature_key_check
  CHECK(signature_key ~ '^([a-f0-9]{64}|binance-deposit:[0-9]{1,64}|evm:(1|56):[a-f0-9]{64})$');
CREATE FUNCTION alpha_exchange.fee_ledger_receipt_key(fee jsonb) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN fee->'checkoutPolicy'='{"version":3,"id":"owner_wallet_usdt_v3"}'::jsonb AND
    fee->'paymentBatchSettlement'->>'signatureKey' ~ '^evm:(1|56):[a-f0-9]{64}$'
    THEN fee->'paymentBatchSettlement'->>'signatureKey' ELSE alpha_exchange.commission_batch_receipt_key(fee->>'paymentSignature') END
$$;
CREATE FUNCTION alpha_exchange.guard_evm_fee_cohort() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog,alpha_exchange AS $$
DECLARE marker jsonb;
BEGIN
  IF TG_OP='DELETE' THEN
    IF OLD.payload ? 'checkoutPolicy' THEN RAISE EXCEPTION 'Cannot erase an issued fee cohort' USING ERRCODE='23514'; END IF;
    RETURN OLD;
  END IF;
  marker := NEW.payload->'checkoutPolicy';
  IF TG_OP='UPDATE' AND marker IS DISTINCT FROM OLD.payload->'checkoutPolicy' THEN
    RAISE EXCEPTION 'Fee policy must be fixed at birth' USING ERRCODE='23514';
  END IF;
  IF marker IS NULL THEN RETURN NEW; END IF;
  IF marker IS DISTINCT FROM '{"version":3,"id":"owner_wallet_usdt_v3"}'::jsonb OR NEW.payload ? 'onchainRoute'
    OR jsonb_typeof(NEW.payload->'createdAt') IS DISTINCT FROM 'string' OR coalesce(NEW.payload->>'source','') NOT IN ('trade','admin_manual') THEN
    RAISE EXCEPTION 'Invalid fee route policy' USING ERRCODE='23514';
  END IF;
  IF TG_OP='INSERT' AND NOT EXISTS (SELECT 1 FROM alpha_exchange.commission_evm_rail_policy r,
      alpha_exchange.commission_recipient_policy cutoff WHERE cutoff.singleton
      AND cutoff.retired_at <= least(clock_timestamp(),(NEW.payload->>'createdAt')::timestamptz)
      AND r.enabled_at <= least(clock_timestamp(),(NEW.payload->>'createdAt')::timestamptz)) THEN
    RAISE EXCEPTION 'Fee route policy is not enabled' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER protect_evm_fee_cohort BEFORE INSERT OR UPDATE OR DELETE ON alpha_exchange.commissions
FOR EACH ROW EXECUTE FUNCTION alpha_exchange.guard_evm_fee_cohort();

CREATE OR REPLACE FUNCTION alpha_exchange.check_onchain_checkout_issuance() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog,alpha_exchange AS $$
DECLARE data jsonb := NEW.payload->'newValue'; invoice jsonb := data->'checkout'; route jsonb := invoice->'onchainRoute';
  policy jsonb := invoice->'checkoutPolicy'; member jsonb; existing boolean;
BEGIN
  IF data->>'kind' IS DISTINCT FROM 'commission_checkout_issued_v1' THEN RETURN NEW; END IF;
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
    IF NOT EXISTS(SELECT 1 FROM alpha_exchange.commission_v3_fee_memberships WHERE fee_id=member->>'id' AND checkout_id=invoice->>'id') THEN
      RAISE EXCEPTION 'This fee already has payment instructions' USING ERRCODE='23505';
    END IF;
  END LOOP;
  RETURN NEW;
END $$;

DO $$ BEGIN IF (SELECT md5(replace(prosrc,chr(13)||chr(10),chr(10))) FROM pg_proc WHERE oid='alpha_exchange.reserve_commission_checkout()'::regprocedure) IS DISTINCT FROM 'f58c845f4e5031d346ec5170acc56076' THEN RAISE EXCEPTION 'Unexpected pre-existing checkout reservation guard'; END IF; END $$;
CREATE OR REPLACE FUNCTION alpha_exchange.is_closed_same_seller_checkout_reference(
  previous_id text, current_checkout jsonb, amount bigint)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path = pg_catalog, alpha_exchange AS $$
DECLARE previous jsonb; issued_at timestamptz;
BEGIN
  SELECT payload INTO previous FROM alpha_exchange.commission_checkouts WHERE checkout_id=previous_id;
  issued_at := (current_checkout->>'createdAt')::timestamptz;
  IF previous IS NULL OR amount IS NULL OR issued_at IS NULL
    OR previous_id IS NOT DISTINCT FROM current_checkout->>'id'
    OR previous->>'sellerId' IS DISTINCT FROM current_checkout->>'sellerId'
    OR (previous->>'expectedMicros')::bigint IS DISTINCT FROM amount
    OR (previous->>'createdAt')::timestamptz>=issued_at
    OR jsonb_array_length(previous->'commissions')=0 THEN RETURN false; END IF;
  RETURN NOT EXISTS(SELECT 1 FROM jsonb_array_elements(previous->'commissions') AS member
    LEFT JOIN alpha_exchange.commissions AS paid ON paid.id=member->>'id'
    WHERE paid.id IS NULL OR paid.seller_id IS DISTINCT FROM previous->>'sellerId'
      OR paid.payload->>'createdAt' IS DISTINCT FROM member->>'createdAt'
      OR (paid.payload->>'commissionAmount')::numeric*1000000 IS DISTINCT FROM (member->>'dueMicros')::numeric
      OR paid.payment_status IS DISTINCT FROM 'paid'
      OR paid.payload->>'paymentVerificationStatus' IS DISTINCT FROM 'verified'
      OR nullif(paid.payload->>'paidAt','') IS NULL
      OR (paid.payload->>'paidAt')::timestamptz>=issued_at
      OR paid.payload->'paymentBatchSettlement'->>'batchId' IS DISTINCT FROM previous_id
      OR NOT EXISTS(SELECT 1 FROM alpha_exchange.commission_batch_receipt_reservations AS proof
        WHERE proof.batch_id=previous_id AND proof.seller_id=previous->>'sellerId'
          AND proof.checkout_settlement IS NOT NULL
          AND proof.signature_key=alpha_exchange.fee_ledger_receipt_key(paid.payload)));
EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow OR invalid_text_representation OR numeric_value_out_of_range THEN
  RETURN false;
END $$;
REVOKE ALL ON FUNCTION alpha_exchange.is_closed_same_seller_checkout_reference(text,jsonb,bigint) FROM PUBLIC;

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
        checkout,(data->'receipt'->>'amountMicros')::bigint)) THEN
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


CREATE FUNCTION alpha_exchange.persist_evm_commission_claim() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,alpha_exchange AS $$
DECLARE value jsonb := NEW.payload->'newValue'; invoice jsonb := value->'checkout'; route jsonb := invoice->'onchainRoute';
  receipt jsonb := value->'receipt'; coverage jsonb := receipt->'coverage'; key text; log_ids int[]; scope text; claim alpha_exchange.commission_evm_receipt_claims%ROWTYPE;
BEGIN
  IF value->>'kind' IS DISTINCT FROM 'commission_checkout_settled_v1' OR route->'version' IS DISTINCT FROM '3'::jsonb THEN RETURN NEW; END IF;
  key := 'evm:'||(route->>'chainId')||':'||substr(receipt->>'signature',3);
  scope := concat_ws(':',route->>'version',route->>'chainId',route->>'recipient',route->>'tokenContract',route->>'fromBlock',route->>'fromBlockHash');
  IF invoice->'checkoutPolicy' IS DISTINCT FROM '{"version":3,"id":"owner_wallet_usdt_v3"}'::jsonb
    OR coalesce(receipt->>'signature','') !~ '^0x[a-f0-9]{64}$' OR receipt->>'receiptKey' IS DISTINCT FROM key
    OR receipt->>'network' IS DISTINCT FROM route->>'network' OR receipt->'chainId' IS DISTINCT FROM route->'chainId'
    OR receipt->>'recipient' IS DISTINCT FROM route->>'recipient' OR receipt->>'tokenContract' IS DISTINCT FROM route->>'tokenContract'
    OR jsonb_typeof(receipt->'timestamp') IS DISTINCT FROM 'number'
    OR (receipt->>'timestamp')::numeric < extract(epoch FROM (invoice->>'createdAt')::timestamptz)*1000
    OR (receipt->>'timestamp')::numeric > extract(epoch FROM clock_timestamp())*1000+300000
    OR coverage->>'scope' IS DISTINCT FROM scope OR jsonb_typeof(receipt->'logIndices') IS DISTINCT FROM 'array'
    OR jsonb_typeof(receipt->'eventKeys') IS DISTINCT FROM 'array' OR jsonb_array_length(receipt->'logIndices') NOT BETWEEN 1 AND 4096
    OR EXISTS(SELECT 1 FROM jsonb_array_elements(receipt->'logIndices') e
      WHERE jsonb_typeof(e)<>'number' OR e::text !~ '^(0|[1-9][0-9]{0,8})$')
    OR receipt->'eventKeys' IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(key||':'||entry) ORDER BY ord)
      FROM jsonb_array_elements_text(receipt->'logIndices') WITH ORDINALITY AS e(entry,ord))
    OR coalesce(receipt->>'blockNumber','') !~ '^(0|[1-9][0-9]{0,15})$' OR coalesce(coverage->>'throughBlock','') !~ '^(0|[1-9][0-9]{0,15})$'
    THEN RAISE EXCEPTION 'Malformed chain-scoped USDT proof' USING ERRCODE='23514'; END IF;
  SELECT array_agg(entry::int ORDER BY ord) INTO log_ids FROM jsonb_array_elements_text(receipt->'logIndices') WITH ORDINALITY e(entry,ord);
  SELECT * INTO claim FROM alpha_exchange.commission_evm_receipt_claims WHERE checkout_id=invoice->>'id';
  IF FOUND THEN
    IF claim.chain_id<>(route->>'chainId')::int OR claim.tx_hash<>substr(receipt->>'signature',3)
      OR claim.log_indices<>log_ids OR claim.block_hash<>receipt->>'blockHash' OR claim.received_micros<>(receipt->>'amountMicros')::bigint
      OR claim.coverage_through<>(coverage->>'throughBlock')::bigint OR claim.coverage_hash<>coverage->>'throughHash' THEN
      RAISE EXCEPTION 'A finalized EVM proof is immutable' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  INSERT INTO alpha_exchange.commission_evm_receipt_claims(chain_id,tx_hash,checkout_id,recipient,block_number,block_hash,coverage_through,coverage_hash,log_indices,received_micros,token_contract)
  VALUES ((route->>'chainId')::int,substr(receipt->>'signature',3),invoice->>'id',lower(route->>'recipient'),(receipt->>'blockNumber')::bigint,receipt->>'blockHash',
    (coverage->>'throughBlock')::bigint,coverage->>'throughHash',log_ids,(receipt->>'amountMicros')::bigint,route->>'tokenContract');
  RETURN NEW;
END $$;
CREATE TRIGGER persist_evm_commission_claim AFTER INSERT OR UPDATE ON alpha_exchange.audit_logs
FOR EACH ROW EXECUTE FUNCTION alpha_exchange.persist_evm_commission_claim();

CREATE FUNCTION alpha_exchange.check_evm_fee_settlement() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,alpha_exchange AS $$
DECLARE fee jsonb; route jsonb; key text; id text;
BEGIN
  SELECT payload INTO fee FROM alpha_exchange.commissions WHERE alpha_exchange.commissions.id=NEW.id;
  IF fee->>'paymentStatus' IS DISTINCT FROM 'paid' AND fee->>'paymentVerificationStatus' IS DISTINCT FROM 'verified' THEN RETURN NULL; END IF;
  id := fee->'paymentBatchSettlement'->>'batchId';
  IF fee->>'paymentStatus' IS DISTINCT FROM 'paid' OR fee->>'paymentVerificationStatus' IS DISTINCT FROM 'verified' OR NOT EXISTS (
    SELECT 1 FROM alpha_exchange.commission_v3_fee_memberships m WHERE m.fee_id=NEW.id AND m.checkout_id=id
  ) THEN RAISE EXCEPTION 'Missing original fee checkout' USING ERRCODE='23514'; END IF;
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
CREATE CONSTRAINT TRIGGER check_evm_fee_settlement AFTER INSERT OR UPDATE ON alpha_exchange.commissions DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW WHEN (NEW.payload ? 'checkoutPolicy') EXECUTE FUNCTION alpha_exchange.check_evm_fee_settlement();

INSERT INTO supabase_migrations.schema_migrations(version,name,statements) VALUES('20261127030000','owner_wallet_evm_checkout_policy',ARRAY[$alpha_reviewed_migration$SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '120s';
LOCK TABLE alpha_exchange.commission_batch_receipt_reservations, alpha_exchange.commissions IN SHARE ROW EXCLUSIVE MODE;

-- An unscoped historical hash claims every chain permanently. New EVM hashes may be consumed once on each chain.
CREATE TABLE alpha_exchange.commission_receipt_hash_namespaces (
  tx_hash text PRIMARY KEY CHECK (tx_hash ~ '^[a-f0-9]{64}$'),
  kind text NOT NULL CHECK (kind IN ('legacy','evm3'))
);
CREATE TABLE alpha_exchange.commission_evm_receipt_claims (
  chain_id int NOT NULL CHECK (chain_id IN (1,56)),
  tx_hash text NOT NULL CHECK (tx_hash ~ '^[a-f0-9]{64}$'),
  checkout_id text NOT NULL UNIQUE REFERENCES alpha_exchange.commission_checkouts(checkout_id),
  recipient text NOT NULL CHECK (recipient = '0x0392a8e26894fa0cf6fac4e74b8009e3860cf4ff'),
  block_number bigint NOT NULL CHECK (block_number >= 0),
  block_hash text NOT NULL CHECK (block_hash ~ '^0x[a-f0-9]{64}$'),
  coverage_through bigint NOT NULL CHECK (coverage_through >= block_number),
  coverage_hash text NOT NULL CHECK (coverage_hash ~ '^0x[a-f0-9]{64}$'),
  log_indices int[] NOT NULL CHECK (cardinality(log_indices)>0 AND array_position(log_indices,NULL) IS NULL AND 0 <= ALL(log_indices)),
  received_micros bigint NOT NULL CHECK (received_micros BETWEEN 1 AND 9007199254740991),
  token_contract text NOT NULL CHECK (
    (chain_id = 1 AND token_contract = '0xdac17f958d2ee523a2206206994597c13d831ec7')
    OR (chain_id = 56 AND token_contract = '0x55d398326f99059ff775485246999027b3197955')),
  PRIMARY KEY(chain_id, tx_hash)
);
ALTER TABLE alpha_exchange.commission_receipt_hash_namespaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE alpha_exchange.commission_evm_receipt_claims ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON alpha_exchange.commission_receipt_hash_namespaces, alpha_exchange.commission_evm_receipt_claims FROM PUBLIC;
DO $$ DECLARE r name; BEGIN
  FOR r IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated') LOOP
    EXECUTE format('REVOKE ALL ON alpha_exchange.commission_receipt_hash_namespaces, alpha_exchange.commission_evm_receipt_claims FROM %I',r);
  END LOOP;
END $$;

CREATE FUNCTION alpha_exchange.reserve_commission_hash_namespace(v_hash text,v_kind text)
RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog, alpha_exchange AS $$
BEGIN
  IF v_hash IS NULL OR v_hash !~ '^[a-f0-9]{64}$' THEN RETURN; END IF;
  INSERT INTO alpha_exchange.commission_receipt_hash_namespaces AS existing (tx_hash, kind) VALUES (v_hash,v_kind)
    ON CONFLICT(tx_hash) DO UPDATE SET kind = existing.kind WHERE existing.kind = EXCLUDED.kind;
  IF NOT FOUND THEN RAISE EXCEPTION 'Receipt already reserved by incompatible payment family' USING ERRCODE='23505'; END IF;
END $$;
REVOKE ALL ON FUNCTION alpha_exchange.reserve_commission_hash_namespace(text,text) FROM PUBLIC;

INSERT INTO alpha_exchange.commission_receipt_hash_namespaces(tx_hash,kind)
SELECT DISTINCT hash,'legacy' FROM (
  SELECT alpha_exchange.commission_batch_receipt_key(signature_key) AS hash FROM alpha_exchange.commission_batch_receipt_reservations
  UNION
  SELECT alpha_exchange.commission_batch_receipt_key(payload->>'paymentSignature') FROM alpha_exchange.commissions
) existing WHERE hash ~ '^[a-f0-9]{64}$';

CREATE FUNCTION alpha_exchange.guard_legacy_commission_hash_namespace() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, alpha_exchange AS $$
DECLARE hash text;
BEGIN
  IF TG_TABLE_NAME = 'commission_batch_receipt_reservations' THEN
    IF NEW.signature_key ~ '^evm:(1|56):[a-f0-9]{64}$' THEN
      PERFORM alpha_exchange.reserve_commission_hash_namespace(split_part(NEW.signature_key,':',3),'evm3'); RETURN NEW; END IF;
    hash := alpha_exchange.commission_batch_receipt_key(NEW.signature_key);
  ELSE
    IF NEW.payload->'checkoutPolicy'='{"version":3,"id":"owner_wallet_usdt_v3"}'::jsonb AND NEW.payload->'paymentBatchSettlement'->>'signatureKey' ~ '^evm:(1|56):[a-f0-9]{64}$' THEN
      PERFORM alpha_exchange.reserve_commission_hash_namespace(alpha_exchange.commission_batch_receipt_key(NEW.payload->>'paymentSignature'),'evm3'); RETURN NEW; END IF;
    hash := alpha_exchange.commission_batch_receipt_key(NEW.payload->>'paymentSignature');
  END IF;
  PERFORM alpha_exchange.reserve_commission_hash_namespace(hash,'legacy');
  RETURN NEW;
END $$;
CREATE TRIGGER retain_legacy_batch_hash_namespace BEFORE INSERT OR UPDATE OF signature_key
ON alpha_exchange.commission_batch_receipt_reservations FOR EACH ROW EXECUTE FUNCTION alpha_exchange.guard_legacy_commission_hash_namespace();
CREATE TRIGGER retain_legacy_fee_hash_namespace BEFORE INSERT OR UPDATE OF payload
ON alpha_exchange.commissions FOR EACH ROW EXECUTE FUNCTION alpha_exchange.guard_legacy_commission_hash_namespace();

CREATE FUNCTION alpha_exchange.guard_evm_commission_claim() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, alpha_exchange AS $$
DECLARE route jsonb;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'Finalized commission claims are immutable' USING ERRCODE='23514'; END IF;
  SELECT payload->'onchainRoute' INTO route FROM alpha_exchange.commission_checkouts WHERE checkout_id=NEW.checkout_id;
  IF route->'version' IS DISTINCT FROM '3'::jsonb OR route->'chainId' IS DISTINCT FROM to_jsonb(NEW.chain_id)
    OR route->>'network' IS DISTINCT FROM (CASE NEW.chain_id WHEN 1 THEN 'ERC20' ELSE 'BEP20' END)
    OR route->'decimals' IS DISTINCT FROM to_jsonb(CASE NEW.chain_id WHEN 1 THEN 6 ELSE 18 END)
    OR route->>'tokenContract' IS DISTINCT FROM NEW.token_contract OR lower(route->>'recipient') IS DISTINCT FROM NEW.recipient
    OR jsonb_typeof(route->'fromBlock') IS DISTINCT FROM 'number' OR coalesce(route->>'fromBlock','') !~ '^(0|[1-9][0-9]{0,15})$'
    OR (route->>'fromBlock')::bigint > NEW.block_number
    OR coalesce(route->>'fromBlockHash','') !~ '^0x[a-f0-9]{64}$'
    OR (NEW.block_number = (route->>'fromBlock')::bigint AND route->>'fromBlockHash' IS DISTINCT FROM NEW.block_hash)
    OR (NEW.block_number = NEW.coverage_through AND NEW.coverage_hash <> NEW.block_hash)
    OR cardinality(NEW.log_indices) <> (SELECT count(DISTINCT i) FROM unnest(NEW.log_indices) i)
  THEN RAISE EXCEPTION 'Receipt differs from issued on-chain commission route' USING ERRCODE='23514'; END IF;
  PERFORM alpha_exchange.reserve_commission_hash_namespace(NEW.tx_hash,'evm3');
  RETURN NEW;
END $$;
CREATE TRIGGER reserve_evm_commission_claim BEFORE INSERT OR UPDATE OR DELETE ON alpha_exchange.commission_evm_receipt_claims
FOR EACH ROW EXECUTE FUNCTION alpha_exchange.guard_evm_commission_claim();

-- Supports additional routes only for fees born into the explicitly enabled policy.
CREATE TABLE alpha_exchange.commission_evm_rail_policy (
  network text PRIMARY KEY, chain_id integer UNIQUE NOT NULL, contract text NOT NULL,
  decimals integer NOT NULL, recipient text NOT NULL, enabled_at timestamptz,
  CHECK (recipient = '0x0392a8E26894FA0cF6fAC4E74b8009E3860cf4FF'),
  CHECK ((network='ERC20' AND chain_id=1 AND decimals=6 AND contract='0xdac17f958d2ee523a2206206994597c13d831ec7')
    OR (network='BEP20' AND chain_id=56 AND decimals=18 AND contract='0x55d398326f99059ff775485246999027b3197955'))
);
INSERT INTO alpha_exchange.commission_evm_rail_policy(network,chain_id,contract,decimals,recipient)
VALUES ('ERC20',1,'0xdac17f958d2ee523a2206206994597c13d831ec7',6,'0x0392a8E26894FA0cF6fAC4E74b8009E3860cf4FF'),
       ('BEP20',56,'0x55d398326f99059ff775485246999027b3197955',18,'0x0392a8E26894FA0cF6fAC4E74b8009E3860cf4FF');
CREATE TABLE alpha_exchange.commission_v3_fee_memberships (
  fee_id text PRIMARY KEY REFERENCES alpha_exchange.commissions(id),
  checkout_id text NOT NULL REFERENCES alpha_exchange.commission_checkouts(checkout_id) DEFERRABLE INITIALLY DEFERRED
);
ALTER TABLE alpha_exchange.commission_evm_rail_policy ENABLE ROW LEVEL SECURITY;
ALTER TABLE alpha_exchange.commission_v3_fee_memberships ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON alpha_exchange.commission_evm_rail_policy,alpha_exchange.commission_v3_fee_memberships FROM PUBLIC;

-- Preserve the existing reservation guards and amounts. Carry the transaction identity at its correct chain scope.
ALTER TABLE alpha_exchange.commission_batch_receipt_reservations DROP CONSTRAINT commission_batch_receipt_reservations_signature_key_check;
ALTER TABLE alpha_exchange.commission_batch_receipt_reservations ADD CONSTRAINT commission_batch_receipt_reservations_signature_key_check
  CHECK(signature_key ~ '^([a-f0-9]{64}|binance-deposit:[0-9]{1,64}|evm:(1|56):[a-f0-9]{64})$');
CREATE FUNCTION alpha_exchange.fee_ledger_receipt_key(fee jsonb) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN fee->'checkoutPolicy'='{"version":3,"id":"owner_wallet_usdt_v3"}'::jsonb AND
    fee->'paymentBatchSettlement'->>'signatureKey' ~ '^evm:(1|56):[a-f0-9]{64}$'
    THEN fee->'paymentBatchSettlement'->>'signatureKey' ELSE alpha_exchange.commission_batch_receipt_key(fee->>'paymentSignature') END
$$;
CREATE FUNCTION alpha_exchange.guard_evm_fee_cohort() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog,alpha_exchange AS $$
DECLARE marker jsonb;
BEGIN
  IF TG_OP='DELETE' THEN
    IF OLD.payload ? 'checkoutPolicy' THEN RAISE EXCEPTION 'Cannot erase an issued fee cohort' USING ERRCODE='23514'; END IF;
    RETURN OLD;
  END IF;
  marker := NEW.payload->'checkoutPolicy';
  IF TG_OP='UPDATE' AND marker IS DISTINCT FROM OLD.payload->'checkoutPolicy' THEN
    RAISE EXCEPTION 'Fee policy must be fixed at birth' USING ERRCODE='23514';
  END IF;
  IF marker IS NULL THEN RETURN NEW; END IF;
  IF marker IS DISTINCT FROM '{"version":3,"id":"owner_wallet_usdt_v3"}'::jsonb OR NEW.payload ? 'onchainRoute'
    OR jsonb_typeof(NEW.payload->'createdAt') IS DISTINCT FROM 'string' OR coalesce(NEW.payload->>'source','') NOT IN ('trade','admin_manual') THEN
    RAISE EXCEPTION 'Invalid fee route policy' USING ERRCODE='23514';
  END IF;
  IF TG_OP='INSERT' AND NOT EXISTS (SELECT 1 FROM alpha_exchange.commission_evm_rail_policy r,
      alpha_exchange.commission_recipient_policy cutoff WHERE cutoff.singleton
      AND cutoff.retired_at <= least(clock_timestamp(),(NEW.payload->>'createdAt')::timestamptz)
      AND r.enabled_at <= least(clock_timestamp(),(NEW.payload->>'createdAt')::timestamptz)) THEN
    RAISE EXCEPTION 'Fee route policy is not enabled' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER protect_evm_fee_cohort BEFORE INSERT OR UPDATE OR DELETE ON alpha_exchange.commissions
FOR EACH ROW EXECUTE FUNCTION alpha_exchange.guard_evm_fee_cohort();

CREATE OR REPLACE FUNCTION alpha_exchange.check_onchain_checkout_issuance() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog,alpha_exchange AS $$
DECLARE data jsonb := NEW.payload->'newValue'; invoice jsonb := data->'checkout'; route jsonb := invoice->'onchainRoute';
  policy jsonb := invoice->'checkoutPolicy'; member jsonb; existing boolean;
BEGIN
  IF data->>'kind' IS DISTINCT FROM 'commission_checkout_issued_v1' THEN RETURN NEW; END IF;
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
    IF NOT EXISTS(SELECT 1 FROM alpha_exchange.commission_v3_fee_memberships WHERE fee_id=member->>'id' AND checkout_id=invoice->>'id') THEN
      RAISE EXCEPTION 'This fee already has payment instructions' USING ERRCODE='23505';
    END IF;
  END LOOP;
  RETURN NEW;
END $$;

DO $$ BEGIN IF (SELECT md5(replace(prosrc,chr(13)||chr(10),chr(10))) FROM pg_proc WHERE oid='alpha_exchange.reserve_commission_checkout()'::regprocedure) IS DISTINCT FROM 'f58c845f4e5031d346ec5170acc56076' THEN RAISE EXCEPTION 'Unexpected pre-existing checkout reservation guard'; END IF; END $$;
CREATE OR REPLACE FUNCTION alpha_exchange.is_closed_same_seller_checkout_reference(
  previous_id text, current_checkout jsonb, amount bigint)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path = pg_catalog, alpha_exchange AS $$
DECLARE previous jsonb; issued_at timestamptz;
BEGIN
  SELECT payload INTO previous FROM alpha_exchange.commission_checkouts WHERE checkout_id=previous_id;
  issued_at := (current_checkout->>'createdAt')::timestamptz;
  IF previous IS NULL OR amount IS NULL OR issued_at IS NULL
    OR previous_id IS NOT DISTINCT FROM current_checkout->>'id'
    OR previous->>'sellerId' IS DISTINCT FROM current_checkout->>'sellerId'
    OR (previous->>'expectedMicros')::bigint IS DISTINCT FROM amount
    OR (previous->>'createdAt')::timestamptz>=issued_at
    OR jsonb_array_length(previous->'commissions')=0 THEN RETURN false; END IF;
  RETURN NOT EXISTS(SELECT 1 FROM jsonb_array_elements(previous->'commissions') AS member
    LEFT JOIN alpha_exchange.commissions AS paid ON paid.id=member->>'id'
    WHERE paid.id IS NULL OR paid.seller_id IS DISTINCT FROM previous->>'sellerId'
      OR paid.payload->>'createdAt' IS DISTINCT FROM member->>'createdAt'
      OR (paid.payload->>'commissionAmount')::numeric*1000000 IS DISTINCT FROM (member->>'dueMicros')::numeric
      OR paid.payment_status IS DISTINCT FROM 'paid'
      OR paid.payload->>'paymentVerificationStatus' IS DISTINCT FROM 'verified'
      OR nullif(paid.payload->>'paidAt','') IS NULL
      OR (paid.payload->>'paidAt')::timestamptz>=issued_at
      OR paid.payload->'paymentBatchSettlement'->>'batchId' IS DISTINCT FROM previous_id
      OR NOT EXISTS(SELECT 1 FROM alpha_exchange.commission_batch_receipt_reservations AS proof
        WHERE proof.batch_id=previous_id AND proof.seller_id=previous->>'sellerId'
          AND proof.checkout_settlement IS NOT NULL
          AND proof.signature_key=alpha_exchange.fee_ledger_receipt_key(paid.payload)));
EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow OR invalid_text_representation OR numeric_value_out_of_range THEN
  RETURN false;
END $$;
REVOKE ALL ON FUNCTION alpha_exchange.is_closed_same_seller_checkout_reference(text,jsonb,bigint) FROM PUBLIC;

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
        checkout,(data->'receipt'->>'amountMicros')::bigint)) THEN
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


CREATE FUNCTION alpha_exchange.persist_evm_commission_claim() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,alpha_exchange AS $$
DECLARE value jsonb := NEW.payload->'newValue'; invoice jsonb := value->'checkout'; route jsonb := invoice->'onchainRoute';
  receipt jsonb := value->'receipt'; coverage jsonb := receipt->'coverage'; key text; log_ids int[]; scope text; claim alpha_exchange.commission_evm_receipt_claims%ROWTYPE;
BEGIN
  IF value->>'kind' IS DISTINCT FROM 'commission_checkout_settled_v1' OR route->'version' IS DISTINCT FROM '3'::jsonb THEN RETURN NEW; END IF;
  key := 'evm:'||(route->>'chainId')||':'||substr(receipt->>'signature',3);
  scope := concat_ws(':',route->>'version',route->>'chainId',route->>'recipient',route->>'tokenContract',route->>'fromBlock',route->>'fromBlockHash');
  IF invoice->'checkoutPolicy' IS DISTINCT FROM '{"version":3,"id":"owner_wallet_usdt_v3"}'::jsonb
    OR coalesce(receipt->>'signature','') !~ '^0x[a-f0-9]{64}$' OR receipt->>'receiptKey' IS DISTINCT FROM key
    OR receipt->>'network' IS DISTINCT FROM route->>'network' OR receipt->'chainId' IS DISTINCT FROM route->'chainId'
    OR receipt->>'recipient' IS DISTINCT FROM route->>'recipient' OR receipt->>'tokenContract' IS DISTINCT FROM route->>'tokenContract'
    OR jsonb_typeof(receipt->'timestamp') IS DISTINCT FROM 'number'
    OR (receipt->>'timestamp')::numeric < extract(epoch FROM (invoice->>'createdAt')::timestamptz)*1000
    OR (receipt->>'timestamp')::numeric > extract(epoch FROM clock_timestamp())*1000+300000
    OR coverage->>'scope' IS DISTINCT FROM scope OR jsonb_typeof(receipt->'logIndices') IS DISTINCT FROM 'array'
    OR jsonb_typeof(receipt->'eventKeys') IS DISTINCT FROM 'array' OR jsonb_array_length(receipt->'logIndices') NOT BETWEEN 1 AND 4096
    OR EXISTS(SELECT 1 FROM jsonb_array_elements(receipt->'logIndices') e
      WHERE jsonb_typeof(e)<>'number' OR e::text !~ '^(0|[1-9][0-9]{0,8})$')
    OR receipt->'eventKeys' IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(key||':'||entry) ORDER BY ord)
      FROM jsonb_array_elements_text(receipt->'logIndices') WITH ORDINALITY AS e(entry,ord))
    OR coalesce(receipt->>'blockNumber','') !~ '^(0|[1-9][0-9]{0,15})$' OR coalesce(coverage->>'throughBlock','') !~ '^(0|[1-9][0-9]{0,15})$'
    THEN RAISE EXCEPTION 'Malformed chain-scoped USDT proof' USING ERRCODE='23514'; END IF;
  SELECT array_agg(entry::int ORDER BY ord) INTO log_ids FROM jsonb_array_elements_text(receipt->'logIndices') WITH ORDINALITY e(entry,ord);
  SELECT * INTO claim FROM alpha_exchange.commission_evm_receipt_claims WHERE checkout_id=invoice->>'id';
  IF FOUND THEN
    IF claim.chain_id<>(route->>'chainId')::int OR claim.tx_hash<>substr(receipt->>'signature',3)
      OR claim.log_indices<>log_ids OR claim.block_hash<>receipt->>'blockHash' OR claim.received_micros<>(receipt->>'amountMicros')::bigint
      OR claim.coverage_through<>(coverage->>'throughBlock')::bigint OR claim.coverage_hash<>coverage->>'throughHash' THEN
      RAISE EXCEPTION 'A finalized EVM proof is immutable' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  INSERT INTO alpha_exchange.commission_evm_receipt_claims(chain_id,tx_hash,checkout_id,recipient,block_number,block_hash,coverage_through,coverage_hash,log_indices,received_micros,token_contract)
  VALUES ((route->>'chainId')::int,substr(receipt->>'signature',3),invoice->>'id',lower(route->>'recipient'),(receipt->>'blockNumber')::bigint,receipt->>'blockHash',
    (coverage->>'throughBlock')::bigint,coverage->>'throughHash',log_ids,(receipt->>'amountMicros')::bigint,route->>'tokenContract');
  RETURN NEW;
END $$;
CREATE TRIGGER persist_evm_commission_claim AFTER INSERT OR UPDATE ON alpha_exchange.audit_logs
FOR EACH ROW EXECUTE FUNCTION alpha_exchange.persist_evm_commission_claim();

CREATE FUNCTION alpha_exchange.check_evm_fee_settlement() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,alpha_exchange AS $$
DECLARE fee jsonb; route jsonb; key text; id text;
BEGIN
  SELECT payload INTO fee FROM alpha_exchange.commissions WHERE alpha_exchange.commissions.id=NEW.id;
  IF fee->>'paymentStatus' IS DISTINCT FROM 'paid' AND fee->>'paymentVerificationStatus' IS DISTINCT FROM 'verified' THEN RETURN NULL; END IF;
  id := fee->'paymentBatchSettlement'->>'batchId';
  IF fee->>'paymentStatus' IS DISTINCT FROM 'paid' OR fee->>'paymentVerificationStatus' IS DISTINCT FROM 'verified' OR NOT EXISTS (
    SELECT 1 FROM alpha_exchange.commission_v3_fee_memberships m WHERE m.fee_id=NEW.id AND m.checkout_id=id
  ) THEN RAISE EXCEPTION 'Missing original fee checkout' USING ERRCODE='23514'; END IF;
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
CREATE CONSTRAINT TRIGGER check_evm_fee_settlement AFTER INSERT OR UPDATE ON alpha_exchange.commissions DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW WHEN (NEW.payload ? 'checkoutPolicy') EXECUTE FUNCTION alpha_exchange.check_evm_fee_settlement();$alpha_reviewed_migration$]);

DO $$ BEGIN IF (SELECT count(*)=1 AND bool_and(retired_at IS NULL) FROM alpha_exchange.commission_recipient_policy) IS DISTINCT FROM TRUE OR (SELECT count(*)=2 AND bool_and(enabled_at IS NULL) FROM alpha_exchange.commission_evm_rail_policy) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'New schema was not installed inactive'; END IF; END $$;

COMMIT;
