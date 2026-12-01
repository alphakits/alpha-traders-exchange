/**
 * Alpha Traders offline notification rehearsal.
 * This module deliberately has no transport, database, credentials, timers,
 * environment-variable reader, or production imports. It cannot deliver.
 */
export const BRAND = Object.freeze({ name: 'Alpha Traders', email: 'alphatraders@alphatraders.co.il' });
export const DRAFT_LIMITS = Object.freeze({ maxAgeMs: 15 * 60_000, futureSkewMs: 30_000, maxAttempts: 3, retryDelayMs: 5_000, maxRows: 1000, maxEventIds: 2000, maxAudit: 2000, costUsd: 0 });
export const IMPORTANT_EVENTS = Object.freeze(['offer_received', 'counter_offer_received', 'offer_accepted', 'payment_confirmed', 'action_required', 'dispute_opened', 'trade_completed', 'trade_cancelled']);
export const DEMO_IDS = Object.freeze({ buyer: 'AT-DEMO-1001', seller: 'AT-DEMO-1002', trade: 'TR-DEMO-2001' });
const CHANNELS = Object.freeze(['web_push', 'whatsapp', 'sms']);
const LOCALES = Object.freeze(['ar', 'en', 'he']);
const STATES = Object.freeze(['open', 'negotiating', 'accepted', 'awaiting_payment', 'paid', 'disputed', 'completed', 'cancelled']);
const STATE_FOR_EVENT = Object.freeze({
  offer_received: ['open', 'negotiating'], counter_offer_received: ['negotiating'],
  offer_accepted: ['accepted'], payment_confirmed: ['paid'],
  action_required: ['accepted', 'awaiting_payment', 'paid'], dispute_opened: ['disputed'],
  trade_completed: ['completed'], trade_cancelled: ['cancelled'],
});
const COPY = Object.freeze({
  ar: { title: 'تحديث غرفة التداول', body: 'لديك تحديث مهم على طلبك في Alpha Traders. راجع غرفة التداول داخل المنصة.' },
  en: { title: 'Trade Room update', body: 'An important update is waiting on your Alpha Traders request. Review the Trade Room in the platform.' },
  he: { title: 'עדכון בחדר המסחר', body: 'ממתין לך עדכון חשוב בבקשה שלך ב־Alpha Traders. יש לבדוק את חדר המסחר בפלטפורמה.' },
});
const EVENT_FIELDS = new Set(['id', 'type', 'tradeId', 'revision', 'actorId', 'recipientId', 'occurredAt']);
const clone = (value) => JSON.parse(JSON.stringify(value));
const validTime = (value) => Number.isSafeInteger(value) && value >= 0;
const fail = (reason) => { throw new Error(reason); };

