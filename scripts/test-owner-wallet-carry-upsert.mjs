import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const migrations = path.join(root, 'supabase/migrations');
const official = fs.readdirSync(migrations).filter(name => name.endsWith('_owner_wallet_carry_upsert_guard.sql')).sort().at(-1);
const candidate = process.argv[2] ?? (official ? path.join(migrations, official) : path.join(root, '../carry-upsert-guard.sql'));
const migration = fs.readFileSync(candidate, 'utf8');
// Execute the production query itself, including its no-change WHERE predicate.
const repository = fs.readFileSync(path.join(root, 'src/lib/alpha-exchange-repository.ts'), 'utf8');
const sqlStart = repository.indexOf('`INSERT INTO alpha_exchange.commissions (');
assert.ok(sqlStart >= 0, 'Repository commission UPSERT must be present');
const upsertSql = repository.slice(sqlStart + 1, repository.indexOf('`', sqlStart + 1));
assert.match(upsertSql, /FROM unnest\(/);
assert.match(upsertSql, /ON CONFLICT \(id\) DO UPDATE SET/);
assert.match(upsertSql, /WHERE alpha_exchange\.commissions/);
const db = new PGlite();
const results = [];
const marker = { version: 3, id: 'owner_wallet_usdt_v3' };
const recipient = '0x0392a8E26894FA0cF6fAC4E74b8009E3860cf4FF';
const token = '0x55d398326f99059ff775485246999027b3197955';
const cutoff = new Date(Date.now() - 3600000).toISOString();
const issuedAt = new Date(Date.now() - 600000).toISOString();
const settledAt = new Date(Date.parse(issuedAt) + 30000).toISOString();
const seller = 'upsert-seller';
const peerId = 'upsert-admin-fee';
const carryId = 'carry-33333333333333333333333333333333';
const checkoutId = 'upsert-issued-checkout';
const signature = '0x' + 'd'.repeat(64);
const anchor = '0x' + 'a'.repeat(64);
const blockHash = '0x' + 'b'.repeat(64);
const route = { version: 3, network: 'BEP20', chainId: 56, decimals: 18, tokenContract: token, recipient, fromBlock: 12, fromBlockHash: anchor };
const peer = { id: peerId, sellerId: seller, source: 'admin_manual', checkoutPolicy: marker, commissionAmount: 42, paymentStatus: 'pending', createdAt: issuedAt, updatedAt: issuedAt, paymentReservedExpectedAmounts: [42.005748, 43] };
const carry = { id: carryId, sellerId: seller, source: 'tolerance_carry_forward', checkoutPolicy: marker, commissionCalculationVersion: 'usdt_6dp_v2', rate: 0, grossAmount: 0, commissionAmount: .005748, paymentStatus: 'pending', createdAt: issuedAt, updatedAt: issuedAt, paymentExpectedAmount: .005750, paymentExpectedAmountAssignedAt: issuedAt, paymentExpectedAmountMode: 'unique_v1', paymentReservedExpectedAmounts: [42.005748, 43] };
const checkout = { id: checkoutId, sellerId: seller, network: 'BEP20', createdAt: issuedAt, expectedMicros: 42005748, requestedMicros: 42005748, dueMicros: 42005748, checkoutPolicy: marker, onchainRoute: route, commissions: [{ id: peerId, dueMicros: 42000000, createdAt: issuedAt }, { id: carryId, dueMicros: 5748, createdAt: issuedAt }] };
const receiptKey = 'evm:56:' + signature.slice(2);
const receipt = { network: 'BEP20', chainId: 56, tokenContract: token, recipient, signature, receiptKey, logIndices: [262], eventKeys: [receiptKey + ':262'], blockNumber: 15, blockHash, timestamp: Date.parse(settledAt), amountMicros: 42000000, coverage: { scope: [3, 56, recipient, token, 12, anchor].join(':'), throughBlock: 15, throughHash: blockHash } };
const allocations = [{ commissionId: peerId, amountDueMicros: 42000000, receivedMicros: 42000000, waivedMicros: 0, excessMicros: 0 }, { commissionId: carryId, amountDueMicros: 5748, receivedMicros: 0, waivedMicros: 5748, excessMicros: 0 }];
const paidFees = [peer, carry].map((fee, index) => ({ ...fee, paymentStatus: 'paid', updatedAt: settledAt, paymentNetwork: 'BEP20', paymentVerificationStatus: 'verified', paymentSignature: signature, recipientWalletAddress: recipient, paidAt: settledAt, paymentBatchSettlement: { batchId: checkoutId, ...allocations[index], signatureKey: receiptKey, shortfallPolicy: 'carry_forward_v1', carriedMicros: allocations[index].waivedMicros, groupReceivedMicros: 42000000, groupDueMicros: 42005748 } }));

async function upsert(tx, fees) {
  return tx.query(upsertSql, [
    fees.map(f => f.id), fees.map(f => f.purchaseRequestId ?? ''), fees.map(f => f.listingId ?? ''),
    fees.map(f => f.sellerId), fees.map(f => f.buyerId ?? ''), fees.map(f => f.paymentStatus),
    fees.map(f => f.dueAt ?? null), fees.map(f => f.createdAt), fees.map(f => f.updatedAt ?? f.createdAt),
    fees.map((_, index) => String(index)), fees.map(f => JSON.stringify(f)),
  ]);
}
async function audit(tx, id, kind, newValue, createdAt = settledAt, action = 'commission_recorded') {
  const payload = { id, action, actorUserId: seller, targetUserId: seller, createdAt, newValue: { kind, ...newValue } };
  return tx.query('INSERT INTO alpha_exchange.audit_logs(id,actor_user_id,target_user_id,created_at,action,payload) VALUES($1,$2,$2,$3,$4,$5::jsonb)', [id, seller, createdAt, action, JSON.stringify(payload)]);
}
async function test(name, fn) { await fn(); results.push(name); console.log('PASS ' + name); }
async function snapshot() { return (await db.query('SELECT payload FROM alpha_exchange.commissions WHERE seller_id=$1 ORDER BY id', [seller])).rows.map(row => row.payload); }
async function settlement(tx) {
  await upsert(tx, paidFees);
  await audit(tx, checkoutId + ':shortfall', 'commission_shortfall_balance_v1', { policy: 'carry_forward_v1', sellerId: seller, sourceSettlementId: checkoutId, shortfallMicros: 5748, excessMicros: 0, appliedExcessMicros: 0, deltaMicros: 5748 });
  await audit(tx, checkoutId + ':settled', 'commission_checkout_settled_v1', { checkoutId, checkout, receipt, attribution: 'unambiguous_checkout_tolerance_v1', shortfallPolicy: 'carry_forward_v1', carriedMicros: 5748, appliedExcessMicros: 0, plan: { expectedMicros: 42005748, receivedMicros: 42000000, waivedMicros: 5748, excessMicros: 0, allocations } }, settledAt, 'commission_paid');
}
try {
  await db.exec(`CREATE SCHEMA alpha_exchange;
CREATE TABLE alpha_exchange.users(id text PRIMARY KEY,payload jsonb);
CREATE TABLE alpha_exchange.commissions(id text PRIMARY KEY,purchase_request_id text NOT NULL DEFAULT '',listing_id text NOT NULL DEFAULT '',seller_id text NOT NULL,buyer_id text NOT NULL DEFAULT '',payment_status text NOT NULL,due_at timestamptz,created_at timestamptz NOT NULL,updated_at timestamptz NOT NULL,sort_index int NOT NULL DEFAULT 0,payload jsonb NOT NULL);
CREATE TABLE alpha_exchange.audit_logs(id text PRIMARY KEY,actor_user_id text NOT NULL,target_user_id text,created_at timestamptz NOT NULL,action text NOT NULL,payload jsonb NOT NULL);`);
  for (const name of [
    '20260925154330_commission_batch_receipt_reservations.sql',
    '20260925163055_commission_self_service_checkout.sql',
    '20261003200429_commission_checkout_rounded_receipts.sql',
    '20261004220600_commission_checkout_bidirectional_tolerance.sql',
    '20261006212854_commission_checkout_active_payment_attribution.sql',
    '20261011145639_commission_checkout_collision_tolerance.sql',
    '20261011205852_commission_checkout_repeated_received_amounts.sql',
    '20261016130658_commission_two_usdt_closed_rounded_references.sql',
    '20261017211725_commission_same_seller_closed_references.sql',
    '20261017212857_commission_deposit_scan_progress.sql',
    '20261127000100_recipient_bound_commission_scan_scope.sql',
    '20261127020000_onchain_checkout_recipient_guard.sql',
    '20261127020100_retire_legacy_commission_instructions.sql',
    '20261127030000_owner_wallet_evm_checkout_policy.sql',
    '20261127162507_owner_wallet_carried_balance_policy.sql',
    '20261127164930_owner_wallet_standalone_carry_provenance.sql',
  ]) await db.exec(fs.readFileSync(path.join(migrations, name), 'utf8'));
  await db.query('UPDATE alpha_exchange.commission_recipient_policy SET retired_at=$1', [cutoff]);
  await db.query('UPDATE alpha_exchange.commission_evm_rail_policy SET enabled_at=$1', [cutoff]);
  await db.transaction(async tx => {
    await upsert(tx, [peer, carry]);
    await audit(tx, 'previous-checkout:shortfall', 'commission_shortfall_balance_v1', { policy: 'carry_forward_v1', sellerId: seller, sourceSettlementId: 'previous-checkout', shortfallMicros: 5748, excessMicros: 0, appliedExcessMicros: 0, deltaMicros: 5748 }, new Date(Date.parse(issuedAt) - 1000).toISOString());
    await audit(tx, carryId + ':applied', 'commission_shortfall_applied_v1', { policy: 'carry_forward_v1', sellerId: seller, commissionId: carryId, deltaMicros: -5748 }, issuedAt);
  });
  await audit(db, checkoutId + ':issued', 'commission_checkout_issued_v1', { checkoutId, checkout }, issuedAt);
  const before = await snapshot();
  await test('old guard reproduces no-change repository UPSERT failure for issued carry', async () => {
    await assert.rejects(upsert(db, [peer, carry]), /Carried commission already has payment instructions/);
    assert.deepEqual(await snapshot(), before);
  });
  await test('old guard reproduces diagnostic-only transaction rollback', async () => {
    await assert.rejects(db.transaction(async tx => {
      await upsert(tx, [peer, carry]);
      await audit(tx, checkoutId + ':attempt', 'commission_checkout_attempt_v1', { checkoutId, outcome: 'pending' });
    }), /Carried commission already has payment instructions/);
    assert.equal((await db.query('SELECT count(*)::int n FROM alpha_exchange.audit_logs WHERE id=$1', [checkoutId + ':attempt'])).rows[0].n, 0);
  });
  await test('old guard reproduces verified42 settlement rollback before receipt can persist', async () => {
    await assert.rejects(db.transaction(settlement), /Carried commission already has payment instructions/);
    assert.deepEqual(await snapshot(), before);
  });
  await db.exec(migration);
  await test('fixed guard allows an unchanged issued carry snapshot save', async () => {
    await upsert(db, [peer, carry]);
    assert.deepEqual(await snapshot(), before);
  });
  await test('fixed guard allows pending retry UPDATE and diagnostic audit in one transaction', async () => {
    await db.transaction(async tx => {
      await upsert(tx, [peer, carry].map(fee => ({ ...fee, updatedAt: new Date(Date.parse(issuedAt) + 5000).toISOString() })));
      await audit(tx, checkoutId + ':attempt', 'commission_checkout_attempt_v1', { checkoutId, outcome: 'pending' });
    });
    assert.equal((await db.query('SELECT count(*)::int n FROM alpha_exchange.audit_logs WHERE id=$1', [checkoutId + ':attempt'])).rows[0].n, 1);
    assert.ok((await snapshot()).every(fee => fee.paymentStatus === 'pending'));
  });
  for (const [name, changed, message] of [
    ['source remains immutable', { ...carry, source: 'admin_manual' }, /Cannot change a carried fee source/],
    ['policy removal remains forbidden', Object.fromEntries(Object.entries(carry).filter(([key]) => key !== 'checkoutPolicy')), /Fee policy must be fixed at birth/],
    ['alternate policy remains forbidden', { ...carry, checkoutPolicy: { version: 2, id: 'other' } }, /Invalid fee route policy|fixed at birth/],
    ['seller reassignment remains forbidden', { ...carry, sellerId: 'another-seller' }, /already has payment instructions|identity|cohort|ledger/],
    ['amount change still requires exact ledger proof', { ...carry, commissionAmount: .005749 }, /exact ledger proof|issued|amount|differs/],
    ['fee-level route injection remains forbidden', { ...carry, onchainRoute: route }, /Invalid fee route policy/],
  ]) {
    await test(name + ' through actual UPSERT', async () => {
      const prior = await snapshot();
      await assert.rejects(db.transaction(tx => upsert(tx, [peer, changed])), message);
      assert.deepEqual(await snapshot(), prior);
    });
  }
  await test('paid UPSERT without canonical settlement receipt is rejected and rolled back', async () => {
    const prior = await snapshot();
    await assert.rejects(db.transaction(tx => upsert(tx, paidFees)), /Finalized proof differs from commission receiving route/);
    assert.deepEqual(await snapshot(), prior);
  });
  await test('brand-new carry with prebound payment metadata still fails birth checks', async () => {
    const fresh = { ...carry, id: 'carry-44444444444444444444444444444444', paymentNetwork: 'BEP20', paymentSignature: signature };
    await assert.rejects(db.transaction(tx => upsert(tx, [fresh])), /already has payment instructions/);
    assert.equal((await db.query('SELECT count(*)::int n FROM alpha_exchange.commissions WHERE id=$1', [fresh.id])).rows[0].n, 0);
  });
  await test('verified42 payment settles42.005748 due via actual UPSERT and preserves5748 carry', async () => {
    await db.transaction(settlement);
    const paid = await snapshot();
    assert.equal(paid.length, 2);
    assert.ok(paid.every(fee => fee.paymentStatus === 'paid' && fee.paymentVerificationStatus === 'verified' && fee.paymentSignature === signature));
    assert.equal(paid.reduce((sum, fee) => sum + Math.round(fee.commissionAmount * 1e6), 0), 42005748);
    const claim = (await db.query('SELECT received_micros FROM alpha_exchange.commission_evm_receipt_claims WHERE checkout_id=$1', [checkoutId])).rows;
    assert.equal(claim.length, 1);
    assert.equal(claim[0].received_micros, 42000000);
    assert.equal((await db.query("SELECT count(*)::int n FROM alpha_exchange.commissions WHERE seller_id=$1 AND payment_status IN ('pending','overdue')", [seller])).rows[0].n, 0);
    const balance = (await db.query("SELECT sum((payload->'newValue'->>'deltaMicros')::numeric)::int micros FROM alpha_exchange.audit_logs WHERE target_user_id=$1 AND payload->'newValue'->>'kind' IN ('commission_shortfall_balance_v1','commission_shortfall_applied_v1')", [seller])).rows[0].micros;
    assert.equal(balance, 5748, 'Tolerance carries the unpaid difference without changing paid fees or forgiving debt');
    assert.equal((await db.query('SELECT count(*)::int n FROM alpha_exchange.commission_batch_receipt_reservations WHERE batch_id=$1', [checkoutId])).rows[0].n, 1);
  });
  await test('repeated settled snapshot saves preserve one claim and one shortfall', async () => {
    await upsert(db, paidFees);
    await upsert(db, paidFees);
    assert.deepEqual((await snapshot()).sort((a, b) => a.id.localeCompare(b.id)), [...paidFees].sort((a, b) => a.id.localeCompare(b.id)));
    assert.equal((await db.query('SELECT count(*)::int n FROM alpha_exchange.commission_evm_receipt_claims WHERE checkout_id=$1', [checkoutId])).rows[0].n, 1);
    assert.equal((await db.query('SELECT count(*)::int n FROM alpha_exchange.audit_logs WHERE id=$1', [checkoutId + ':shortfall'])).rows[0].n, 1);
  });
  await test('duplicate issued checkout remains rejected after payment', async () => {
    await assert.rejects(audit(db, 'duplicate:issued', 'commission_checkout_issued_v1', { checkoutId: 'duplicate', checkout: { ...checkout, id: 'duplicate' } }, issuedAt), /already has|does not match|not unpaid|payable|Unpaid|paid|ledger/i);
  });
  await test('migration refuses an unexpected installed function body', async () => {
    await assert.rejects(db.exec(migration), /Unexpected carried fee guard definition/);
    await db.exec('ROLLBACK');
    await upsert(db, paidFees);
  });
  console.log(JSON.stringify({ status: 'passed', tests: results.length, candidate: path.basename(candidate), repositorySql: 'exact INSERT FROM unnest ON CONFLICT DO UPDATE', dueMicros: 42005748, receivedMicros: 42000000, carriedMicros: 5748, unpaidFees: 0, results }));
} finally {
  await db.close();
}
