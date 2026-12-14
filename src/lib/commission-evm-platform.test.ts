// @vitest-environment node
import { afterEach, expect, test, vi } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import type { Pool } from "pg";
import { PGlite } from "@electric-sql/pglite";
import blocks from "../test/fixtures/owner-evm-blocks.json";
import { getAlphaExchangeRepository } from "./alpha-exchange-repository";
import { getCommissionCheckoutRuntime } from "./commission-checkout-runtime";
import { newEvmFeePolicy } from "./commission-evm-policy";
import { evmScope, scanEvmCheckoutNetwork } from "./commission-evm-observer";
import type { EvmObservation, EvmRoute } from "../../packages/evm-commission/evm-commission.mjs";

const connection = vi.hoisted(() => ({pool: null as Pool | null}));
vi.mock("./postgres-runtime", () => ({getRuntimePostgresPool: () => connection.pool}));
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

test("one chain walk catches up over multiple pages and scopes only eligible receipts to each invoice", async () => {
  const blockHash = (n:number) => "0x" + n.toString(16).padStart(64,"0");
  const first: EvmRoute = {version:3,network:"BEP20",chainId:56,decimals:18,
    tokenContract:"0x55d398326f99059ff775485246999027b3197955",recipient:"0x0392a8E26894FA0cF6fAC4E74b8009E3860cf4FF",
    fromBlock:100,fromBlockHash:blockHash(100)};
  const second = {...first,fromBlock:141,fromBlockHash:blockHash(141)};
  const observation = (n:number): EvmObservation => ({...first, signature:blockHash(n), receiptKey:"evm:56:"+blockHash(n).slice(2),
    eventKeys:[],logIndices:[0],blockNumber:n,blockHash:blockHash(n),timestamp:Date.now(),amountMicros:n});
  const coverage = {scope:evmScope(first),throughBlock:240,throughHash:blockHash(240)};
  const page = vi.fn().mockResolvedValueOnce({complete:false,conflict:false,advanced:true,deposits:[]})
    .mockResolvedValueOnce({complete:false,conflict:false,advanced:true,deposits:[]})
    .mockResolvedValueOnce({complete:true,conflict:false,deposits:[120,170].map(n=>({...observation(n),coverage}))});
  const result=await scanEvmCheckoutNetwork({} as Pool,[second,first],Date.now()+60_000,page);
  expect(page).toHaveBeenCalledTimes(3);
  expect(page.mock.calls.every(([,route])=>route === first)).toBe(true);
  expect(result.deposits.map(d=>[d.coverage.scope,d.blockNumber])).toEqual([[evmScope(second),170],[evmScope(first),120],[evmScope(first),170]]);
  const outage=vi.fn().mockResolvedValue({complete:false,conflict:true,deposits:[]});
  expect((await scanEvmCheckoutNetwork({} as Pool,[first],Date.now()+60_000,outage)).deposits).toEqual([]);
  expect(outage).toHaveBeenCalledTimes(1);
});