export function createDraftNotifications(options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) fail('invalid_draft_options');
  if (Object.keys(options).some(key => !['mode', 'provider', 'budgetUsd', 'now'].includes(key))) fail('unknown_draft_option');
  const { mode = 'offline_draft', provider = 'offline_mock', budgetUsd = 0, now = () => Date.now() } = options;
  if (mode !== 'offline_draft') fail('draft_mode_required');
  if (provider !== 'offline_mock') fail('external_provider_forbidden');
  if (budgetUsd !== 0) fail('zero_budget_required');
  if (typeof now !== 'function') fail('invalid_clock');
  let lastTime = 0;
  function clock() {
    const time = now();
    if (!validTime(time) || time < lastTime) fail('invalid_or_rewound_clock');
    lastTime = time;
    return time;
  }
  const startedAt = clock();
  const users = new Map([DEMO_IDS.buyer, DEMO_IDS.seller].map(id => [id, { consent: true, consentAt: Math.max(0, startedAt - 60_000), consentVersion: 1, phoneVersion: 1 }]));
  const trade = { id: DEMO_IDS.trade, revision: 1, state: 'negotiating', participants: [DEMO_IDS.buyer, DEMO_IDS.seller] };
  const rows = new Map();
  const semanticKeys = new Map();
  const eventFingerprints = new Map();
  const audit = [];
  let sequence = 0;
  let duplicateCount = 0;
  let rejectedCount = 0;

  function record(action, row, reason = row.reason) {
    if (audit.length >= DRAFT_LIMITS.maxAudit) audit.shift();
    audit.push({ action, status: row.status, reason, channel: row.channel, eventType: row.eventType });
  }
  function publicRow(row) {
    const { id, channel, eventType, recipientId, status, reason, attempts } = row;
    return { id, channel, eventType, recipientId, status, reason, attempts, simulation: true, delivered: false };
  }
  function blocked(reason, channel, eventType) {
    rejectedCount += 1;
    const row = { id: `REJECTED-${++sequence}`, channel: CHANNELS.includes(channel) ? channel : 'none', eventType: IMPORTANT_EVENTS.includes(eventType) ? eventType : 'excluded', recipientId: 'redacted', status: 'blocked', reason, attempts: 0 };
    record('rejected', row);
    return publicRow(row);
  }
  function validate(event) {
    if (!event || typeof event !== 'object' || Array.isArray(event)) return 'invalid_event';
    if (Object.keys(event).some(key => !EVENT_FIELDS.has(key))) return 'unexpected_event_field';
    if (typeof event.id !== 'string' || !/^EVT-DEMO-[A-Z0-9-]{1,48}$/.test(event.id)) return 'synthetic_event_required';
    if (!IMPORTANT_EVENTS.includes(event.type)) return 'event_outside_scope';
    if (event.tradeId !== DEMO_IDS.trade) return 'synthetic_trade_required';
    if (!users.has(event.recipientId) || !users.has(event.actorId)) return 'recipient_not_allowed';
    if (event.recipientId === event.actorId) return 'self_notification';
    if (!Number.isSafeInteger(event.revision) || event.revision < 1 || !validTime(event.occurredAt)) return 'invalid_event';
    return null;
  }
  function contextReason(row, time) {
    const event = row.event;
    const user = users.get(event.recipientId);
    if (!trade.participants.includes(event.recipientId) || !trade.participants.includes(event.actorId)) return 'not_trade_participant';
    if (row.read) return 'already_read';
    if (row.archived) return 'archived';
    if (!user.consent) return 'consent_revoked';
    if (row.consentVersion !== user.consentVersion) return 'consent_changed';
    if (event.occurredAt < user.consentAt) return 'event_before_consent';
    if (row.phoneVersion !== user.phoneVersion) return 'recipient_changed';
    if (event.revision !== trade.revision) return 'stale_revision';
    if (event.occurredAt > time + DRAFT_LIMITS.futureSkewMs) return 'event_from_future';
    if (time - event.occurredAt >= DRAFT_LIMITS.maxAgeMs) return 'expired_event';
    if (!STATE_FOR_EVENT[event.type].includes(trade.state)) return 'trade_state_changed';
    return null;
  }
  function enqueue(event, { channel = 'web_push', locale = 'ar' } = {}) {
    const time = clock();
    if (!CHANNELS.includes(channel)) return blocked('channel_forbidden', channel, event?.type);
    if (!LOCALES.includes(locale)) return blocked('unsupported_locale', channel, event?.type);
    const error = validate(event);
    if (error) return blocked(error, channel, event?.type);
    const fingerprint = JSON.stringify([event.type, event.tradeId, event.revision, event.actorId, event.recipientId, event.occurredAt]);
    if (eventFingerprints.has(event.id) && eventFingerprints.get(event.id) !== fingerprint) return blocked('event_id_conflict', channel, event.type);
    if (!eventFingerprints.has(event.id) && eventFingerprints.size >= DRAFT_LIMITS.maxEventIds) return blocked('draft_capacity_reached', channel, event.type);
    const key = JSON.stringify([event.tradeId, event.revision, event.type, event.recipientId, channel]);
    if (semanticKeys.has(key)) {
      eventFingerprints.set(event.id, fingerprint);
      duplicateCount += 1;
      const previous = rows.get(semanticKeys.get(key));
      record('duplicate_suppressed', { ...previous, status: 'suppressed' }, 'duplicate_event');
      return { ...publicRow(previous), status: 'suppressed', reason: 'duplicate_event', duplicateOf: previous.id };
    }
    if (rows.size >= DRAFT_LIMITS.maxRows) return blocked('draft_capacity_reached', channel, event.type);
    const row = { id: `DRAFT-${++sequence}`, channel, locale, eventType: event.type, recipientId: event.recipientId, status: 'queued', reason: 'awaiting_simulation', attempts: 0, event: clone(event), phoneVersion: users.get(event.recipientId).phoneVersion, consentVersion: users.get(event.recipientId).consentVersion, read: false, archived: false, retryAt: 0 };
    const suppression = contextReason(row, time);
    if (suppression) { row.status = 'suppressed'; row.reason = suppression; }
    rows.set(row.id, row);
    semanticKeys.set(key, row.id);
    eventFingerprints.set(event.id, fingerprint);
    record('enqueued', row);
    return publicRow(row);
  }
  function process(id, { outcome = 'success' } = {}) {
    const time = clock();
    const row = rows.get(id);
    if (!row) fail('unknown_draft_job');
    if (!['success', 'temporary_failure', 'unknown'].includes(outcome)) fail('invalid_simulated_outcome');
    if (!['queued', 'retry_scheduled'].includes(row.status)) return publicRow(row);
    const suppression = contextReason(row, time);
    if (suppression) { row.status = 'suppressed'; row.reason = suppression; }
    else if (row.channel === 'whatsapp') { row.status = 'blocked'; row.reason = 'currency_trade_policy_block'; }
    else if (row.channel === 'sms') { row.status = 'blocked'; row.reason = 'sms_reserved_for_offline_otp'; }
    else if (time < row.retryAt) return publicRow(row);
    else {
      row.attempts += 1;
      if (outcome === 'success') { row.status = 'simulated'; row.reason = 'offline_preview_only'; }
      else if (outcome === 'unknown') { row.status = 'unknown'; row.reason = 'ambiguous_outcome_no_automatic_retry'; }
      else if (row.attempts >= DRAFT_LIMITS.maxAttempts) { row.status = 'failed'; row.reason = 'retry_limit_reached'; }
      else { row.status = 'retry_scheduled'; row.reason = 'temporary_failure'; row.retryAt = time + DRAFT_LIMITS.retryDelayMs * row.attempts; }
    }
    record('processed', row);
    return publicRow(row);
  }
  function requireUser(id) { if (!users.has(id)) fail('recipient_not_allowed'); return users.get(id); }
  return Object.freeze({
    enqueue, process,
    setConsent(id, value) {
      if (typeof value !== 'boolean') fail('invalid_consent');
      const user = requireUser(id);
      if (user.consent === value) return;
      const timestamp = clock();
      user.consent = value; user.consentVersion += 1;
      if (value) user.consentAt = timestamp;
    },
    changeRecipient(id) { requireUser(id).phoneVersion += 1; },
    markRead(id) { const row = rows.get(id); if (!row) fail('unknown_draft_job'); row.read = true; },
    archive(id) { const row = rows.get(id); if (!row) fail('unknown_draft_job'); row.archived = true; },
    updateTrade({ state = trade.state, revision = trade.revision, participants = trade.participants } = {}) {
      if (!STATES.includes(state) || !Number.isSafeInteger(revision) || revision < trade.revision) fail('invalid_trade_update');
      if (!Array.isArray(participants) || !participants.length || participants.some(id => !users.has(id)) || new Set(participants).size !== participants.length) fail('invalid_trade_participants');
      trade.state = state; trade.revision = revision; trade.participants = [...participants];
    },
    snapshot() {
      const visible = [...rows.values()].map(publicRow);
      return { mode: 'offline_draft', business: { ...BRAND }, rows: visible, audit: clone(audit), metrics: { simulated: visible.filter(row => row.status === 'simulated').length, blocked: visible.filter(row => row.status === 'blocked').length + rejectedCount, suppressed: visible.filter(row => row.status === 'suppressed').length + duplicateCount, unknown: visible.filter(row => row.status === 'unknown').length, realSends: 0, costUsd: 0 } };
    },
  });
}

