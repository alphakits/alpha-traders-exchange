// @vitest-environment node
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it } from "vitest";

let db: PGlite;
let review: string;
beforeAll(async () => {
  db = await PGlite.create();
  review = await readFile("docs/sql/exchange-recovery-review.sql", "utf8");
  await db.exec(await readFile("supabase/migrations/20260720160000_alpha_exchange_runtime.sql", "utf8"));
}, 30_000);
afterAll(async () => { await db.close(); });

async function readReview() {
  const rows = (await db.exec(review)).flatMap(result => result.rows);
  const find = (key: string) => rows.find(row => row.review_ref === createHash("sha256").update(key).digest("hex"));
  return { rows, find };
}

it("rejects a missing or reversed observation window rather than reporting a clean review", async () => {
  await expect(db.exec(review)).rejects.toThrow(/last_good_utc/);
  await db.exec(`rollback; set alpha_review.last_good_utc = '2026-03-01T00:00:00Z';
    set alpha_review.recovered_utc = '2026-02-01T00:00:00Z'`);
  await expect(db.exec(review)).rejects.toThrow(/Invalid recovery review/);
  await db.exec("rollback");
});

it("reviews prior open trades, later events and receipt conflicts without changing rows or exposing payloads", async () => {
  await db.exec(`
    set alpha_review.last_good_utc = '2026-01-03T00:00:00Z';
    set alpha_review.recovered_utc = '2026-01-05T00:00:00Z';
    insert into alpha_exchange.users values
      ('seller','private@example.test','approved_seller','approved','available','online',now(),now(),0,'{}');
    insert into alpha_exchange.listings (id,seller_id,status,active_trade_request_id,created_at,updated_at,sort_index,payload) values
      ('shared','seller','in_trade','older','2026-01-01','2026-01-01',0,'{}'),
      ('orphan','seller','matched','missing','2026-01-01','2026-01-01',1,'{}');
    insert into alpha_exchange.purchase_requests (id,listing_id,seller_id,buyer_id,status,created_at,updated_at,sort_index,payload)
      select id,'shared','seller','buyer',status,'2026-01-01',updated::timestamptz,0,
        jsonb_build_object('status',status,'messages','private-chat')
      from (values ('older','payment_sent','2026-01-01'),('second','accepted','2026-01-04'),
        ('late','usdt_sent','2026-01-06'),('incomplete','review_open','2026-01-04'),
        ('old-closed','cancelled','2026-01-01')) x(id,status,updated);
    insert into alpha_exchange.audit_logs (id,action,actor_user_id,created_at,sort_index,payload)
      values ('entry','commission_recorded','seller','2026-01-01',0,
        '{"newValue":{"kind":"commission_checkout_issued_v1","checkout":{"id":"waiting"}}}');
  `);
  const signature = "a".repeat(64);
  for (const [id, network, hash, batch] of [
    ["batch-a", "TRC20", signature, "one"], ["batch-b", "TRC20", signature, "one"],
    ["unrelated-a", "TRC20", "b".repeat(64), ""], ["unrelated-b", "TRC20", "0x" + "B".repeat(64), ""],
    ["evm-a", "BEP20", "c".repeat(64), "two"], ["evm-b", "ERC20", "c".repeat(64), "three"],
  ]) {
    const chain = network === "ERC20" ? 1 : network === "BEP20" ? 56 : null;
    await db.query(`insert into alpha_exchange.commissions
      (id,purchase_request_id,listing_id,seller_id,buyer_id,payment_status,created_at,updated_at,sort_index,payload)
      values ($1,'incomplete','shared','seller','buyer','paid','2026-01-04','2026-01-04',0,$2)`, [id, {
      paymentNetwork: network, paymentSignature: hash,
      checkoutPolicy: chain ? { version: 3, id: "owner_wallet_usdt_v3" } : undefined,
      paymentBatchSettlement: batch ? { batchId: batch, signatureKey: chain ? `evm:${chain}:${hash}` : hash } : undefined,
      correctionForRequestId: id !== "batch-a" ? "incomplete" : undefined,
    }]);
  }
  const snapshot = () => db.query(`select
    (select json_agg(r order by id) from alpha_exchange.purchase_requests r) as requests,
    (select json_agg(c order by id) from alpha_exchange.commissions c) as fees,
    (select json_agg(l order by id) from alpha_exchange.listings l) as listings,
    (select json_agg(a order by id) from alpha_exchange.audit_logs a) as journal`);
  const before = await snapshot();
  const { rows, find } = await readReview();
  expect(await snapshot()).toEqual(before);
  expect(find("request:older")).toMatchObject({ latest_activity: "pre_existing", flags: ["active_trade", "unresolved_payment_or_evidence"] });
  expect(find("request:second")).toMatchObject({ latest_activity: "observation_window", flags: ["active_trade"] });
  expect(find("request:late")).toMatchObject({ latest_activity: "after_recovery", flags: ["active_trade", "unresolved_payment_or_evidence"] });
  expect(find("request:incomplete")).toMatchObject({ flags: ["check_completion_receipt"] });
  expect(find("request:old-closed")).toBeUndefined();
  expect(find("listing:orphan")).toMatchObject({ flags: ["orphaned_listing_lock"] });
  expect(find("checkout:waiting")).toMatchObject({ flags: ["check_unsettled_intent"] });
  for (const id of ["batch-a", "batch-b", "evm-a", "evm-b"]) expect(find(`commission:${id}`)).toMatchObject({ flags: [] });
  for (const id of ["unrelated-a", "unrelated-b"]) expect(find(`commission:${id}`)).toMatchObject({ flags: ["review_shared_receipt"] });
  expect(JSON.stringify(rows)).not.toMatch(/private|older|shared"|seller|buyer|waiting|TRC20|a{64}/);
});

it("distinguishes reserved demand, missing fee links, uncertain submissions and repeated journal commits", async () => {
  await db.exec(`
    set alpha_review.last_good_utc = '2026-01-03T00:00:00Z';
    set alpha_review.recovered_utc = '2026-01-05T00:00:00Z';
    insert into alpha_exchange.users values
      ('creator','creator@example.test','approved_seller','approved','available','online',now(),now(),0,'{}');
    insert into alpha_exchange.listings (id,seller_id,status,active_trade_request_id,created_at,updated_at,sort_index,payload)
      values ('stock','creator','matched','match',now(),now(),0,'{}');
    insert into alpha_exchange.purchase_requests
      (id,listing_id,seller_id,buyer_id,status,created_at,updated_at,completed_at,sort_index,payload) values
      ('match','stock','creator','user','pending',now(),now(),null,0,'{"status":"pending","usdtDemandId":"reservation"}'),
      ('missing-fee','stock','creator','user','completed',now(),now(),now(),1,
        '{"status":"completed","usdtAmount":"100","fiatAmount":"300","completionReceipt":{"receiptNumber":"test","usdtAmount":"100","fiatAmount":"300"}}');
    insert into alpha_exchange.commissions
      (id,purchase_request_id,listing_id,seller_id,buyer_id,payment_status,created_at,updated_at,sort_index,payload) values
      ('submitted','match','stock','creator','user','overdue',now(),now(),0,
        '{"paymentStatus":"paid","paymentVerificationStatus":"verified"}'),
      ('unverified','match','stock','creator','different-user','paid',now(),now(),1,
        '{"paymentProvider":"crypto_wallet","paymentVerificationStatus":"verified"}');
    insert into alpha_exchange.audit_logs (id,action,actor_user_id,created_at,sort_index,payload) values
      ('approval','commission_recorded','creator',now(),0,'{"newValue":{"kind":"commission_batch_receipt_approval_v1","batch":{"id":"group"}}}'),
      ('commit-a','commission_paid','creator',now(),1,'{"newValue":{"kind":"commission_batch_receipt_settled_v1","batchId":"group"}}'),
      ('commit-b','commission_paid','creator',now(),2,'{"newValue":{"kind":"commission_batch_receipt_settled_v1","batchId":"group"}}'),
      ('incomplete-log','commission_paid','creator',now(),3,'{"newValue":{"kind":"commission_checkout_settled_v1"}}'),
      ('no-issuance','commission_paid','creator',now(),4,'{"newValue":{"kind":"commission_checkout_settled_v1","checkoutId":"unissued"}}');
  `);
  const { find } = await readReview();
  expect(find("listing:stock")).toBeUndefined();
  expect(find("request:match")).toMatchObject({ flags: ["pending_request", "check_original_fee_link"] });
  expect(find("request:missing-fee")).toMatchObject({ flags: ["check_original_fee_link"] });
  expect(find("commission:submitted")).toMatchObject({ flags: ["status_mismatch", "unresolved_submission", "overdue_fee"] });
  expect(find("commission:unverified")).toMatchObject({ flags: ["check_payment_proof", "check_trade_link"] });
  expect(find("batch:group")).toMatchObject({ flags: ["check_repeated_settlement"] });
  expect(find("checkout:unissued")).toMatchObject({ flags: ["check_intent_issuance"] });
  expect(find("journal:incomplete-log")).toMatchObject({ flags: ["check_missing_intent_id"] });
});
