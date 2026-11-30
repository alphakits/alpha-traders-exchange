-- Candidate integration migration. Run only with the checkout/ledger writer changes that consume v3 claims.
BEGIN;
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
    hash := alpha_exchange.commission_batch_receipt_key(NEW.signature_key);
  ELSE
    IF NEW.payload->'onchainRoute'->'version' = '3'::jsonb THEN RETURN NEW; END IF;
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
COMMIT;
