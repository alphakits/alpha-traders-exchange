import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { BRAND, DEMO_IDS, DRAFT_LIMITS, IMPORTANT_EVENTS, createDraftNotifications, makeDemoEvent, runDraftScenario } from './engine.mjs';

const START = Date.UTC(2026, 11, 1);
function fixture() {
  let time = START;
  const engine = createDraftNotifications({ now: () => time });
  return { engine, event: (extra = {}) => makeDemoEvent(extra, time), advance: ms => { time += ms; } };
}

test('company identity is fixed, immutable and separate from credentials', () => {
  assert.deepEqual(BRAND, { name: 'Alpha Traders', email: 'alphatraders@alphatraders.co.il' });
  assert.equal(Object.isFrozen(BRAND), true);
  assert.throws(() => { BRAND.email = 'personal@example.test'; }, TypeError);
});

test('draft rejects production modes, real providers, Twilio, budgets and unknown options', () => {
  for (const mode of ['production', 'staging', 'preview', 'live', null, false]) assert.throws(() => createDraftNotifications({ mode }), /draft_mode_required/);
  for (const provider of ['twilio', 'meta', 'vonage', '', null]) assert.throws(() => createDraftNotifications({ provider }), /external_provider_forbidden/);
  for (const budgetUsd of [1, -1, NaN, '0', null]) assert.throws(() => createDraftNotifications({ budgetUsd }), /zero_budget_required/);
  assert.throws(() => createDraftNotifications({ accessToken: 'secret' }), /unknown_draft_option/);
});

test('inherited production credentials and enabled flags cannot create a transport', () => {
  const savedFetch = globalThis.fetch;
  const keys = ['NODE_ENV', 'ALPHA_EXCHANGE_WHATSAPP_SEND_ENABLED', 'META_WHATSAPP_ACCESS_TOKEN', 'ALPHA_EXCHANGE_TWILIO_SEND_ENABLED', 'SUPABASE_DB_URL'];
  const before = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  let externalCalls = 0;
  globalThis.fetch = () => { externalCalls += 1; throw new Error('network_forbidden'); };
  try {
    keys.forEach(key => { process.env[key] = 'true-test-only'; });
    process.env.NODE_ENV = 'production';
    for (const scenario of ['offer', 'whatsapp_policy', 'sms_blocked', 'retry', 'timeout']) {
      const result = runDraftScenario(scenario);
      assert.equal(result.metrics.realSends, 0);
      assert.equal(result.metrics.costUsd, 0);
    }
    assert.equal(externalCalls, 0);
  } finally {
    globalThis.fetch = savedFetch;
    keys.forEach(key => { if (before[key] === undefined) delete process.env[key]; else process.env[key] = before[key]; });
  }
});

