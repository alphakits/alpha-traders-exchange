SELECT
 (SELECT count(*)=1 FROM alpha_exchange.commission_recipient_policy WHERE singleton) AS cutover_policy,
 (SELECT count(*)=2 AND bool_and(recipient='0x0392a8E26894FA0cF6fAC4E74b8009E3860cf4FF' AND ((network='ERC20' AND chain_id=1 AND decimals=6 AND contract='0xdac17f958d2ee523a2206206994597c13d831ec7') OR (network='BEP20' AND chain_id=56 AND decimals=18 AND contract='0x55d398326f99059ff775485246999027b3197955'))) FROM alpha_exchange.commission_evm_rail_policy) AS pinned_networks,
 (SELECT count(*)=6 AND bool_and(c.relrowsecurity) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='alpha_exchange' AND c.relname IN ('commission_recipient_policy','commission_evm_scan_progress','commission_evm_rail_policy','commission_receipt_hash_namespaces','commission_evm_receipt_claims','commission_v3_fee_memberships')) AS protected_relations,
 (SELECT count(*)=13 FROM (VALUES
  ('commissions','protect_onchain_fee_route','protect_onchain_fee_route',false),
  ('audit_logs','check_onchain_checkout_issuance','check_onchain_checkout_issuance',false),
  ('commissions','check_onchain_fee_settlement','check_onchain_fee_settlement',true),
  ('commission_recipient_policy','preserve_commission_recipient_policy','preserve_commission_recipient_policy',false),
  ('audit_logs','a_reject_retired_commission_checkout','reject_retired_commission_checkout',false),
  ('commission_batch_receipt_reservations','retain_legacy_batch_hash_namespace','guard_legacy_commission_hash_namespace',false),
  ('commissions','retain_legacy_fee_hash_namespace','guard_legacy_commission_hash_namespace',false),
  ('commission_evm_receipt_claims','reserve_evm_commission_claim','guard_evm_commission_claim',false),
  ('commissions','protect_evm_fee_cohort','guard_evm_fee_cohort',false),
  ('audit_logs','persist_evm_commission_claim','persist_evm_commission_claim',false),
  ('commissions','check_evm_fee_settlement','check_evm_fee_settlement',true),
  ('commissions','protect_v3_carried_fee_provenance','check_v3_carried_fee_provenance',true),
  ('audit_logs','reserve_commission_checkout','reserve_commission_checkout',false)
 ) target(tab,trig,fn,deferrable_guard) JOIN pg_trigger t ON t.tgrelid=to_regclass('alpha_exchange.'||target.tab) AND t.tgname=target.trig AND t.tgfoid=to_regprocedure('alpha_exchange.'||target.fn||'()') AND t.tgenabled IN('O','A') AND NOT t.tgisinternal AND (NOT deferrable_guard OR (t.tgdeferrable AND t.tginitdeferred)))
 AND (SELECT count(*)=3 FROM (VALUES
   ('20261127162507','owner_wallet_carried_balance_policy','779954a9fbba317e848e36f882c2ec17b72463ff9ed71d9546660a380c0a2529'),
   ('20261127164930','owner_wallet_standalone_carry_provenance','f00a8b7d76234b795e5c626c1cff132f4171fcb5a753550cc79275e41ec74d65'),
   ('20261127175130','owner_wallet_carry_upsert_guard','62914b0f1bb1eb18339304c2ff98153c4b55f29689954ef2c1673966bb115093')
 ) expected(version,name,digest) JOIN supabase_migrations.schema_migrations m ON m.version=expected.version AND m.name=expected.name
   AND cardinality(m.statements)=1 AND encode(sha256(convert_to(m.statements[1],'UTF8')),'hex')=expected.digest) AS guards,
 EXISTS(SELECT FROM pg_constraint WHERE conrelid=to_regclass('alpha_exchange.commission_deposit_scan_progress') AND conname='commission_deposit_scan_progress_route_scope' AND convalidated) AS scan_scope,
 (SELECT count(*)=4 FROM pg_trigger WHERE tgenabled IN('O','A') AND NOT tgisinternal AND ((tgrelid=to_regclass('alpha_exchange.audit_logs') AND tgname IN('reserve_commission_checkout','reserve_approved_commission_batch_receipt')) OR (tgrelid=to_regclass('alpha_exchange.commissions') AND tgname IN('protect_commission_checkout_amount','enforce_commission_batch_receipt_reservation')))) AS original_guards,
 (SELECT retired_at IS NOT NULL FROM alpha_exchange.commission_recipient_policy WHERE singleton) AS history_retired,
 (SELECT count(*)::int FROM alpha_exchange.commission_evm_rail_policy WHERE enabled_at IS NOT NULL) AS evm_enabled
