// @vitest-environment node
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { Pool } from "pg";
import { readdir, readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { AlphaExchangeRepository } from "./alpha-exchange-repository";
import { input, seed } from "@/test/completed-trade-correction-fixture";
import { CorrectionAccessError, CorrectionConflictError } from "./completed-trade-correction-errors";

// Opt in only with a fresh, isolated CI database. Never truncate or drop an existing schema.
const url = process.env.ALPHA_CORRECTION_TEST_DATABASE_URL;
let pool: Pool;
let repository: AlphaExchangeRepository;
beforeAll(async () => {
  if (!url) return;
  const target = new URL(url);
  if (!["postgres:", "postgresql:"].includes(target.protocol) || target.hostname !== "127.0.0.1" || target.username !== "postgres"
    || target.pathname !== "/alpha_exchange_ci" || target.search || target.hash) throw Error("An isolated loopback correction CI database is required.");
  pool = new Pool({ connectionString: url, max: 6 });
  if ((await pool.query("select to_regnamespace('alpha_exchange') as schema")).rows[0].schema !== null) throw Error("Use a fresh correction CI database.");
  repository = new AlphaExchangeRepository(pool);
  await repository.ensureReady();
  const baseline = await repository.loadSnapshot();
  const fixture = seed();
  for (const user of fixture.users) Object.assign(user, {availabilityStatus:"available",onlineStatus:"offline",updatedAt:user.createdAt});
  // Independent historical invoices exercise both closing a payable and correcting a settled receipt.
  for (const suffix of ["paid","waive"]) {
    const source = seed();
    const trade = source.purchaseRequests[0]!, fee = source.commissionRecords[0]!, listing = source.marketplaceListings[0]!;
    trade.id += suffix; trade.tradeId += suffix; trade.listingId += suffix;
    trade.completionReceipt = { ...trade.completionReceipt!, receiptNumber: "ATR-" + trade.id };
    fee.id += suffix; fee.tradeId = trade.tradeId; fee.purchaseRequestId = trade.id; fee.listingId = trade.listingId;
    fee.paymentExpectedAmount = suffix === "paid" ? 200.000006 : 200.000007;
    if (suffix === "paid") Object.assign(fee,{paymentStatus:"paid",paidAt:trade.completedAt,paymentVerificationStatus:"verified",
      paymentNetwork:"ERC20",paymentSignature:"0x" + "6".repeat(64)});
    listing.id = trade.listingId;
    fixture.purchaseRequests.push(trade); fixture.commissionRecords.push(fee); fixture.marketplaceListings.push(listing);
  }
  await repository.saveSnapshot(Object.assign(baseline, fixture), {
    selectedTables: ["users","listings","purchase_requests","trades","commissions","audit_logs","notifications","trust_snapshots"],
  });
  const dir = "supabase/migrations";
  const files = (await readdir(dir)).sort();
  const prefixes = ["20260925154330","20260925163055","20261003200429","20261004220600","20261006212854","20261011145639",
    "20261011205852","20261016130658","20261017211725","20261017212857","20261127000100","20261127020000","20261127020100",
    "20261127025900","20261127030000","20261127162507","20261127164930","20261127175130","20261127232844","20261128005743",
    "20261128072638","20261129213236"];
  for (const prefix of prefixes) {
    const file = files.find(item => item.startsWith(prefix + "_"));
    if (!file) throw Error("Missing commission migration " + prefix);
    await pool.query(await readFile(dir + "/" + file, "utf8"));
  }
  // Match production's active owner-wallet rails before issuing a new supplemental invoice.
  await pool.query("update alpha_exchange.commission_recipient_policy set retired_at=now()-interval '1 minute'");
  await pool.query("update alpha_exchange.commission_evm_rail_policy set enabled_at=now()-interval '1 minute'");
}, 60_000);
afterAll(async () => { await pool?.end(); });

it.skipIf(!url)("serializes owner commands with payment issuance, rolls back a late failure, and replays exactly once in PostgreSQL", async () => {
  const operation = { ...input, operationId: randomUUID() };
  const staleSnapshot = await repository.loadSnapshot();
  const previousRevision = await repository.loadTradeRoomRevision([operation.requestId]);
  expect(previousRevision).toBeTruthy();
  await expect(repository.correctCompletedTrade({...operation,actorUserId:"admin"})).rejects.toBeInstanceOf(CorrectionAccessError);
  const previewBeforeReservation = await repository.correctCompletedTrade(operation);
  // A retired unrelated checkout can retain a physical allocation after its JSON journal is gone.
  await pool.query(`insert into alpha_exchange.commission_checkouts (checkout_id,seller_id,expected_micros,created_at,payload)
    values('historical-reference','seller',107800001,now(),'{"commissions":[]}'::jsonb);
    insert into alpha_exchange.commission_checkout_amount_reservations (amount_micros,checkout_id,created_at)
    values (107800001,'historical-reference',now())`);
  await expect(repository.correctCompletedTrade(operation,previewBeforeReservation.previewHash)).rejects.toBeInstanceOf(CorrectionConflictError);
  const preview = await repository.correctCompletedTrade(operation);
  expect(preview.preview.after).toMatchObject({usdtAmount:"5390",commissionUsdt:"107.8",listingAvailableUsdt:"19610"});
  const before = await pool.query("select version from alpha_exchange.runtime_meta");
  expect((await pool.query("select payload->>'usdtAmount' amount from alpha_exchange.purchase_requests where id=$1", [input.requestId])).rows[0].amount).toBe("10000");
  await pool.query(`create function alpha_exchange.reject_test_correction() returns trigger language plpgsql as $$
    begin raise exception 'induced integration failure'; end $$;
    create trigger reject_test_correction before update on alpha_exchange.trades for each row execute function alpha_exchange.reject_test_correction()`);
  await expect(repository.correctCompletedTrade(operation,preview.previewHash)).rejects.toThrow("induced integration failure");
  await pool.query("drop trigger reject_test_correction on alpha_exchange.trades");
  expect((await pool.query("select version from alpha_exchange.runtime_meta")).rows).toEqual(before.rows);
  expect((await pool.query("select payload->>'commissionAmount' due from alpha_exchange.commissions where id='fee'")).rows[0].due).toBe("200");

  const other = { ...operation,operationId:randomUUID(),usdtAmount:"5500" };
  const otherPreview = await repository.correctCompletedTrade(other);
  const delivered = vi.fn(() => { throw Error("simulated failed subscriber"); });
  const [a,b] = await Promise.all([repository.correctCompletedTrade(operation,preview.previewHash,delivered),repository.correctCompletedTrade(operation,preview.previewHash,delivered)]);
  expect(delivered).toHaveBeenCalledTimes(1);
  const pollingReader = new AlphaExchangeRepository(pool);
  const updatedRevision = await pollingReader.loadTradeRoomRevision([operation.requestId]);
  expect(updatedRevision).toMatchObject({id:operation.requestId,buyerId:"buyer",sellerId:"seller"});
  expect(updatedRevision?.updatedAt).not.toBe(previousRevision?.updatedAt);
  expect([a.replayed,b.replayed].sort()).toEqual([false,true]);
  await expect(repository.correctCompletedTrade(other,otherPreview.previewHash)).rejects.toBeInstanceOf(CorrectionConflictError);
  await expect(repository.saveSnapshot(staleSnapshot,{selectedTables:["listings","commissions"]})).rejects.toThrow(/corrected|reload/i);
  const current = await repository.loadSnapshot();
  const stamp = new Date().toISOString();
  current.betaFeedback.push({id:"feedback-after-correction",userId:"seller",category:"suggestion",message:"Add languages",
    status:"new",createdAt:stamp,updatedAt:stamp});
  await repository.saveSnapshot(current, {selectedTables:["beta_feedback"]});
  expect((await pool.query("select id from alpha_exchange.beta_feedback where id='feedback-after-correction'")).rowCount).toBe(1);
  expect((await pool.query("select payload->>'paymentExpectedAmount' expected from alpha_exchange.commissions where id='fee'")).rows[0].expected).toBe("107.800002");
  const checks=await pool.query(`select p.payload->>'usdtAmount' sale,p.payload->>'fiatAmount' total,p.payload->'completionReceipt'->>'buyerFeeUsdt' buyer,
    c.payload->>'sellerFeeAmount' seller,c.payload->>'commissionAmount' fee,l.payload->>'availableAmount' stock,
    t.payload->'timeline'=p.payload->'timeline' history, p.payload?'sellerBuyerReview' review,
    (select count(*)::int from alpha_exchange.audit_logs where id=$1) audits,
    (select count(*)::int from alpha_exchange.notifications where payload->>'eventKey' like $2) notices
    from alpha_exchange.purchase_requests p join alpha_exchange.commissions c on c.purchase_request_id=p.id
    join alpha_exchange.trades t on t.purchase_request_id=p.id join alpha_exchange.listings l on l.id=p.listing_id where p.id=$3`,
    ["audit-trade-correction-"+operation.operationId,"trade-correction:"+operation.operationId+":%",operation.requestId]);
  expect(checks.rows[0]).toEqual({sale:"5390",total:"18999.21",buyer:"53.9",seller:"53.9",fee:"107.8",stock:"19610",history:true,review:true,audits:1,notices:2});

  const update = {...operation,operationId:randomUUID(),usdtAmount:"5000"};
  const next=await repository.correctCompletedTrade(update);
  const checkout = await pool.connect();
  try {
    await checkout.query("begin");
    await checkout.query("select pg_advisory_xact_lock(61422917)");
    // The durable issuance registry is authoritative even when its optional journal is absent.
    await checkout.query(`insert into alpha_exchange.commission_checkouts (checkout_id,seller_id,expected_micros,created_at,payload)
      values('test-issued','seller',107800040,now(),'{"commissions":[{"id":"fee"}]}'::jsonb)`);
    const checking = repository.correctCompletedTrade(update,next.previewHash).then(() => null, (error: unknown) => error);
    await vi.waitFor(async () => {
      const locks=await checkout.query("select count(*)::int as waiting from pg_locks where locktype='advisory' and not granted and objid=61422917");
      expect(locks.rows[0].waiting).toBeGreaterThan(0);
    });
    await checkout.query("commit");
    expect(await checking).toBeInstanceOf(CorrectionConflictError);
    expect((await pool.query("select payload->>'commissionAmount' due from alpha_exchange.commissions where id='fee'")).rows[0].due).toBe("107.8");
  } finally { await checkout.query("rollback"); checkout.release(); }
},30_000);

it.skipIf(!url)("waives a zero obligation and reconciles a settled transfer without modifying its original receipt", async () => {
  const fix = async (command: typeof input) => {
    const quote = await repository.correctCompletedTrade(command);
    return repository.correctCompletedTrade(command,quote.previewHash);
  };
  const zero = {mode:"fixed" as const,value:"0"};
  const waived = await fix({...input,operationId:randomUUID(),requestId:"trade-onewaive",buyerFee:zero,sellerFee:zero});
  expect(waived.preview.outstandingUsdt).toBe("0");
  expect((await pool.query("select payment_status from alpha_exchange.commissions where id='feewaive'")).rows[0].payment_status).toBe("waived");
  const receipt = () => pool.query("select payload from alpha_exchange.commissions where id='feepaid'");
  const original = (await receipt()).rows;
  const credit = await fix({...input,operationId:randomUUID(),requestId:"trade-onepaid"});
  expect(credit.preview.creditUsdt).toBe("92.2");
  expect((await receipt()).rows).toEqual(original);
  const added = await fix({...input,operationId:randomUUID(),requestId:"trade-onepaid",sellerFee:{mode:"fixed",value:"200"},buyerFee:{mode:"fixed",value:"100"}});
  expect(added.preview).toMatchObject({creditUsdt:"0",outstandingUsdt:"100"});
  expect((await receipt()).rows).toEqual(original);
  expect((await pool.query(`select payload->>'commissionAmount' due,payment_status from alpha_exchange.commissions
    where payload->>'correctionForRequestId'='trade-onepaid'`)).rows).toEqual([{due:"100",payment_status:"pending"}]);
},30_000);
