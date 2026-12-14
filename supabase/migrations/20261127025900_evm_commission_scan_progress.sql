BEGIN;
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
COMMIT;
