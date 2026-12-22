import { currentTradeEmailMatches, isLifecycleTradeEmail, type CurrentTradeEmailContext } from "./trade-email-eligibility";
import { isCurrentTradeActionReminderEmail } from "./trade-action-reminder-plan";
import "server-only";
import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { getRuntimePostgresPool } from "@/lib/postgres-runtime";
import { rollbackFailedTransaction } from "@/lib/postgres-transaction";
import { isProductionSecurityRuntime } from "@/lib/runtime-safety";
import { logEvent } from "@/lib/structured-logging";
import { previewPreparedEmailFailure } from "./email-preview-safety";

export const TRADE_ROOM_MESSAGE_EMAIL_BURST_WINDOW_MS = 2 * 60_000;

export type PreparedMarketplaceEmail = {
  event: string;
  recipientEmail: string;
  recipientId?: string;
  body: string;
  idempotencyKey: string;
  requestId?: string;
  requiredTradeStatuses?: string[];
};

export type EmailProviderResult = { ok: true; providerReceiptId?: string } | {
  ok: false;
  reason: string;
  providerStatus?: number;
  providerMessage?: string;
  retryAfterMs?: number;
  retryable?: boolean;
  quotaExceeded?: boolean;
};
export type MarketplaceEmailTransport = (email: PreparedMarketplaceEmail) => Promise<EmailProviderResult>;

// No public policies: only the server database role may access delivery data.
// The body is frozen at enqueue time so provider idempotency survives deploys.
export const MARKETPLACE_EMAIL_OUTBOX_SCHEMA = `
create table if not exists alpha_exchange.marketplace_email_outbox (
  id text primary key,
  recipient_id text not null references alpha_exchange.users(id) on delete cascade,
  event text not null,
  recipient_email text,
  request_body text,
  idempotency_key text not null unique,
  request_id text,
  required_trade_statuses text[],
  status text not null default 'pending' check (status in ('pending','processing','sent','failed','suppressed')),
  attempts integer not null default 0,
  available_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '23 hours'),
  lease_token text,
  lease_until timestamptz,
  last_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists alpha_exchange.marketplace_email_gate (
  singleton boolean primary key default true check (singleton),
  available_at timestamptz not null default now()
);
insert into alpha_exchange.marketplace_email_gate(singleton) values (true) on conflict do nothing;
alter table alpha_exchange.marketplace_email_outbox enable row level security;
alter table alpha_exchange.marketplace_email_gate enable row level security;
revoke all on alpha_exchange.marketplace_email_outbox, alpha_exchange.marketplace_email_gate from public;
create index if not exists idx_marketplace_email_due on alpha_exchange.marketplace_email_outbox (available_at, created_at)
  where status in ('pending', 'processing');
`;

const schemaReady = new WeakMap<Pool, Promise<void>>();
async function ensureSchema(pool: Pool) {
  let ready = schemaReady.get(pool);
  if (!ready) {
    ready = (async () => {
      const result = await pool.query("select to_regclass('alpha_exchange.idx_marketplace_email_due') as ready");
      if (result.rows[0]?.ready) {
        // Schema-only restores include the index but not the singleton row.
        // Seed it once per pool without shortening an existing provider cooldown.
        await pool.query("insert into alpha_exchange.marketplace_email_gate(singleton) values (true) on conflict do nothing");
        return;
      }
      const client = await pool.connect();
      let destroy = false;

      try {
        await client.query("begin");
        await client.query("select pg_advisory_xact_lock(61422919)");
        await client.query(MARKETPLACE_EMAIL_OUTBOX_SCHEMA);
        await client.query("commit");
      } catch (error) {
        destroy = await rollbackFailedTransaction(client, error);
        throw error;
      } finally {
        client.release(destroy);
      }
    })().catch((error) => { schemaReady.delete(pool); throw error; });
    schemaReady.set(pool, ready);
  }
  await ready;
}

type Job = {
  id: string; event: string; recipient_id: string; recipient_email: string; request_body: string;
  idempotency_key: string; request_id: string | null; required_trade_statuses: string[] | null; attempts: number; lease_token: string;
};

export async function prepareMarketplaceEmailOutbox() {
  const pool = getRuntimePostgresPool();
  if (!pool) throw new Error("Durable email storage is unavailable.");
  await ensureSchema(pool);
  return pool;
}

