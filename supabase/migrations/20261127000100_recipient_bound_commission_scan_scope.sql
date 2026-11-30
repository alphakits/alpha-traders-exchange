BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '10s';
ALTER TABLE alpha_exchange.commission_deposit_scan_progress
  DROP CONSTRAINT commission_deposit_scan_progress_scope_check,
  ADD CONSTRAINT commission_deposit_scan_progress_route_scope
    CHECK (scope IN ('checkout', 'legacy') OR scope ~ '^checkout:tron-v2:T[1-9A-HJ-NP-Za-km-z]{33}$');
COMMIT;