test('engine has no network, environment reader, storage or production imports', async () => {
  const source = await readFile(new URL('./engine.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /\bimport\s|\brequire\s*\(|\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b|\bprocess\.env\b|\blocalStorage\b|\bsendBeacon\b|\bsetTimeout\s*\(/);
});

test('only synthetic known recipients, events and trades can enter the queue', () => {
  const { engine, event } = fixture();
  for (const extra of [
    { recipientId: '+972501234567' }, { actorId: 'private-name' },
    { tradeId: 'real-trade' }, { id: 'real-event' }, { recipientId: 'AT-DEMO-9999' },
  ]) assert.equal(engine.enqueue(event(extra)).status, 'blocked');
  assert.equal(engine.snapshot().rows.length, 0);
  assert.doesNotMatch(JSON.stringify(engine.snapshot()), /972501234567|private-name|real-trade|real-event|9999/);
});

test('unexpected personal data is rejected and never reflected in audit', () => {
  const { engine, event } = fixture();
  for (const extra of [{ name: 'Private Person' }, { phone: '+40712345678' }, { wallet: 'private-wallet' }, { chat: '<script>private</script>' }, { amount: 1500 }, { token: 'fake-secret' }]) {
    assert.equal(engine.enqueue(event(extra)).reason, 'unexpected_event_field');
  }
  assert.doesNotMatch(JSON.stringify(engine.snapshot()), /Private Person|40712345678|private-wallet|<script>|1500|fake-secret/);
});

test('real channel names, provider names and unsupported locales fail closed', () => {
  const { engine, event } = fixture();
  for (const channel of ['twilio', 'email', 'anything', null]) assert.equal(engine.enqueue(event(), { channel }).status, 'blocked');
  assert.equal(engine.enqueue(event(), { locale: 'xx' }).reason, 'unsupported_locale');
});

test('ordinary chat and marketing are excluded; important trade events are explicit', () => {
  const { engine, event } = fixture();
  for (const type of ['chat_message', 'marketing', 'login', 'password_reset']) assert.equal(engine.enqueue(event({ type })).reason, 'event_outside_scope');
  assert.equal(IMPORTANT_EVENTS.length, 8);
});

test('self notifications and invalid revisions/timestamps are blocked', () => {
  const { engine, event } = fixture();
  assert.equal(engine.enqueue(event({ actorId: DEMO_IDS.seller })).reason, 'self_notification');
  for (const revision of [0, -1, 1.5, '1', Infinity]) assert.equal(engine.enqueue(event({ revision })).status, 'blocked');
  for (const occurredAt of [NaN, Infinity, -1, '2026-12-01']) assert.equal(engine.enqueue(event({ occurredAt })).status, 'blocked');
});

test('normal push only becomes simulated, never sent or delivered', () => {
  const { engine, event } = fixture();
  const queued = engine.enqueue(event());
  const result = engine.process(queued.id);
  assert.equal(result.status, 'simulated');
  assert.equal(result.delivered, false);
  assert.equal(result.attempts, 1);
  assert.equal(engine.process(queued.id).attempts, 1);
});

test('100 concurrent repeated events create one row and one simulated attempt', async () => {
  const { engine, event } = fixture();
  const results = await Promise.all(Array.from({ length: 100 }, async () => engine.enqueue(event())));
  assert.equal(results.filter(row => row.status === 'queued').length, 1);
  assert.equal(results.filter(row => row.reason === 'duplicate_event').length, 99);
  await Promise.all(results.map(async row => engine.process(row.duplicateOf ?? row.id)));
  const state = engine.snapshot();
  assert.equal(state.rows.length, 1);
  assert.equal(state.rows[0].attempts, 1);
  assert.equal(state.metrics.suppressed, 99);
});

test('a different event ID cannot duplicate the same trade revision/recipient/channel', () => {
  const { engine, event } = fixture();
  engine.enqueue(event());
  assert.equal(engine.enqueue(event({ id: 'EVT-DEMO-SECOND' })).reason, 'duplicate_event');
  assert.equal(engine.snapshot().rows.length, 1);
});

test('reusing an event ID with changed content is blocked', () => {
  const { engine, event } = fixture();
  engine.enqueue(event());
  assert.equal(engine.enqueue(event({ type: 'counter_offer_received' })).reason, 'event_id_conflict');
});

test('non-string IDs cannot exploit regex coercion to bypass conflict detection', () => {
  const { engine, event } = fixture();
  for (const id of [['EVT-DEMO-0001'], { toString: () => 'EVT-DEMO-0001' }, null, 1]) {
    assert.equal(engine.enqueue(event({ id })).reason, 'synthetic_event_required');
  }
  assert.equal(engine.snapshot().rows.length, 0);
});

test('new legitimate revision and channel get separate idempotency keys', () => {
  const { engine, event } = fixture();
  engine.enqueue(event());
  engine.enqueue(event(), { channel: 'whatsapp' });
  engine.updateTrade({ revision: 2 });
  engine.enqueue(event({ id: 'EVT-DEMO-SECOND', revision: 2 }));
  assert.equal(engine.snapshot().rows.length, 3);
});

for (const [label, change, reason] of [
  ['read confirmation', (e, id) => e.markRead(id), 'already_read'],
  ['archive', (e, id) => e.archive(id), 'archived'],
  ['withdrawn consent', e => e.setConsent(DEMO_IDS.seller, false), 'consent_revoked'],
  ['changed phone identity', e => e.changeRecipient(DEMO_IDS.seller), 'recipient_changed'],
  ['changed revision', e => e.updateTrade({ revision: 2 }), 'stale_revision'],
  ['closed trade', e => e.updateTrade({ state: 'completed' }), 'trade_state_changed'],
  ['removed participant', e => e.updateTrade({ participants: [DEMO_IDS.buyer] }), 'not_trade_participant'],
]) {
  test(`delivery rechecks ${label} after enqueue`, () => {
    const { engine, event } = fixture();
    const row = engine.enqueue(event()); change(engine, row.id);
    assert.equal(engine.process(row.id).reason, reason);
    assert.equal(engine.snapshot().rows[0].attempts, 0);
  });
}

test('consent granted later does not replay earlier events', () => {
  const { engine, event, advance } = fixture();
  const row = engine.enqueue(event());
  engine.setConsent(DEMO_IDS.seller, false); advance(1); engine.setConsent(DEMO_IDS.seller, true);
  assert.equal(engine.process(row.id).reason, 'consent_changed');
});

test('revoking and restoring consent in the same millisecond never revives a queued event', () => {
  const { engine, event } = fixture();
  const row = engine.enqueue(event());
  engine.setConsent(DEMO_IDS.seller, false); engine.setConsent(DEMO_IDS.seller, true);
  assert.equal(engine.process(row.id).reason, 'consent_changed');
});

test('saving an unchanged consent preference does not invalidate a valid queued event', () => {
  const { engine, event, advance } = fixture();
  const row = engine.enqueue(event()); advance(1000); engine.setConsent(DEMO_IDS.seller, true);
  assert.equal(engine.process(row.id).status, 'simulated');
});

test('duplicate aliases retain their identity and cannot be reused for a different event', () => {
  const { engine, event } = fixture();
  engine.enqueue(event()); engine.enqueue(event({ id: 'EVT-DEMO-ALIAS' }));
  assert.equal(engine.enqueue(event({ id: 'EVT-DEMO-ALIAS', type: 'counter_offer_received' })).reason, 'event_id_conflict');
});

test('bounded audit retention does not reset duplicate counters', () => {
  const { engine, event } = fixture(); engine.enqueue(event());
  for (let index = 0; index < DRAFT_LIMITS.maxAudit + 5; index += 1) engine.enqueue(event());
  assert.equal(engine.snapshot().audit.length, DRAFT_LIMITS.maxAudit);
  assert.equal(engine.snapshot().metrics.suppressed, DRAFT_LIMITS.maxAudit + 5);
});

test('duplicate alias registry is bounded and fails closed at capacity', () => {
  const { engine, event } = fixture(); engine.enqueue(event());
  for (let index = 1; index < DRAFT_LIMITS.maxEventIds; index += 1) engine.enqueue(event({ id: `EVT-DEMO-ALIAS-${index}` }));
  assert.equal(engine.enqueue(event({ id: 'EVT-DEMO-ALIAS-OVERFLOW' })).reason, 'draft_capacity_reached');
});

test('event expires at the exact age boundary', () => {
  const { engine, event, advance } = fixture();
  const row = engine.enqueue(event()); advance(DRAFT_LIMITS.maxAgeMs);
  assert.equal(engine.process(row.id).reason, 'expired_event');
});

test('future events and malformed or rewound clocks are rejected', () => {
  const { engine, event, advance } = fixture();
  assert.equal(engine.enqueue(event({ occurredAt: START + DRAFT_LIMITS.futureSkewMs + 1 })).reason, 'event_from_future');
  advance(-1); assert.throws(() => engine.enqueue(event()), /invalid_or_rewound_clock/);
  assert.throws(() => createDraftNotifications({ now: () => NaN }), /invalid_or_rewound_clock/);
});

test('all important lifecycle events require their current corresponding trade state', () => {
  const map = { offer_received: 'open', counter_offer_received: 'negotiating', offer_accepted: 'accepted', payment_confirmed: 'paid', action_required: 'awaiting_payment', dispute_opened: 'disputed', trade_completed: 'completed', trade_cancelled: 'cancelled' };
  for (const [type, state] of Object.entries(map)) {
    const { engine, event } = fixture(); engine.updateTrade({ state });
    const row = engine.enqueue(event({ type }));
    assert.equal(engine.process(row.id).status, 'simulated', type);
  }
});

test('WhatsApp trade events are policy blocked before any simulated transport attempt', () => {
  const { engine, event } = fixture();
  const row = engine.enqueue(event(), { channel: 'whatsapp' });
  assert.equal(engine.process(row.id).reason, 'currency_trade_policy_block');
  assert.equal(engine.process(row.id).attempts, 0);
});

test('SMS notification delivery is blocked and cannot claim phone verification', () => {
  const { engine, event } = fixture();
  const row = engine.enqueue(event(), { channel: 'sms' });
  assert.equal(engine.process(row.id).reason, 'sms_reserved_for_offline_otp');
  assert.equal(engine.process(row.id).attempts, 0);
});

test('ambiguous outcome is terminal and cannot be automatically retried', () => {
  const { engine, event, advance } = fixture();
  const row = engine.enqueue(event());
  assert.equal(engine.process(row.id, { outcome: 'unknown' }).status, 'unknown');
  advance(60_000);
  assert.equal(engine.process(row.id).status, 'unknown');
  assert.equal(engine.process(row.id).attempts, 1);
});

test('explicit temporary failure uses bounded backoff and stops after three attempts', () => {
  const { engine, event, advance } = fixture();
  const row = engine.enqueue(event());
  engine.process(row.id, { outcome: 'temporary_failure' });
  assert.equal(engine.process(row.id).attempts, 1);
  advance(DRAFT_LIMITS.retryDelayMs);
  assert.equal(engine.process(row.id, { outcome: 'temporary_failure' }).attempts, 2);
  advance(DRAFT_LIMITS.retryDelayMs * 2);
  assert.equal(engine.process(row.id, { outcome: 'temporary_failure' }).reason, 'retry_limit_reached');
  assert.equal(engine.process(row.id).attempts, 3);
});

test('consent is rechecked while waiting for retry', () => {
  const { engine, event } = fixture();
  const row = engine.enqueue(event()); engine.process(row.id, { outcome: 'temporary_failure' });
  engine.setConsent(DEMO_IDS.seller, false);
  assert.equal(engine.process(row.id).reason, 'consent_revoked');
});

test('caller mutation cannot change enqueued events or internal snapshots', () => {
  const { engine, event } = fixture();
  const original = event(); const row = engine.enqueue(original);
  original.recipientId = 'private-recipient';
  const snapshot = engine.snapshot(); snapshot.rows[0].status = 'delivered'; snapshot.business.email = 'bad@example.test';
  assert.equal(engine.process(row.id).status, 'simulated');
  assert.equal(engine.snapshot().business.email, BRAND.email);
  assert.equal(engine.snapshot().rows[0].recipientId, DEMO_IDS.seller);
});

test('invalid management operations cannot alter trade or opt-in state', () => {
  const { engine } = fixture();
  assert.throws(() => engine.updateTrade({ state: 'bad' }), /invalid_trade_update/);
  assert.throws(() => engine.updateTrade({ participants: ['outsider'] }), /invalid_trade_participants/);
  assert.throws(() => engine.setConsent(DEMO_IDS.seller, 'true'), /invalid_consent/);
  assert.throws(() => engine.process('made-up'), /unknown_draft_job/);
});

test('bounded in-memory outbox fails closed rather than growing without limit', () => {
  const { engine, event } = fixture();
  for (let revision = 1; revision <= DRAFT_LIMITS.maxRows; revision += 1) {
    engine.updateTrade({ revision }); engine.enqueue(event({ id: `EVT-DEMO-${revision}`, revision }));
  }
  engine.updateTrade({ revision: DRAFT_LIMITS.maxRows + 1 });
  assert.equal(engine.enqueue(event({ id: 'EVT-DEMO-OVERFLOW', revision: DRAFT_LIMITS.maxRows + 1 })).reason, 'draft_capacity_reached');
  assert.equal(engine.snapshot().rows.length, DRAFT_LIMITS.maxRows);
});

test('every preview scenario works in Arabic, English and Hebrew without delivery claims', () => {
  for (const locale of ['ar', 'en', 'he']) for (const scenario of ['offer', 'counter_offer', 'duplicate', 'read', 'revoked', 'stale', 'outsider', 'timeout', 'retry', 'whatsapp_policy', 'chat_excluded', 'sms_blocked']) {
    const result = runDraftScenario(scenario, locale);
    assert.equal(result.checks.every(check => check.passed), true, `${scenario}/${locale}`);
    assert.equal(result.metrics.realSends, 0);
    assert.equal(result.metrics.costUsd, 0);
  }
});