async function claim(pool: Pool, id?: string): Promise<{ job?: Job; waitMs?: number }> {
  const client = await pool.connect();
  let destroy = false;

  try {
    await client.query("begin");
    // A transaction-pooler-safe row lock serializes sends across all instances.
    const gate = await client.query<{ wait_ms: number }>(
      `select greatest(0, extract(epoch from (available_at - clock_timestamp())) * 1000)::int as wait_ms
       from alpha_exchange.marketplace_email_gate where singleton = true for update`,
    );
    if (!gate.rows[0]) throw new Error("Email delivery gate is unavailable.");
    if (gate.rows[0].wait_ms > 0) {
      await client.query("commit");
      return { waitMs: gate.rows[0].wait_ms };
    }
    const jobs = await client.query<Job>(
      `with candidate as (
         select id from alpha_exchange.marketplace_email_outbox
         where ($1::text is null or id = $1) and available_at <= now() and expires_at > now() and attempts < 32
           and (status = 'pending' or (status = 'processing' and lease_until < now()))
         order by case when event in ('new_listing_published','economic_news_released') then 1 else 0 end, created_at
         limit 1 for update skip locked
       )
       update alpha_exchange.marketplace_email_outbox job
       set status = 'processing', attempts = attempts + 1, lease_token = $2,
           lease_until = now() + interval '60 seconds', updated_at = now()
       from candidate where job.id = candidate.id returning job.*`,
      [id ?? null, randomUUID()],
    );
    if (jobs.rows[0]) await client.query(
      "update alpha_exchange.marketplace_email_gate set available_at = clock_timestamp() + interval '1100 milliseconds' where singleton = true",
    );
    await client.query("commit");
    return { job: jobs.rows[0] };
  } catch (error) {
    destroy = await rollbackFailedTransaction(client, error);
    throw error;
  } finally {
    client.release(destroy);
  }
}

async function finish(pool: Pool, job: Job, status: "sent" | "failed" | "suppressed" | "pending", reason: string, delayMs = 0, providerReceiptId?: string) {
  const result = await pool.query(
    `update alpha_exchange.marketplace_email_outbox
     set status = $3, last_reason = $4, available_at = now() + $5::double precision * interval '1 millisecond',
         request_body = case when $3 = 'pending' then request_body else null end,
         recipient_email = case when $3 = 'pending' then recipient_email else null end,
         lease_token = null, lease_until = null, updated_at = now()
     where id = $1 and lease_token = $2 and status = 'processing' returning id`,
    [job.id, job.lease_token, status, reason, delayMs],
  );
  if (result.rowCount === 1) logEvent(status === "failed" ? "error" : "info", {
    event: "marketplace_email_outbox", resourceId: job.id,
    outcome: status === "failed" ? "failed" : "success", reason,
    metadata: { status, emailEvent: job.event, attempts: job.attempts, ...(providerReceiptId ? { providerReceiptId } : {}) },
  });
}

const tradeMessagesSql = `jsonb_array_elements(
  case when jsonb_typeof(trade.payload->'messages') = 'array'
       then trade.payload->'messages' else '[]'::jsonb end) as msg`;

// Disputes pause settlement without changing the purchase request's stage.
const noOpenTradeDisputeSql = `not exists (
  select 1 from alpha_exchange.disputes dispute
  where dispute.purchase_request_id = trade.id and dispute.status = 'open'
)`;

