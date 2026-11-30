import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const db=new PGlite();
const sql=async name=>db.exec(await fs.readFile(new URL('../supabase/migrations/'+name,import.meta.url),'utf8'));
const before=new Date(Date.now()-3_600_000).toISOString(), issueTime=new Date(Date.now()-600_000).toISOString();
const marker={version:3,id:'owner_wallet_usdt_v3'}, recipient='0x0392a8E26894FA0cF6fAC4E74b8009E3860cf4FF';
const token56='0x55d398326f99059ff775485246999027b3197955',token1='0xdac17f958d2ee523a2206206994597c13d831ec7';
const hash='0x'+'9'.repeat(64),anchor='0x'+'a'.repeat(64),block='0x'+'b'.repeat(64);
const route=chain=>({version:3,network:chain===1?'ERC20':'BEP20',chainId:chain,decimals:chain===1?6:18,
  tokenContract:chain===1?token1:token56,recipient,fromBlock:12,fromBlockHash:anchor});
const invoice=(n,chain)=>({id:'invoice-'+n,sellerId:'seller-'+n,network:route(chain).network,createdAt:issueTime,
  expectedMicros:(100+n)*1e6,requestedMicros:(100+n)*1e6,dueMicros:(100+n)*1e6,checkoutPolicy:marker,onchainRoute:route(chain),
  commissions:[{id:'fee-'+n,dueMicros:(100+n)*1e6,createdAt:issueTime}]});
const original=async fee=>db.query('INSERT INTO alpha_exchange.commissions VALUES ($1,$2,\'pending\',$3)',
  [fee.commissions[0].id,fee.sellerId,{id:fee.commissions[0].id,sellerId:fee.sellerId,source:'trade',checkoutPolicy:marker,
    createdAt:issueTime,paymentStatus:'pending',commissionAmount:fee.dueMicros/1e6}]);
const audit=async (tx,fee,kind,extra={})=>tx.query('INSERT INTO alpha_exchange.audit_logs VALUES($1,$2,$2,$3,$4)',
  [fee.id+':'+kind,fee.sellerId,issueTime,{newValue:{kind:'commission_checkout_'+kind+'_v1',checkoutId:fee.id,checkout:fee,...extra}}]);
