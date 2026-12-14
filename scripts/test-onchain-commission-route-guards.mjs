import { readFile } from "node:fs/promises";
import { strict as assert } from "node:assert";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
try {
  await db.exec(`CREATE SCHEMA alpha_exchange;
    CREATE TABLE alpha_exchange.commissions (id text PRIMARY KEY, payload jsonb);
    CREATE TABLE alpha_exchange.audit_logs (id text PRIMARY KEY, payload jsonb);
    CREATE TABLE alpha_exchange.commission_checkouts (checkout_id text PRIMARY KEY,payload jsonb);
    CREATE TABLE alpha_exchange.commission_batch_receipt_reservations (
      signature_key text PRIMARY KEY, batch_id text, seller_id text, commission_ids text[], checkout_settlement jsonb);`);
  await db.exec(await readFile(new URL("../supabase/migrations/20261127020000_onchain_checkout_recipient_guard.sql", import.meta.url), "utf8"));
  const route = { version: 2, network: "TRC20", recipient: "THZnuY8LcYsxKhY4CXrEeV7qTuzjMy6F49" };
  const fee = { sellerId: "seller", source: "trade", paymentStatus: "pending", onchainRoute: route };
  const legacy = { sellerId: "seller", source: "trade", paymentStatus: "pending" };
  await db.query("INSERT INTO alpha_exchange.commissions VALUES('legacy',$1),('new',$2)",[legacy,fee]);
  const writeFee = (id, value) => db.query("UPDATE alpha_exchange.commissions SET payload=$2 WHERE id=$1",[id,value]);
  const checkout = (ids, storedRoute) => ({ kind: "commission_checkout_issued_v1", checkout: {
    id: "checkout", network: "TRC20", commissions: ids.map(id => ({id})), onchainRoute: storedRoute,
  }});
  const issue = (id, data) => db.query("INSERT INTO alpha_exchange.audit_logs VALUES($1,$2)",[id,{newValue:data}]);
  await assert.rejects(writeFee("legacy",fee), /Cannot change/);
  await assert.rejects(writeFee("new",legacy), /Cannot change/);
  await assert.rejects(db.exec("DELETE FROM alpha_exchange.commissions WHERE id='new'"), /retained/);
  await assert.rejects(issue("old-writer",checkout(["new"])), /preserve each/);
  await assert.rejects(issue("mixed",checkout(["new","legacy"],route)), /preserve each/);
  await issue("legacy-checkout",checkout(["legacy"]));
  await issue("new-checkout",checkout(["new"],route));
  const signature = "d".repeat(64);
  const paid = {...fee, paymentNetwork:"TRC20", paymentStatus:"paid",paymentVerificationStatus:"verified",
    recipientWalletAddress:route.recipient,paymentSignature:signature,paymentBatchSettlement:{batchId:"checkout"}};
  await assert.rejects(writeFee("new",paid), /Missing receipt/);
  const invoice = checkout(["new"],route).checkout;
  await db.query("INSERT INTO alpha_exchange.commission_checkouts VALUES('checkout',$1)",[invoice]);
  await db.transaction(async tx => {
    await tx.query("UPDATE alpha_exchange.commissions SET payload=$1 WHERE id='new'",[paid]);
    await tx.query("INSERT INTO alpha_exchange.commission_batch_receipt_reservations VALUES($1,'checkout','seller',ARRAY['new'],$2)",[signature,{receipt:{signature,network:"TRC20",recipient:route.recipient}}]);
  });
  await assert.rejects(writeFee("new",{...paid,recipientWalletAddress:"wrong"}),/Missing receipt/);
  await writeFee("legacy",{...legacy,paymentStatus:"paid"});
  await db.exec(await readFile(new URL("../supabase/migrations/20261127020100_retire_legacy_commission_instructions.sql", import.meta.url), "utf8"));
  const untouched = await db.query("SELECT retired_at FROM alpha_exchange.commission_recipient_policy WHERE singleton");
  assert.equal(untouched.rows[0].retired_at,null);
  await db.exec("UPDATE alpha_exchange.commission_recipient_policy SET retired_at=clock_timestamp()-interval '1 second' WHERE singleton");
  await assert.rejects(issue("new-legacy-instruction",checkout(["legacy"])),/retired/);
  await assert.rejects(db.exec("UPDATE alpha_exchange.commission_recipient_policy SET retired_at=NULL WHERE singleton"),/Cannot reverse/);
  await assert.rejects(db.exec("DELETE FROM alpha_exchange.commission_recipient_policy"),/Cannot reverse/);
  await issue("postcutover-bound",checkout(["new"],route));
  console.log("Permanent retirement controls, recipient immutability, original and mixed cohorts, old-writer denial, global proof association, deferred commit-order settlement and original legacy behavior passed in isolated PostgreSQL.");
} finally { await db.close(); }