async function attempt(pool: Pool, job: Job, send: MarketplaceEmailTransport) {
  // Resolve current account state on every attempt. Never send a stored message
  // to an address that is no longer attached to the original account.
  const boundEvent = isLifecycleTradeEmail(job.event) || job.event === "trade_terms_updated" ? job.event : undefined;
  let recipientCondition = "";
  if (isLifecycleTradeEmail(job.event)) {
    recipientCondition = `and job.idempotency_key = 'trade-lifecycle:' || trade.id || ':' || job.event || ':' || job.recipient_id`;
    if (job.event === "trade_completed") {
      // The original, frozen receipt predates the correction.
      recipientCondition += " and nullif(trade.payload->>'completedTradeCorrectionId', '') is null";
    }
  } else if (job.event === "trade_room_poke") {
    recipientCondition = `and job.recipient_id in (trade.buyer_id, trade.seller_id)
      and exists (
        select 1 from ${tradeMessagesSql}
        where job.idempotency_key = 'trade-room-poke:' || (msg->>'id') || ':' || job.recipient_id
          and msg->>'kind' = 'system' and msg->>'purchaseRequestId' = trade.id
          and msg->>'senderUserId' in (trade.buyer_id, trade.seller_id)
          and msg->>'senderUserId' <> job.recipient_id
          and not (coalesce(msg->'readByUserIds', '[]'::jsonb) ? job.recipient_id)
      )`;
  } else if (job.event === "trade_action_reminder") {
    recipientCondition = "and job.recipient_id in (trade.buyer_id, trade.seller_id)";
  } else if (job.event === "trade_room_message") {
    // The routes reserve one email for the recipient's burst. Once the full
    // window ends, check every incoming message it covers, even if the first
    // one was read. A retry may find that the whole burst has since been read.
    recipientCondition = `and job.recipient_id in (trade.buyer_id, trade.seller_id)
      and exists (
        with room_messages as (
          select msg from ${tradeMessagesSql}
          where coalesce(msg->>'kind', 'user') = 'user'
            and msg->>'credentialKind' is null and msg->>'confidential' is distinct from 'true'
            and coalesce(msg->>'purchaseRequestId', trade.id) = trade.id
        )
        select 1 from room_messages anchor, room_messages incoming
        where job.idempotency_key = 'trade-room-message:' || (anchor.msg->>'id') || ':' || job.recipient_id
          and anchor.msg->>'senderUserId' <> job.recipient_id
          and incoming.msg->>'senderUserId' <> job.recipient_id
          and not (coalesce(incoming.msg->'readByUserIds', '[]'::jsonb) ? job.recipient_id)
          and (incoming.msg->>'id' = anchor.msg->>'id' or (
            incoming.msg->>'createdAt' >= anchor.msg->>'createdAt'
            and incoming.msg->>'createdAt' < to_char((job.created_at + interval '${TRADE_ROOM_MESSAGE_EMAIL_BURST_WINDOW_MS} milliseconds')
              at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')))
      )`;
  } else if (job.event === "trade_terms_updated") {
    // Bind the frozen email to the currently effective proposal, its decision,
    // and the counterparty who should act on it.
    recipientCondition = `and account.payload->>'emailVerified' = 'true'
      and job.idempotency_key = 'trade-terms:' || trade.id || ':' || (trade.payload->'termsProposal'->>'id')
        || ':' || (trade.payload->'termsProposal'->>'status') || ':' || job.recipient_id
      and job.recipient_id = case trade.payload->'termsProposal'->>'status'
        when 'pending' then trade.buyer_id when 'withdrawn' then trade.buyer_id
        when 'accepted' then trade.seller_id when 'declined' then trade.seller_id end`;
  }
  if (boundEvent && !["trade_rejected", "trade_completed", "trade_cancelled"].includes(boundEvent)) {
    recipientCondition += ` and ${noOpenTradeDisputeSql}`;
  }
  // Recoveries use the canonical columns. Fetch only the facts needed for
  // routing, never payment credentials, messages or the full trade payload.
  const needsTrade = Boolean(boundEvent || recipientCondition || job.required_trade_statuses);
  const projection = boundEvent ? `trade.buyer_id as "buyerId", trade.seller_id as "sellerId",
    trade.status as stage, trade.payload->>'paymentMethod' as "paymentMethod",
    trade.payload->'timeline' @> '[{"type":"buyer_confirmed_funds"}]'::jsonb as "buyerConfirmedFunds",
    trade.payload->>'sensitivePaymentKind' = 'cardless_code' as "hasWithdrawalCode",
    trade.payload->'termsProposal'->>'status' as "proposalStatus",
    trade.payload->'termsProposal'->>'kind' = 'amount_correction'
      and jsonb_typeof(trade.payload->'termsProposal'->'partialDelivery') = 'object' as "hasPartialDelivery"` : "true as eligible";
  const eligibility = await pool.query<CurrentTradeEmailContext>(
    `select ${projection}
       from alpha_exchange.marketplace_email_outbox job
       join alpha_exchange.users account on account.id = job.recipient_id
       ${needsTrade ? "join alpha_exchange.purchase_requests trade on trade.id = job.request_id and trade.status = any(job.required_trade_statuses)" : ""}
       where job.id = $1 and job.lease_token = $2 and job.status = 'processing'
         and lower(account.email) = lower(job.recipient_email)
         and coalesce(account.payload->>'disabled', 'false') <> 'true'
         ${recipientCondition}`, [job.id, job.lease_token],
  );
  const row = eligibility.rows[0];
  if (!row || (boundEvent && !currentTradeEmailMatches(row, boundEvent, job.recipient_id, job.required_trade_statuses))) {
    await finish(pool, job, "suppressed", "recipient_no_longer_eligible");
    return "suppressed" as const;
  }
  if (job.event === "trade_action_reminder") {
    // Recompute the decision from its current stage and persisted claim. Read
    // just the fields the planner needs, excluding chat and financial details.
    const current = await pool.query<{ request: import("@/types/alpha-exchange").PurchaseRequest }>(
      `select jsonb_build_object('id', trade.id, 'status', trade.status, 'buyerId', trade.buyer_id, 'sellerId', trade.seller_id,
         'actionReminderState', payload->'actionReminderState', 'termsProposal', payload->'termsProposal',
         'createdAt', payload->'createdAt', 'updatedAt', payload->'updatedAt', 'tradeCreatedAt', payload->'tradeCreatedAt',
         'paymentSentAt', payload->'paymentSentAt', 'fundsReceivedAt', payload->'fundsReceivedAt',
         'usdtReleaseStartedAt', payload->'usdtReleaseStartedAt', 'usdtSentAt', payload->'usdtSentAt',
         'timedOutAt', payload->'timedOutAt', 'closedAt', payload->'closedAt', 'completedAt', payload->'completedAt',
         'timeline', payload->'timeline', 'paymentMethod', payload->'paymentMethod') as request
       from alpha_exchange.purchase_requests trade where trade.id = $1
         and ${noOpenTradeDisputeSql}`, [job.request_id],
    );
    if (!current.rows[0] || !isCurrentTradeActionReminderEmail(current.rows[0].request, job.recipient_id, job.idempotency_key)) {
      await finish(pool, job, "suppressed", "trade_action_no_longer_current");
      return "suppressed" as const;
    }
  }
  if (job.event === "usdt_demand_published" || job.event === "usdt_demand_response") {
    const { canDeliverDemandEmail } = await import("./usdt-demand-email");
    if (!await canDeliverDemandEmail(job.recipient_id, job.recipient_email, job.idempotency_key, job.event)) {
      await finish(pool, job, "suppressed", "demand_no_longer_eligible");
      return "suppressed" as const;
    }
  }
  const prepared = { event: job.event, recipientEmail: job.recipient_email,
    body: job.request_body, idempotencyKey: job.idempotency_key };
  const previewFailure = previewPreparedEmailFailure(prepared);
  if (previewFailure && !previewFailure.retryable) {
    await finish(pool, job, "suppressed", previewFailure.reason);
    return "suppressed" as const;
  }
  const result: EmailProviderResult = previewFailure ?? await send(prepared);
  if (result.ok) {
    await finish(pool, job, "sent", "provider_accepted", 0, result.providerReceiptId);
    return "sent" as const;
  }
  const retryable = result.retryable !== false || result.quotaExceeded
    || [401, 403].includes(result.providerStatus ?? 0) || result.reason === "resend_not_configured";
  const delay = Math.max(
    Math.min(3_600_000, 30_000 * 2 ** Math.min(job.attempts - 1, 7)),
    Math.min(86_400_000, result.retryAfterMs ?? 0),
    result.quotaExceeded ? 3_600_000 : 0,
    [401, 403].includes(result.providerStatus ?? 0) ? 900_000 : 0,
  );
  if (result.providerStatus === 429 || (result.retryAfterMs ?? 0) > 0 || result.quotaExceeded) {
    await pool.query(
      `update alpha_exchange.marketplace_email_gate
       set available_at = greatest(available_at, clock_timestamp() + $1::double precision * interval '1 millisecond')
       where singleton = true`, [delay],
    );
  }
  const status = retryable && job.attempts < 32 ? "pending" : "failed";
  await finish(pool, job, status, result.reason, delay);
  return status;
}

