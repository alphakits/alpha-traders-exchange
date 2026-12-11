import "server-only";
import type { Pool } from "pg";
import { rollbackFailedTransaction } from "@/lib/postgres-transaction";
import type { WhatsAppDeliveryStatusUpdate } from "@/lib/whatsapp-platform";

type Receipt = {
  messageId: string;
  status: WhatsAppDeliveryStatusUpdate["status"] | "accepted";
  occurredAt: string;
  failureCode?: string | null;
  dispatchToken?: string;
};

/** Both the HTTP response and signed receipts take the same per-WAMID lock.
 * Each either binds the attempt and consumes the inbox or commits the receipt
 * for the transaction that learns the association later. */
export async function reconcileMetaReceipt(pool: Pool, receipt: Receipt) {
  const client = await pool.connect();
  let destroy = false;
  try {
    await client.query("begin");
    await client.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [`wa-receipt:${receipt.messageId}`]);
    if (receipt.status !== "accepted") {
      await client.query(
        `insert into alpha_exchange.whatsapp_meta_receipts (provider_message_id, status, occurred_at, failure_code)
         values ($1, $2, $3, $4)
         on conflict (provider_message_id, status) do update set
           occurred_at = least(whatsapp_meta_receipts.occurred_at, excluded.occurred_at)`,
        [receipt.messageId, receipt.status, receipt.occurredAt, receipt.failureCode ?? null],
      );
    }
    // The random dispatch token travels only in Meta's opaque callback field.
    // A WAMID can be bound once, even when the HTTP result arrives second.
    if (receipt.dispatchToken) {
      await client.query(
        `update alpha_exchange.whatsapp_deliveries
         set status = 'accepted', provider_message_id = $1, accepted_at = now(),
             lease_token = null, lease_expires_at = null, last_error_code = null, updated_at = now()
         where status = 'awaiting_receipt' and lease_token = $2 and provider_message_id is null`,
        [receipt.messageId, receipt.dispatchToken],
      );
    }
    const applied = await client.query(
      `with evidence as (
         select min(occurred_at) filter (where status = 'sent') as sent_at,
                min(occurred_at) filter (where status = 'delivered') as delivered_at,
                min(occurred_at) filter (where status = 'read') as read_at,
                min(occurred_at) filter (where status = 'failed') as failed_at,
                max(failure_code) as failure_code
         from alpha_exchange.whatsapp_meta_receipts where provider_message_id = $1
       )
       update alpha_exchange.whatsapp_deliveries d
       set status = case
             when d.status = 'read' or e.read_at is not null then 'read'
             when d.status = 'delivered' or e.delivered_at is not null then 'delivered'
             when d.status = 'failed' or e.failed_at is not null then 'failed'
             when d.status = 'sent' or e.sent_at is not null then 'sent'
             else d.status end,
           sent_at = least(d.sent_at, e.sent_at), delivered_at = least(d.delivered_at, e.delivered_at),
           read_at = least(d.read_at, e.read_at),
           failed_at = case when d.status not in ('delivered','read') and e.delivered_at is null and e.read_at is null
                            then least(d.failed_at, e.failed_at) end,
           last_error_code = case when d.status not in ('delivered','read') and e.delivered_at is null and e.read_at is null
                                  then coalesce(e.failure_code, d.last_error_code) end,
           updated_at = now()
       from evidence e where d.provider_message_id = $1`,
      [receipt.messageId],
    );
    if (applied.rowCount) {
      await client.query("delete from alpha_exchange.whatsapp_meta_receipts where provider_message_id = $1", [receipt.messageId]);
    } else if (receipt.status === "accepted") {
      throw new Error("WhatsApp provider acknowledgement could not be associated with its dispatch.");
    } else {
      // Coexistence and authentication callbacks can continue while trade sending is disabled.
      await client.query(
        `delete from alpha_exchange.whatsapp_meta_receipts where (provider_message_id, status) in (
           select provider_message_id, status from alpha_exchange.whatsapp_meta_receipts
           where received_at < now() - interval '7 days' order by received_at
           limit 100 for update skip locked
         )`,
      );
    }
    await client.query("commit");
    return applied.rowCount ?? 0;
  } catch (error) {
    destroy = await rollbackFailedTransaction(client, error);
    throw error;
  } finally {
    client.release(destroy);
  }
}
