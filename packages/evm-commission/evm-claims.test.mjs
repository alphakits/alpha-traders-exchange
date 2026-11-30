import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { APPROVED_EVM_RECIPIENT } from "./evm-commission.mjs";

test("atomic scoped claims exclude both directions of historical replay, keep distinct chains and preserve issued evidence",async()=>{
  const db=await PGlite.create();
  try {
    await db.exec(`CREATE SCHEMA alpha_exchange;
      CREATE TABLE alpha_exchange.commissions(id text PRIMARY KEY,payload jsonb NOT NULL);
      CREATE TABLE alpha_exchange.commission_batch_receipt_reservations(signature_key text PRIMARY KEY);
      CREATE TABLE alpha_exchange.commission_checkouts(checkout_id text PRIMARY KEY,payload jsonb NOT NULL);
      CREATE FUNCTION alpha_exchange.commission_batch_receipt_key(value text) RETURNS text LANGUAGE sql IMMUTABLE STRICT AS $$
        SELECT CASE WHEN btrim(value) ~ '^binance-deposit:[0-9]{1,64}$' THEN btrim(value)
          WHEN btrim(value) ~* '^(0x)?[a-f0-9]{64}$' THEN lower(regexp_replace(btrim(value),'^0x','','i')) ELSE NULL END $$;`);
    const historic="ab".repeat(32), chainScoped="bc".repeat(32), late="cd".repeat(32), block="0x"+"12".repeat(32);
    await db.query("INSERT INTO alpha_exchange.commissions VALUES ('legacy',$1)",[JSON.stringify({paymentSignature:"0x"+historic.toUpperCase()})]);
    await db.exec(await readFile(new URL("./candidate-receipt-claims.sql",import.meta.url),"utf8"));
    const token = id=>id===1?"0xdac17f958d2ee523a2206206994597c13d831ec7":"0x55d398326f99059ff775485246999027b3197955";
    async function issue(name,id) {
      const r={version:3,network:id===1?"ERC20":"BEP20",chainId:id,decimals:id===1?6:18,tokenContract:token(id),recipient:APPROVED_EVM_RECIPIENT,fromBlock:1,fromBlockHash:block};
      await db.query("INSERT INTO alpha_exchange.commission_checkouts VALUES($1,$2)",[name,JSON.stringify({onchainRoute:r})]);
    }
    const claim=(name,id,hash,indices=[2])=>db.query(`INSERT INTO alpha_exchange.commission_evm_receipt_claims
      (chain_id,tx_hash,checkout_id,recipient,block_number,block_hash,coverage_through,coverage_hash,log_indices,received_micros,token_contract)
      VALUES($1,$2,$3,$4,2,$5,2,$5,$6,1000000,$7)`,[id,hash,name,APPROVED_EVM_RECIPIENT.toLowerCase(),block,indices,token(id)]);
    for(const [name,id] of [["eth",1],["bsc",56],["eth2",1],["old",1],["late",56],["mismatch",1]])await issue(name,id);
    await assert.rejects(claim("old",1,historic),e=>e.code==="23505");
    await claim("eth",1,chainScoped);await claim("bsc",56,chainScoped);
    await assert.rejects(claim("eth2",1,chainScoped),e=>e.code==="23505");
    await assert.rejects(claim("mismatch",56,late),e=>e.code==="23514");
    await assert.rejects(claim("eth2",1,late,[1,1]),e=>e.code==="23514");
    await assert.rejects(db.query("INSERT INTO alpha_exchange.commission_batch_receipt_reservations VALUES($1)",[chainScoped]),e=>e.code==="23505");
    await assert.rejects(db.query("INSERT INTO alpha_exchange.commissions VALUES('bad',$1)",[JSON.stringify({paymentSignature:chainScoped})]),e=>e.code==="23505");
    await db.query("INSERT INTO alpha_exchange.commission_batch_receipt_reservations VALUES($1)",[late]);
    await assert.rejects(claim("late",56,late),e=>e.code==="23505");
    await assert.rejects(db.exec("DELETE FROM alpha_exchange.commission_evm_receipt_claims WHERE checkout_id='eth'"),e=>e.code==="23514");
    assert.equal((await db.query("SELECT count(*)::int n FROM alpha_exchange.commission_evm_receipt_claims")).rows[0].n,2);
  } finally {await db.close();}
});