export async function enqueueMarketplaceEmail(email: PreparedMarketplaceEmail, send: MarketplaceEmailTransport) {
  const previewFailure = previewPreparedEmailFailure(email);
  if (previewFailure) return { ok: false as const,
    reason: previewFailure.retryable ? previewFailure.reason : "email_delivery_terminal" };
  try {
    const pool = getRuntimePostgresPool();
    // Explicit local/test runtimes preserve the existing transport test seam.
    if (!pool && !isProductionSecurityRuntime()) return null;
    if (!pool) throw new Error("Durable email storage is unavailable.");
    await ensureSchema(pool);
    const inserted = await pool.query<{ id: string; status: string }>(
      `insert into alpha_exchange.marketplace_email_outbox
         (id, recipient_id, event, recipient_email, request_body, idempotency_key, request_id, required_trade_statuses, available_at)
       select $1, id, $2, email, $3, $4, $6, $7::text[],
         case when $2 = 'trade_room_message' then now() + interval '${TRADE_ROOM_MESSAGE_EMAIL_BURST_WINDOW_MS} milliseconds' else now() end
       from alpha_exchange.users
       where lower(email) = lower($5) and coalesce(payload->>'disabled', 'false') <> 'true'
         and ($8::text is null or id = $8)
       order by id limit 1 on conflict (idempotency_key) do nothing returning id, status`,
      [randomUUID(), email.event, email.body, email.idempotencyKey, email.recipientEmail, email.requestId ?? null, email.requiredTradeStatuses ?? null, email.recipientId ?? null],
    );
    const existing = inserted.rows[0] ?? (await pool.query<{ id: string; status: string }>(
      "select id, status from alpha_exchange.marketplace_email_outbox where idempotency_key = $1", [email.idempotencyKey],
    )).rows[0];
    if (!existing) return { ok: false as const, reason: "email_recipient_unavailable" };
    if (existing.status === "failed" || existing.status === "suppressed") {
      return { ok: false as const, reason: "email_delivery_terminal" };
    }
    // Persist before any provider request. A killed function leaves a leased
    // job that the scheduler can reclaim with the identical provider request.
    if (existing.status !== "sent") {
      const { job } = await claim(pool, existing.id);
      if (job) {
        try {
          const outcome = await attempt(pool, job, send);
          if (outcome === "failed" || outcome === "suppressed") {
            return { ok: false as const, reason: "email_delivery_terminal" };
          }
        } catch {
          logEvent("error", { event: "marketplace_email_outbox", resourceId: existing.id,
            outcome: "failed", reason: "attempt_interrupted_retry_preserved" });
        }
      }
    }
    return { ok: true as const, queued: true as const };
  } catch {
    // Do not silently bypass durability when the database is unavailable.
    logEvent("error", { event: "marketplace_email_outbox", outcome: "failed", reason: "email_storage_unavailable" });
    return { ok: false as const, reason: "email_storage_unavailable" };
  }
}