export function makeDemoEvent(overrides = {}, now = Date.now()) {
  return { id: 'EVT-DEMO-0001', type: 'offer_received', tradeId: DEMO_IDS.trade, revision: 1, actorId: DEMO_IDS.buyer, recipientId: DEMO_IDS.seller, occurredAt: now, ...overrides };
}

export function runDraftScenario(scenario = 'offer', locale = 'ar') {
  const allowed = ['offer', 'counter_offer', 'duplicate', 'read', 'revoked', 'stale', 'outsider', 'timeout', 'retry', 'whatsapp_policy', 'chat_excluded', 'sms_blocked'];
  if (!allowed.includes(scenario) || !LOCALES.includes(locale)) fail('invalid_scenario');
  let time = Date.UTC(2026, 11, 1, 0, 0, 0);
  const engine = createDraftNotifications({ now: () => time });
  let event = makeDemoEvent({}, time);
  if (scenario === 'counter_offer') event = makeDemoEvent({ type: 'counter_offer_received', actorId: DEMO_IDS.seller, recipientId: DEMO_IDS.buyer }, time);
  if (scenario === 'outsider') event.recipientId = 'AT-DEMO-9999';
  if (scenario === 'chat_excluded') event.type = 'chat_message';
  const channel = scenario === 'whatsapp_policy' ? 'whatsapp' : scenario === 'sms_blocked' ? 'sms' : 'web_push';
  const first = engine.enqueue(event, { channel, locale });
  if (scenario === 'duplicate') for (let index = 0; index < 4; index += 1) engine.enqueue(event, { channel, locale });
  if (scenario === 'read') engine.markRead(first.id);
  if (scenario === 'revoked') engine.setConsent(event.recipientId, false);
  if (scenario === 'stale') engine.updateTrade({ revision: 2 });
  if (first.status === 'queued') {
    if (scenario === 'retry') {
      for (let index = 0; index < 3; index += 1) { engine.process(first.id, { outcome: 'temporary_failure' }); time += DRAFT_LIMITS.retryDelayMs * (index + 1); }
    } else engine.process(first.id, { outcome: scenario === 'timeout' ? 'unknown' : 'success' });
  }
  const result = engine.snapshot();
  if (!result.rows.length) result.rows.push(first);
  return {
    ...result, scenario, locale,
    example: { ...COPY[locale], recipientId: usersForExample(event.recipientId), eventType: IMPORTANT_EVENTS.includes(event.type) ? event.type : 'excluded' },
    checks: [
      { label: 'No external delivery', passed: result.metrics.realSends === 0 },
      { label: 'Zero messaging cost', passed: result.metrics.costUsd === 0 },
      { label: 'Synthetic accounts only', passed: result.rows.every(row => ['redacted', DEMO_IDS.buyer, DEMO_IDS.seller].includes(row.recipientId)) },
      { label: 'No delivered status claimed', passed: result.rows.every(row => row.status !== 'delivered' && row.delivered === false) },
    ],
  };
}
function usersForExample(id) { return [DEMO_IDS.buyer, DEMO_IDS.seller].includes(id) ? id : 'redacted'; }
