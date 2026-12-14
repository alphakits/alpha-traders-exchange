SELECT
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
     (tgrelid=to_regclass('alpha_exchange.commissions') AND tgname IN('protect_commission_checkout_amount','enforce_commission_batch_receipt_reservation')))) AS original_write_guards