export async function runMarketplaceEmailSweep(send: MarketplaceEmailTransport) {
  const pool = getRuntimePostgresPool();
  if (!pool) throw new Error("Durable email storage is unavailable.");
  await ensureSchema(pool);
  // Retain deduplication records; erase message content after delivery/expiry.
  const expired = await pool.query(
    `update alpha_exchange.marketplace_email_outbox set status = 'failed', last_reason = 'retry_window_expired',
       request_body = null, recipient_email = null, lease_token = null, lease_until = null, updated_at = now()
     where status in ('pending','processing') and (expires_at <= now() or attempts >= 32)
       and (status <> 'processing' or lease_until < now()) returning id`,
  );
  if (expired.rowCount) logEvent("error", { event: "marketplace_email_outbox", outcome: "failed",
    reason: "retry_window_expired", metadata: { count: expired.rowCount } });
  const summary = { sent: 0, pending: 0, failed: expired.rowCount ?? 0, suppressed: 0 };
  const deadline = Date.now() + 45_000;
  for (let work = 0; work < 40 && Date.now() < deadline;) {
    const { job, waitMs } = await claim(pool);
    if (!job) {
      if (waitMs && waitMs <= 1_200 && Date.now() + waitMs < deadline) {
        await new Promise((resolve) => setTimeout(resolve, waitMs));
        continue;
      }
      break;
    }
    work += 1;
    let outcome: Awaited<ReturnType<typeof attempt>>;
    try {
      outcome = await attempt(pool, job, send);
    } catch {
      // A temporary eligibility/provider failure belongs to this job. Keep
      // its frozen body/key for recovery and continue unrelated deliveries.
      // A storage failure here still rejects the sweep for operator visibility.
      await finish(pool, job, "pending", "attempt_interrupted_retry_preserved", 30_000);
      logEvent("error", { event: "marketplace_email_outbox", resourceId: job.id,
        outcome: "failed", reason: "attempt_interrupted_retry_preserved" });
      outcome = "pending";
    }
    summary[outcome] += 1;
  }
  const counts = await pool.query<{ pending: number; failed: number }>(
    `select count(*) filter (where status in ('pending','processing'))::int as pending,
       count(*) filter (where status = 'failed')::int as failed from alpha_exchange.marketplace_email_outbox`,
  );
  return { ...summary, backlog: counts.rows[0]?.pending ?? 0, failedTotal: counts.rows[0]?.failed ?? 0 };
}
