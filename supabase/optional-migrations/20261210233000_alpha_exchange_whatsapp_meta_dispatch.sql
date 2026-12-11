begin;

alter table alpha_exchange.whatsapp_deliveries
  drop constraint if exists whatsapp_deliveries_status_check;
alter table alpha_exchange.whatsapp_deliveries
  add constraint whatsapp_deliveries_status_check check (status in (
    'processing', 'retry_scheduled', 'awaiting_receipt', 'accepted',
    'sent', 'delivered', 'read', 'failed', 'suppressed'
  ));

-- Only in-flight Meta sends have a callback token. Keep it until we obtain a WAMID.
create unique index if not exists whatsapp_meta_dispatch_token
  on alpha_exchange.whatsapp_deliveries (lease_token) where status = 'awaiting_receipt';

-- Coexistence and other flows can generate receipts unrelated to this outbox.
-- Retain only minimal unmatched metadata, with one record per message/status.
create table if not exists alpha_exchange.whatsapp_meta_receipts (
  provider_message_id text not null,
  status text not null check (status in ('sent', 'delivered', 'read', 'failed')),
  occurred_at timestamptz not null,
  failure_code text,
  received_at timestamptz not null default now(),
  primary key (provider_message_id, status)
);
create index if not exists whatsapp_meta_receipts_age on alpha_exchange.whatsapp_meta_receipts (received_at);

commit;