function obs(fee,txhash=hash){
 const r=fee.onchainRoute,key='evm:'+r.chainId+':'+txhash.slice(2);
 return {network:r.network,chainId:r.chainId,tokenContract:r.tokenContract,recipient:r.recipient,signature:txhash,receiptKey:key,
  logIndices:[0],eventKeys:[key+':0'],blockNumber:15,blockHash:block,timestamp:Date.parse(issueTime)+1000,amountMicros:fee.dueMicros,
  coverage:{scope:[3,r.chainId,r.recipient,r.tokenContract,12,anchor].join(':'),throughBlock:15,throughHash:block}};
}
async function pay(fee,receipt=obs(fee),mutate={}) {
 return db.transaction(async tx=>{
  const row={paymentStatus:'paid',paymentNetwork:fee.network,paymentVerificationStatus:'verified',paymentSignature:receipt.signature,
   recipientWalletAddress:fee.onchainRoute.recipient,paidAt:new Date(receipt.timestamp).toISOString(),
   paymentBatchSettlement:{batchId:fee.id,signatureKey:receipt.receiptKey,groupReceivedMicros:receipt.amountMicros},...mutate};
  await tx.query("UPDATE alpha_exchange.commissions SET payment_status='paid',payload=payload || $1::jsonb WHERE id=$2",[row,fee.commissions[0].id]);
  await audit(tx,fee,'settled',{attribution:'seller_preissued_payment_reference',receipt});
 });
}
try {
 await db.exec("CREATE SCHEMA alpha_exchange; CREATE TABLE alpha_exchange.users(id text PRIMARY KEY,payload jsonb); CREATE TABLE alpha_exchange.commissions(id text PRIMARY KEY,seller_id text,payment_status text,payload jsonb); CREATE TABLE alpha_exchange.audit_logs(id text PRIMARY KEY,actor_user_id text,target_user_id text,created_at timestamptz,payload jsonb)");
 for(const name of ['20260925154330_commission_batch_receipt_reservations.sql','20260925163055_commission_self_service_checkout.sql',
  '20261003200429_commission_checkout_rounded_receipts.sql','20261004220600_commission_checkout_bidirectional_tolerance.sql',
  '20261006212854_commission_checkout_active_payment_attribution.sql','20261011145639_commission_checkout_collision_tolerance.sql',
  '20261011205852_commission_checkout_repeated_received_amounts.sql','20261016130658_commission_two_usdt_closed_rounded_references.sql',
  '20261017211725_commission_same_seller_closed_references.sql','20261017212857_commission_deposit_scan_progress.sql',
  '20261127000100_recipient_bound_commission_scan_scope.sql','20261127020000_onchain_checkout_recipient_guard.sql',
  '20261127020100_retire_legacy_commission_instructions.sql','20261127030000_owner_wallet_evm_checkout_policy.sql'])await sql(name);
 const bsc=invoice(1,56),eth=invoice(2,1),repeat=invoice(3,56);
 await assert.rejects(original(bsc),/not enabled/);
 await db.query('UPDATE alpha_exchange.commission_recipient_policy SET retired_at=$1',[before]);
 await db.query('UPDATE alpha_exchange.commission_evm_rail_policy SET enabled_at=$1',[before]);
 for(const i of [bsc,eth,repeat])await original(i);
 await assert.rejects(audit(db,{...bsc,onchainRoute:{...bsc.onchainRoute,chainId:1}},'issued'),/Unapproved/);
 await audit(db,bsc,'issued');await audit(db,eth,'issued');await audit(db,repeat,'issued');
 await assert.rejects(audit(db,{...bsc,id:'second-invoice',expectedMicros:bsc.expectedMicros+1},'issued'),/already has/);
 await assert.rejects(pay(bsc,{...obs(bsc),logIndices:[1]}),/Malformed/);
 await assert.rejects(pay(bsc,{...obs(bsc),timestamp:Date.parse(issueTime)-1}),error=>error.code==='23514' && /Malformed|does not match issued instructions/.test(error.message));
 await assert.rejects(pay(bsc,{...obs(bsc),coverage:{...obs(bsc).coverage,throughBlock:14}}),/check constraint/);
 await assert.rejects(pay(bsc,obs(bsc),{recipientWalletAddress:'wrong'}),/differs/);
 await pay(bsc); await pay(eth);
 await assert.rejects(pay(repeat),/already reserved|already assigned|unique constraint/);
 const results=await db.query('SELECT chain_id,tx_hash FROM alpha_exchange.commission_evm_receipt_claims ORDER BY chain_id');
 assert.deepEqual(results.rows.map(x=>x.chain_id),[1,56]);assert.ok(results.rows.every(x=>x.tx_hash===hash.slice(2)));
 await assert.rejects(db.query("INSERT INTO alpha_exchange.commission_batch_receipt_reservations(signature_key,batch_id,seller_id,commission_ids,approved_by_user_id,created_at) VALUES($1,'legacy-alt','legacy',ARRAY['other'],'owner',now())",[hash.slice(2)]),/incompatible/);
 const oldHash='e'.repeat(64);
 await db.query("INSERT INTO alpha_exchange.commission_batch_receipt_reservations(signature_key,batch_id,seller_id,commission_ids,approved_by_user_id,created_at) VALUES($1,'old','old',ARRAY['old'],'owner',now())",[oldHash]);
 await assert.rejects(pay(repeat,obs(repeat,'0x'+oldHash)),error=>error.code==='23505' && /incompatible|another authorized payment group/.test(error.message));
 const pending=await db.query("SELECT payment_status FROM alpha_exchange.commissions WHERE id='fee-3'");
 assert.equal(pending.rows[0].payment_status,'pending');
 console.log('EVM receiving policy defaults off; invalid anchor/chain/coverage and forged receiver refused; original invoices are immutable; a hash may settle once per chain, a historical raw hash remains globally reserved, failed writes roll back.');
} finally {await db.close();}