test("customer issuance, durable discovery, atomic cross-chain receipt attribution and worker restart", async () => {
  const db = new PGlite();
  const sqlErrors: string[] = [];
  async function query(input: string | {text: string; values?: unknown[]}, args?: unknown[]) {
    const sql = typeof input === "string" ? input : input.text;
    const values = typeof input === "string" ? args : input.values;
    try {
      let result;
      try { result = await db.query(sql, values); }
      catch (e) {
        if (values?.length || !(e instanceof Error) || !e.message.includes("multiple commands")) throw e;
        result = (await db.exec(sql)).at(-1);
      }
      return { rows: result?.rows ?? [], rowCount: result?.affectedRows ?? 0 };
    } catch (e) { sqlErrors.push((e as Error).message); throw e; }
  }
  connection.pool = {query, connect: async () => ({query,release(){}})} as unknown as Pool;
  const actualMs = Date.now();
  const start = Math.floor(actualMs/1000)*1000;
  let now = start;
  vi.spyOn(Date,"now").mockImplementation(() => now);
  vi.stubEnv("ALPHA_EXCHANGE_COMMISSION_CHECKOUT_V1", "1");
  vi.stubEnv("NODE_ENV","production");
  const issuedAt = new Date(start-15_000).toISOString();
  const cutover = new Date(start-3_600_000).toISOString();
  const recipient = "0x0392a8E26894FA0cF6fAC4E74b8009E3860cf4FF";
  let head = 100;
  let outage = false;
  const providers = new Set<string>();
  const requests: string[] = [];
  vi.stubGlobal("fetch", async (url: URL, init: RequestInit) => {
    const rpc = JSON.parse(String(init.body));
    const host = url.hostname;
    providers.add(host); requests.push(String(init.body));
    const bsc = host === "bsc-dataseed-public.bnbchain.org" || host === "bsc-rpc.publicnode.com";
    if (!bsc && host !== "ethereum-rpc.publicnode.com" && host !== "rpc.flashbots.net") throw Error("Unexpected provider");
    if (outage && host === "bsc-rpc.publicnode.com") throw Error("Synthetic witness outage");
    const entries = bsc ? blocks.BEP20 : blocks.ERC20;
    let result;
    if (rpc.method === "eth_chainId") result = bsc ? "0x38" : "0x1";
    else {
      const n = rpc.params[0] === "finalized" ? head : Number(rpc.params[0]);
      const row = entries[n-100];
      if (!row) throw Error("Unknown synthetic block " + n);
      if (rpc.method === "eth_getBlockByNumber") result = {...row.block,timestamp:"0x"+(start/1000 + (n===100 ? -1 : 1)).toString(16)};
      else if (rpc.method === "eth_getBlockReceipts") result=row.receipts;
      else throw Error("Unexpected RPC method");
    }
    return Response.json({jsonrpc:"2.0",id:rpc.id,result});
  });
  try {
    const repository = await getAlphaExchangeRepository();
    await repository.ensureReady();
    const migrations = [
      "20260925154330","20260925163055","20261003200429","20261004220600","20261006212854",
      "20261011145639","20261011205852","20261016130658","20261017211725","20261017212857",
      "20261127000100","20261127020000","20261127020100","20261127025900","20261127030000"];
    const dir=path.join(process.cwd(),"supabase","migrations");
    const files=await fs.readdir(dir);
    for(const prefix of migrations) {
      const name=files.find(x=>x.startsWith(prefix+"_"));
      if (!name) throw Error("Missing migration " + prefix);
      await db.exec(await fs.readFile(path.join(dir,name),"utf8"));
    }
    async function seed(seller:string,amount:number,createdAt:string) {
      const user = {id:seller,email:seller+"@example.test",role:"approved_seller",sellerStatus:"approved_seller",availabilityStatus:"available",onlineStatus:"online",createdAt,updatedAt:createdAt};
      await db.query("INSERT INTO alpha_exchange.users (id,email,role,seller_status,availability_status,online_status,created_at,updated_at,sort_index,payload) VALUES ($1,$2,'approved_seller','approved_seller','available','online',$3,$3,0,$4)",[seller,user.email,createdAt,user]);
      const marker = await newEvmFeePolicy(createdAt);
      const fee = {id:"fee-"+seller,sellerId:seller,source:"trade",paymentStatus:"pending",paymentVerificationStatus:"unverified",commissionAmount:amount,createdAt,updatedAt:createdAt,...(marker?{checkoutPolicy:marker}:{})};
      await db.query("INSERT INTO alpha_exchange.commissions(id,seller_id,payment_status,created_at,updated_at,sort_index,payload) VALUES($1,$2,'pending',$3,$3,0,$4)",[fee.id,seller,createdAt,fee]);
      return fee;
    }
    expect((await seed("old",7,new Date(start-7_200_000).toISOString())).checkoutPolicy).toBeUndefined();
    await db.query("UPDATE alpha_exchange.commission_recipient_policy SET retired_at=$1",[cutover]);
    await db.query("UPDATE alpha_exchange.commission_evm_rail_policy SET enabled_at=$1",[cutover]);
    expect((await seed("eth",3.25,issuedAt)).checkoutPolicy?.version).toBe(3);
    expect((await seed("bsc",4.5,issuedAt)).checkoutPolicy?.version).toBe(3);
    let service = await getCommissionCheckoutRuntime();
    await expect(service.issue({sellerId:"old",network:"ERC20"})).rejects.toThrow();
    const eth = await service.issue({sellerId:"eth",network:"ERC20"});
    const bsc = await service.issue({sellerId:"bsc",network:"ERC20",desiredAmount:"4.5"});
    expect([eth,bsc].map(x=>[x.onchainRoute?.version,x.onchainRoute?.recipient,x.expectedMicros])).toEqual([[3,recipient,3_250_000],[3,recipient,4_500_000]]);
    expect((await service.issue({sellerId:"eth",network:"ERC20"})).id).toBe(eth.id);
    await expect(service.issue({sellerId:"eth",network:"BEP20"})).rejects.toThrow();

    expect(await service.state("bsc")).toMatchObject({canChangeNetwork:false,allowedNewNetworks:["ERC20"]});
    const beforeSwitchMigration=(await db.query("SELECT payload FROM alpha_exchange.commissions ORDER BY id")).rows;
    const selectionMigration=files.find(name=>name.endsWith("_owner_checkout_network_selection.sql"));
    if(!selectionMigration) throw Error("Missing owner network selection migration");
    const selectionSql=await fs.readFile(path.join(dir,selectionMigration),"utf8");
    await db.exec("CREATE ROLE commission_switch_writer NOLOGIN BYPASSRLS; CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; GRANT USAGE ON SCHEMA alpha_exchange TO commission_switch_writer; GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA alpha_exchange TO commission_switch_writer; GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA alpha_exchange TO commission_switch_writer;");
    await db.exec(selectionSql); await db.exec(selectionSql);
    expect((await db.query<{writer:boolean;anon:boolean;authenticated:boolean}>("SELECT has_function_privilege('commission_switch_writer','alpha_exchange.assert_owner_checkout_network_switch(jsonb,text)','EXECUTE') AS writer, has_function_privilege('anon','alpha_exchange.assert_owner_checkout_network_switch(jsonb,text)','EXECUTE') AS anon, has_function_privilege('authenticated','alpha_exchange.assert_owner_checkout_network_switch(jsonb,text)','EXECUTE') AS authenticated")).rows[0]).toEqual({writer:true,anon:false,authenticated:false});
    expect((await db.query("SELECT payload FROM alpha_exchange.commissions ORDER BY id")).rows).toEqual(beforeSwitchMigration);
    await db.exec("REVOKE EXECUTE ON FUNCTION alpha_exchange.assert_owner_checkout_network_switch(jsonb,text) FROM commission_switch_writer; SET ROLE commission_switch_writer;");
    const noGrant=await getCommissionCheckoutRuntime();
    expect(await noGrant.state("bsc")).toMatchObject({canChangeNetwork:false,allowedNewNetworks:["ERC20"]});
    await db.exec("RESET ROLE; GRANT EXECUTE ON FUNCTION alpha_exchange.assert_owner_checkout_network_switch(jsonb,text) TO commission_switch_writer;");
    service=await getCommissionCheckoutRuntime();
    expect(await service.state("bsc")).toMatchObject({canChangeNetwork:true,allowedNewNetworks:["ERC20","BEP20"]});
    const draft={...bsc,id:"synthetic-switch",network:"BEP20"};
    await expect(db.query("SELECT alpha_exchange.assert_owner_checkout_network_switch($1,$2)",
      [{...draft,dueMicros:draft.dueMicros+1},bsc.id])).rejects.toThrow("exact commission group");
    await db.query("UPDATE alpha_exchange.commissions SET payload=payload || $1::jsonb WHERE id='fee-bsc'",
      [{paymentSubmittedAt:new Date(start).toISOString()}]);
    await expect(db.query("SELECT alpha_exchange.assert_owner_checkout_network_switch($1,$2)",[draft,bsc.id]))
      .rejects.toThrow("already being checked");
    await db.query("UPDATE alpha_exchange.commissions SET payload=payload - 'paymentSubmittedAt' WHERE id='fee-bsc'");
    // A cached read may still offer the rail, but payment instructions always require a fresh probe.
    outage=true;
    await expect(service.issue({sellerId:"bsc",network:"BEP20",currentCheckoutId:bsc.id})).rejects.toThrow();
    outage=false;
    expect((await service.state("bsc")).checkout?.id).toBe(bsc.id);
    await db.exec("SET ROLE commission_switch_writer");
    const selected=await service.issue({sellerId:"bsc",network:"BEP20",currentCheckoutId:bsc.id});
    await db.exec("RESET ROLE");
    expect(selected.id).not.toBe(bsc.id);
    expect(selected.commissions).toEqual(bsc.commissions);
    // The witnessed 4.5 USDT BSC deposit equals the original ERC20 reference, not its new micro-suffixed reference.
    expect(selected.expectedMicros).not.toBe(bsc.expectedMicros);
    expect(bsc.expectedMicros).toBe(4_500_000);
    expect((await db.query<{checkout_id:string}>("SELECT checkout_id FROM alpha_exchange.commission_v3_fee_memberships WHERE fee_id='fee-bsc'")).rows[0].checkout_id).toBe(bsc.id);
    expect((await service.issue({sellerId:"bsc",network:"ERC20",currentCheckoutId:selected.id})).id).toBe(bsc.id);
    expect((await service.issue({sellerId:"bsc",network:"BEP20",currentCheckoutId:bsc.id})).id).toBe(selected.id);
    expect((await service.state("bsc")).checkout?.id).toBe(selected.id);
    await expect(db.query("SELECT alpha_exchange.assert_owner_checkout_network_switch($1,$2)",[draft,bsc.id]))
      .rejects.toThrow("Reuse the existing instructions");
    head=101;now=start+20_000;outage=true;
    const partial=await service.scan(now+120_000);
    expect(partial.complete).toBe(false);
    expect(partial.verified,sqlErrors.join(" | ")).toBe(1);
    expect((await db.query<{payment_status:string}>("SELECT payment_status FROM alpha_exchange.commissions WHERE seller_id='bsc'")).rows[0].payment_status).toBe("pending");
    outage=false;
    const resumed=await getCommissionCheckoutRuntime();
    expect((await resumed.scan(now+120_000)).verified,sqlErrors.join(" | ")).toBe(1);
    expect((await resumed.scan(now+120_000)).verified).toBe(0);
    const finalFee=(await db.query("SELECT payload FROM alpha_exchange.commissions WHERE id='fee-bsc'")).rows;
    await expect(db.query("UPDATE alpha_exchange.commissions SET payload=jsonb_set(payload,'{paymentBatchSettlement,batchId}',to_jsonb($1::text)) WHERE id='fee-bsc'",[bsc.id]))
      .rejects.toThrow("already has a different settled receipt");
    expect((await db.query("SELECT payload FROM alpha_exchange.commissions WHERE id='fee-bsc'")).rows).toEqual(finalFee);
    const claims = await db.query<{chain_id:number;tx_hash:string}>("SELECT chain_id,tx_hash FROM alpha_exchange.commission_evm_receipt_claims ORDER BY chain_id");
    expect(claims.rows.map(x=>x.chain_id)).toEqual([1,56]);
    expect(new Set(claims.rows.map(x=>x.tx_hash)).size).toBe(1);
    const ledger=await db.query<{seller_id:string;payment_status:string}>("SELECT seller_id,payment_status FROM alpha_exchange.commissions ORDER BY seller_id");
    expect(ledger.rows.map(x=>[x.seller_id,x.payment_status])).toEqual([["bsc","paid"],["eth","paid"],["old","pending"]]);
    expect((await db.query("SELECT scope FROM alpha_exchange.commission_evm_scan_progress")).rows).toHaveLength(2);
    expect(providers.size).toBe(4);
    expect(requests.join("").toLowerCase()).not.toContain(recipient.toLowerCase().slice(2));
  } catch (e) {
    if (sqlErrors.length) throw new Error((e as Error).message+"; synthetic SQL errors: "+sqlErrors.join(" | "),{cause:e});
    throw e;
  } finally { connection.pool=null; await db.close(); }
},120_000);
