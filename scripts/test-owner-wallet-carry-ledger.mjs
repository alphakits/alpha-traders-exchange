import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const migrations=path.join(root,'supabase/migrations');
const official=fs.readdirSync(migrations).filter(n=>n.endsWith('_owner_wallet_carried_balance_policy.sql')).sort().at(-1);
const candidate=process.argv[2]??(official?path.join(migrations,official):path.join(root,'../carry-policy-guard.sql'));
const migration=fs.readFileSync(candidate,'utf8');
const standaloneOfficial=fs.readdirSync(migrations).filter(n=>n.endsWith('_owner_wallet_standalone_carry_provenance.sql')).sort().at(-1);
const standalonePath=process.argv[3]??(standaloneOfficial?path.join(migrations,standaloneOfficial):path.join(root,'../standalone-carry-policy-guard.sql'));
const standaloneMigration=fs.readFileSync(standalonePath,'utf8');
const upsertOfficial=fs.readdirSync(migrations).filter(n=>n.endsWith('_owner_wallet_carry_upsert_guard.sql')).sort().at(-1);
const upsertPath=process.argv[4]??(upsertOfficial?path.join(migrations,upsertOfficial):path.join(root,'../carry-upsert-guard.sql'));
const upsertMigration=fs.readFileSync(upsertPath,'utf8');
const baseline=fs.readFileSync(path.join(migrations,'20261127030000_owner_wallet_evm_checkout_policy.sql'),'utf8');
const original=baseline.match(/CREATE FUNCTION alpha_exchange\.guard_evm_fee_cohort\(\)[\s\S]*?\$\$;/)?.[0];
assert.ok(original,'Original guard required');
const db=new PGlite();
const policy={version:3,id:'owner_wallet_usdt_v3'};
const carryId='carry-00000000000000000000000000000001';
const created='2026-11-27T03:46:30.738Z';
const results=[];
await db.exec(`CREATE SCHEMA alpha_exchange;
CREATE TABLE alpha_exchange.commissions(id text PRIMARY KEY,purchase_request_id text NOT NULL DEFAULT '',listing_id text NOT NULL DEFAULT '',seller_id text NOT NULL,buyer_id text NOT NULL DEFAULT '',payment_status text NOT NULL,due_at timestamptz,created_at timestamptz NOT NULL,updated_at timestamptz NOT NULL,sort_index int NOT NULL DEFAULT 0,payload jsonb NOT NULL);
CREATE TABLE alpha_exchange.audit_logs(id text PRIMARY KEY,action text NOT NULL,actor_user_id text NOT NULL,target_user_id text,created_at timestamptz NOT NULL,payload jsonb NOT NULL);
CREATE TABLE alpha_exchange.commission_evm_rail_policy(enabled_at timestamptz);
INSERT INTO alpha_exchange.commission_evm_rail_policy VALUES('2026-11-27T02:09:00Z');
CREATE TABLE alpha_exchange.commission_recipient_policy(singleton boolean,retired_at timestamptz);
INSERT INTO alpha_exchange.commission_recipient_policy VALUES(true,'2026-11-27T02:09:00Z');
CREATE TABLE alpha_exchange.commission_v3_fee_memberships(fee_id text,checkout_id text);
CREATE TABLE alpha_exchange.commission_checkouts(checkout_id text,payload jsonb);
CREATE TABLE alpha_exchange.commission_batch_receipt_reservations(signature_key text,batch_id text,seller_id text,commission_ids text[]);
${original}
CREATE TRIGGER protect_evm_fee_cohort BEFORE INSERT OR UPDATE OR DELETE ON alpha_exchange.commissions FOR EACH ROW EXECUTE FUNCTION alpha_exchange.guard_evm_fee_cohort();`);
await db.exec(migration);
await db.exec(standaloneMigration);
await db.exec(upsertMigration);
function carry(overrides={}){return {id:carryId,sellerId:'seller-one',source:'tolerance_carry_forward',commissionCalculationVersion:'usdt_6dp_v2',rate:0,grossAmount:0,commissionAmount:.005748,paymentStatus:'pending',createdAt:created,updatedAt:created,dueAt:'2026-12-04T00:00:00Z',paymentExpectedAmount:.005750,paymentExpectedAmountAssignedAt:created,paymentExpectedAmountMode:'unique_v1',...overrides};}
async function insertFee(p){await db.query('INSERT INTO alpha_exchange.commissions(id,seller_id,payment_status,created_at,updated_at,payload) VALUES($1,$2,$3,$4,$5,$6::jsonb)',[p.id,p.sellerId,p.paymentStatus,p.createdAt,p.updatedAt??p.createdAt,JSON.stringify(p)]);}
async function peer(overrides={}){await insertFee({id:'admin-peer',sellerId:'seller-one',source:'admin_manual',commissionAmount:84,paymentStatus:'pending',createdAt:'2026-11-27T03:46:29.839Z',checkoutPolicy:policy,...overrides});}
async function proof(overrides={}){const p={id:carryId+':applied',action:'commission_recorded',actorUserId:'seller-one',targetUserId:'seller-one',createdAt:created,newValue:{kind:'commission_shortfall_applied_v1',policy:'carry_forward_v1',sellerId:'seller-one',commissionId:carryId,deltaMicros:-5748},...overrides};await db.query('INSERT INTO alpha_exchange.audit_logs VALUES($1,$2,$3,$4,$5,$6::jsonb)',[p.id,p.action,p.actorUserId,p.targetUserId,p.createdAt,JSON.stringify(p)]);}
async function adopt(extra=''){await db.query("UPDATE alpha_exchange.commissions SET payload=payload||$1::jsonb"+extra+' WHERE id=$2',[JSON.stringify({checkoutPolicy:policy}),carryId]);}
async function test(name,fn,reject=false){await db.exec('BEGIN');let rejected=false;try{await fn();await db.exec('SET CONSTRAINTS ALL IMMEDIATE');}catch(e){if(!reject)throw new Error(name+': '+e.message,{cause:e});rejected=true;}finally{await db.exec('ROLLBACK');}assert.equal(rejected,reject,name);results.push({name,status:'passed'});console.log('PASS '+name);}
try{
 await test('prospective carry inserts before APPLIED ledger and commits',async()=>{await peer();await insertFee(carry({checkoutPolicy:policy}));await proof();});
 await test('exact unissued carry adoption preserves expected amount and every other field',async()=>{await peer();await insertFee(carry());await proof();const before=(await db.query('SELECT to_jsonb(c) AS row FROM alpha_exchange.commissions c WHERE id=$1',[carryId])).rows[0].row;await adopt();const after=(await db.query('SELECT to_jsonb(c) AS row FROM alpha_exchange.commissions c WHERE id=$1',[carryId])).rows[0].row;delete after.payload.checkoutPolicy;assert.deepEqual(after,before);});
 await test('missing applied proof rejects at deferred check',async()=>{await peer();await insertFee(carry({checkoutPolicy:policy}));},true);
 await test('wrong ledger amount rejects',async()=>{await peer();await insertFee(carry({checkoutPolicy:policy}));await proof({newValue:{kind:'commission_shortfall_applied_v1',policy:'carry_forward_v1',sellerId:'seller-one',commissionId:carryId,deltaMicros:-5749}});},true);
 await test('wrong ledger seller rejects',async()=>{await peer();await insertFee(carry({checkoutPolicy:policy}));await proof({targetUserId:'other-seller'});},true);
 await test('missing genuine owner cohort rejects',async()=>{await insertFee(carry({checkoutPolicy:policy}));await proof();},true);
 await test('unrelated previously paid owner fee cannot authorize a later carry',async()=>{await peer({createdAt:'2026-11-27T02:30:00Z',paymentStatus:'paid',paymentVerificationStatus:'verified',paidAt:'2026-11-27T03:00:00Z'});await insertFee(carry({checkoutPolicy:policy}));await proof();},true);
 await test('other seller cohort rejects',async()=>{await peer({sellerId:'other-seller'});await insertFee(carry({checkoutPolicy:policy}));await proof();},true);
 await test('pre-cutover adoption rejects',async()=>{await peer();await insertFee(carry({createdAt:'2026-11-27T02:08:00Z'}));await adopt();},true);
 await test('amount-changing adoption rejects',async()=>{await peer();await insertFee(carry());await proof();await db.query("UPDATE alpha_exchange.commissions SET payload=payload||$1::jsonb WHERE id=$2",[JSON.stringify({checkoutPolicy:policy,commissionAmount:.006}),carryId]);},true);
 await test('column-changing adoption rejects',async()=>{await peer();await insertFee(carry());await proof();await adopt(", updated_at=updated_at+interval '1 second'");},true);
 for(const field of ['paymentSignature','paymentSubmittedAt','paymentNetwork','paymentVerificationStatus','paidAt','onchainRoute','recipientWalletAddress','paymentWalletAddress','paymentAddress','paymentProvider']){
  await test('submitted or routed carry rejects: '+field,async()=>{await peer();await insertFee(carry({[field]:field==='onchainRoute'?{version:2}:'bound'}));await proof();await adopt();},true);
 }
 await test('issued checkout reference rejects',async()=>{await peer();await insertFee(carry());await proof();await db.query('INSERT INTO alpha_exchange.commission_checkouts VALUES($1,$2::jsonb)',['issued',JSON.stringify({commissions:[{id:carryId}]})]);await adopt();},true);
 await test('membership binding rejects',async()=>{await peer();await insertFee(carry());await proof();await db.query('INSERT INTO alpha_exchange.commission_v3_fee_memberships VALUES($1,$2)',[carryId,'issued']);await adopt();},true);
 await test('receipt reservation binding rejects',async()=>{await peer();await insertFee(carry());await proof();await db.query('INSERT INTO alpha_exchange.commission_batch_receipt_reservations VALUES($1,$2,$3,$4)',['receipt','batch','seller-one',[carryId]]);await adopt();},true);
 await test('tagged policy removal remains rejected',async()=>{await peer();await db.exec("UPDATE alpha_exchange.commissions SET payload=payload-'checkoutPolicy' WHERE id='admin-peer'");},true);
 await test('tagged carry source cannot evade proof',async()=>{await peer();await insertFee(carry({checkoutPolicy:policy}));await proof();await db.query("UPDATE alpha_exchange.commissions SET payload=jsonb_set(payload,'{source}','\"admin_manual\"') WHERE id=$1",[carryId]);},true);
 await test('normal trade and admin policy births retain original behavior',async()=>{await peer();await peer({id:'trade-peer',source:'trade'});});
 await test('legacy untagged fee behavior retained',async()=>{await insertFee({id:'legacy',sellerId:'seller-one',source:'trade',commissionAmount:1,paymentStatus:'pending',createdAt:'2026-11-01T00:00:00Z'});});
 await db.exec('BEGIN');await peer();await insertFee(carry({checkoutPolicy:policy}));await proof();await db.exec('COMMIT');
 await test('later verified settlement works after original cohort peer is paid',async()=>{await db.exec("UPDATE alpha_exchange.commissions SET payment_status='paid',payload=payload||'{\"paymentStatus\":\"paid\",\"paymentVerificationStatus\":\"verified\",\"paymentSignature\":\"settled-test\",\"paidAt\":\"2026-11-27T04:00:00Z\"}'::jsonb");});
 console.log(JSON.stringify({status:'passed',tests:results.length,candidate:path.basename(candidate),results}));
}finally{await db.close();}

// FULL GUARDED CARRY CHECKOUT: run every existing SQL receipt/route migration.
{

const db=new PGlite();
const sql=async name=>db.exec(await fs.promises.readFile(new URL('../supabase/migrations/'+name,import.meta.url),'utf8'));
const before=new Date(Date.now()-3_600_000).toISOString(), issueTime=new Date(Date.now()-600_000).toISOString();
const marker={version:3,id:'owner_wallet_usdt_v3'}, recipient='0x0392a8E26894FA0cF6fAC4E74b8009E3860cf4FF';
const token56='0x55d398326f99059ff775485246999027b3197955',token1='0xdac17f958d2ee523a2206206994597c13d831ec7';
const hash='0x'+'9'.repeat(64),anchor='0x'+'a'.repeat(64),block='0x'+'b'.repeat(64);
const route=chain=>({version:3,network:chain===1?'ERC20':'BEP20',chainId:chain,decimals:chain===1?6:18,
  tokenContract:chain===1?token1:token56,recipient,fromBlock:12,fromBlockHash:anchor});
const invoice=(n,chain)=>({id:'invoice-'+n,sellerId:'seller-'+n,network:route(chain).network,createdAt:issueTime,
  expectedMicros:(100+n)*1e6,requestedMicros:(100+n)*1e6,dueMicros:(100+n)*1e6,checkoutPolicy:marker,onchainRoute:route(chain),
  commissions:[{id:'fee-'+n,dueMicros:(100+n)*1e6,createdAt:issueTime}]});
const original=async fee=>db.query('INSERT INTO alpha_exchange.commissions(id,seller_id,payment_status,payload) VALUES ($1,$2,\'pending\',$3)',
  [fee.commissions[0].id,fee.sellerId,{id:fee.commissions[0].id,sellerId:fee.sellerId,source:'trade',checkoutPolicy:marker,
    createdAt:issueTime,paymentStatus:'pending',commissionAmount:fee.dueMicros/1e6}]);
const audit=async (tx,fee,kind,extra={})=>tx.query('INSERT INTO alpha_exchange.audit_logs(id,actor_user_id,target_user_id,created_at,payload) VALUES($1,$2,$2,$3,$4)',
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

 await db.exec("ALTER TABLE alpha_exchange.commissions ADD COLUMN created_at timestamptz; ALTER TABLE alpha_exchange.commissions ADD COLUMN updated_at timestamptz; UPDATE alpha_exchange.commissions SET created_at=(payload->>'createdAt')::timestamptz,updated_at=(payload->>'createdAt')::timestamptz; ALTER TABLE alpha_exchange.audit_logs ADD COLUMN action text NOT NULL DEFAULT 'commission_recorded';");
 await db.exec(migration);
await db.exec(standaloneMigration);
await db.exec(upsertMigration);

 // STANDALONE CARRY LINEAGE: late pooled balance must prove its own original receipts.
 const pooledSeller='standalone-seller', pooledId='carry-22222222222222222222222222222222';
 const oldTime=new Date(Date.now()-1_800_000).toISOString(), pooledTime=issueTime;
 async function sourceAudit(tx,id,kind,time,payload){await tx.query('INSERT INTO alpha_exchange.audit_logs(id,actor_user_id,target_user_id,created_at,payload,action) VALUES($1,$2,$2,$3,$4,$5)',[id,pooledSeller,time,payload,kind]);}
 async function paidSource(n,dueUsdt,time){
  const checkoutId='standalone-source-'+n, feeId='standalone-fee-'+n, paidAt=new Date(Date.parse(time)+2000).toISOString();
  const dueMicros=dueUsdt*1e6,receivedMicros=dueMicros-2e6;
  const invoice={id:checkoutId,sellerId:pooledSeller,network:'BEP20',createdAt:time,expectedMicros:receivedMicros,requestedMicros:receivedMicros,dueMicros,checkoutPolicy:marker,onchainRoute:route(56),commissions:[{id:feeId,dueMicros,createdAt:time}]};
  const fee={id:feeId,sellerId:pooledSeller,source:'admin_manual',checkoutPolicy:marker,createdAt:time,updatedAt:time,paymentStatus:'pending',commissionAmount:dueUsdt};
  await db.query('INSERT INTO alpha_exchange.commissions(id,seller_id,payment_status,payload,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$5)',[feeId,pooledSeller,'pending',fee,time]);
  await sourceAudit(db,checkoutId+':issued','commission_recorded',time,{newValue:{kind:'commission_checkout_issued_v1',checkoutId,checkout:invoice}});
  const receipt={...obs(invoice,'0x'+String(n+3).repeat(64)),timestamp:Date.parse(time)+1000,amountMicros:receivedMicros};
  const allocation={commissionId:feeId,amountDueMicros:dueMicros,receivedMicros,waivedMicros:2000000,excessMicros:0};
  const settled={kind:'commission_checkout_settled_v1',checkoutId,checkout:invoice,receipt,attribution:'seller_preissued_payment_reference',shortfallPolicy:'carry_forward_v1',carriedMicros:2000000,appliedExcessMicros:0,plan:{expectedMicros:dueMicros,receivedMicros,waivedMicros:2000000,excessMicros:0,allocations:[allocation]}};
  const ledger={id:checkoutId+':shortfall',action:'commission_recorded',actorUserId:pooledSeller,targetUserId:pooledSeller,createdAt:paidAt,newValue:{kind:'commission_shortfall_balance_v1',policy:'carry_forward_v1',sellerId:pooledSeller,sourceSettlementId:checkoutId,shortfallMicros:2000000,excessMicros:0,appliedExcessMicros:0,deltaMicros:2000000}};
  await db.transaction(async tx=>{
   await tx.query("UPDATE alpha_exchange.commissions SET payment_status='paid',payload=payload||$1::jsonb WHERE id=$2",[{paymentStatus:'paid',paymentNetwork:'BEP20',paymentVerificationStatus:'verified',paymentSignature:receipt.signature,recipientWalletAddress:recipient,paidAt,paymentBatchSettlement:{batchId:checkoutId,...allocation,signatureKey:receipt.receiptKey,shortfallPolicy:'carry_forward_v1',carriedMicros:2000000,groupReceivedMicros:receivedMicros,groupDueMicros:dueMicros}},feeId]);
   await sourceAudit(tx,ledger.id,'commission_recorded',paidAt,ledger);
   await sourceAudit(tx,checkoutId+':settled','commission_paid',paidAt,{newValue:settled});
  });
  return {invoice,receipt,ledger,feeId};
 }
 const s1=await paidSource(1,84,oldTime);
 await paidSource(2,94,new Date(Date.parse(oldTime)+60000).toISOString());
 async function insertPooled(micros=4000000){
  const payload={id:pooledId,sellerId:pooledSeller,source:'tolerance_carry_forward',checkoutPolicy:marker,commissionCalculationVersion:'usdt_6dp_v2',rate:0,grossAmount:0,commissionAmount:micros/1e6,paymentStatus:'pending',createdAt:pooledTime,updatedAt:pooledTime};
  await db.query('INSERT INTO alpha_exchange.commissions(id,seller_id,payment_status,payload,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$5)',[pooledId,pooledSeller,'pending',payload,pooledTime]);
  const a={id:pooledId+':applied',action:'commission_recorded',actorUserId:pooledSeller,targetUserId:pooledSeller,createdAt:pooledTime,newValue:{kind:'commission_shortfall_applied_v1',policy:'carry_forward_v1',sellerId:pooledSeller,commissionId:pooledId,deltaMicros:-micros}};
  await sourceAudit(db,a.id,'commission_recorded',pooledTime,a);
 }
 async function pooledRefusal(name,change,micros=4000000){
  await db.exec('BEGIN');let error;try{await change();await insertPooled(micros);await db.exec('SET CONSTRAINTS ALL IMMEDIATE');}catch(e){error=e;}finally{await db.exec('ROLLBACK');}
  assert.ok(error,name+' must be refused');assert.equal((await db.query('SELECT count(*)::int n FROM alpha_exchange.commissions WHERE id=$1',[pooledId])).rows[0].n,0);
  console.log('PASS standalone refusal: '+name+' ('+error.message+')');
 }
 await pooledRefusal('unrelated historical owner receipt cannot mask legacy positive debt',async()=>{
  const a={...s1.ledger,id:'legacy-source:shortfall',newValue:{...s1.ledger.newValue,sourceSettlementId:'legacy-source'}};
  await sourceAudit(db,a.id,'commission_recorded',a.createdAt,a);
 },6000000);
 await pooledRefusal('missing final settled audit',()=>db.query('DELETE FROM alpha_exchange.audit_logs WHERE id=$1',[s1.invoice.id+':settled']));
 await pooledRefusal('wrong positive source identity',()=>db.query("UPDATE alpha_exchange.audit_logs SET payload=jsonb_set(payload,'{newValue,sourceSettlementId}','\"forged\"') WHERE id=$1",[s1.ledger.id]));
 await pooledRefusal('forged paid-member allocation',()=>db.query("UPDATE alpha_exchange.commissions SET payload=jsonb_set(payload,'{paymentBatchSettlement,receivedMicros}','81000000') WHERE id=$1",[s1.feeId]));
 await pooledRefusal('forged positive APPLIED balance',async()=>{
  const a={id:'forged:applied',action:'commission_recorded',actorUserId:pooledSeller,targetUserId:pooledSeller,createdAt:oldTime,newValue:{kind:'commission_shortfall_applied_v1',policy:'carry_forward_v1',sellerId:pooledSeller,commissionId:'forged',deltaMicros:1000000}};
  await sourceAudit(db,a.id,'commission_recorded',oldTime,a);
 },5000000);
 await pooledRefusal('inflated carry exceeds exact outstanding ledger',async()=>{},5000000);
 await pooledRefusal('mixed legacy unpaid cohort',()=>db.query("INSERT INTO alpha_exchange.commissions(id,seller_id,payment_status,payload,created_at,updated_at) VALUES('mixed-unpaid',$1,'pending',$2,$3,$3)",[pooledSeller,{id:'mixed-unpaid',sellerId:pooledSeller,source:'trade',commissionAmount:5,paymentStatus:'pending',createdAt:oldTime},oldTime]));
 await db.exec('BEGIN');await insertPooled();await db.exec('COMMIT');
 assert.equal((await db.query('SELECT payload FROM alpha_exchange.commissions WHERE id=$1',[pooledId])).rows[0].payload.commissionAmount,4);
 console.log('PASS standalone birth: two real guarded owner receipts each short2 pool4; carry created after all genuine fees were already paid; APPLIED follows commission insert.');
 // A later verified shortfall must not invalidate an already-created carry's source history.
 await paidSource(3,144,new Date(Date.parse(pooledTime)+10000).toISOString());
 const pooledInvoice={id:'standalone-final',sellerId:pooledSeller,network:'BEP20',createdAt:pooledTime,expectedMicros:4000000,requestedMicros:4000000,dueMicros:4000000,checkoutPolicy:marker,onchainRoute:route(56),commissions:[{id:pooledId,dueMicros:4000000,createdAt:pooledTime}]};
 await audit(db,pooledInvoice,'issued');const pooledReceipt=obs(pooledInvoice,'0x'+'7'.repeat(64));
 await db.transaction(async tx=>{
  await tx.query("UPDATE alpha_exchange.commissions SET payment_status='paid',payload=payload||$1::jsonb WHERE id=$2",[{paymentStatus:'paid',paymentNetwork:'BEP20',paymentVerificationStatus:'verified',paymentSignature:pooledReceipt.signature,recipientWalletAddress:recipient,paidAt:new Date(Date.parse(pooledTime)+30000).toISOString(),paymentBatchSettlement:{batchId:pooledInvoice.id,signatureKey:pooledReceipt.receiptKey,groupReceivedMicros:4000000}},pooledId]);
  await audit(tx,pooledInvoice,'settled',{attribution:'seller_preissued_payment_reference',receipt:pooledReceipt});
 });
 assert.equal((await db.query('SELECT payment_status FROM alpha_exchange.commissions WHERE id=$1',[pooledId])).rows[0].payment_status,'paid');
 assert.equal((await db.query('SELECT received_micros FROM alpha_exchange.commission_evm_receipt_claims WHERE checkout_id=$1',[pooledInvoice.id])).rows[0].received_micros,4000000);
 console.log('PASS standalone settlement: future valid shortfall history does not reopen/block old carry; original4-USDT receipt closes it with canonical claim.');

 const id='carry-11111111111111111111111111111111', seller='full-carry-seller',peerId='full-carry-peer';
 const peerPayload={id:peerId,sellerId:seller,source:'admin_manual',checkoutPolicy:marker,createdAt:issueTime,paymentStatus:'pending',commissionAmount:84};
 const carryPayload={id,sellerId:seller,source:'tolerance_carry_forward',checkoutPolicy:marker,commissionCalculationVersion:'usdt_6dp_v2',rate:0,grossAmount:0,commissionAmount:.005748,paymentStatus:'pending',createdAt:issueTime,updatedAt:issueTime,paymentExpectedAmount:.005750,paymentExpectedAmountMode:'unique_v1',paymentExpectedAmountAssignedAt:issueTime};
 const applied={id:id+':applied',action:'commission_recorded',actorUserId:seller,targetUserId:seller,createdAt:issueTime,newValue:{kind:'commission_shortfall_applied_v1',policy:'carry_forward_v1',sellerId:seller,commissionId:id,deltaMicros:-5748}};
 await db.transaction(async tx=>{
  for(const p of [peerPayload,carryPayload])await tx.query('INSERT INTO alpha_exchange.commissions(id,seller_id,payment_status,payload,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$5)',[p.id,seller,'pending',p,issueTime]);
  await tx.query('INSERT INTO alpha_exchange.audit_logs(id,actor_user_id,target_user_id,created_at,payload,action) VALUES($1,$2,$2,$3,$4,$5)',[applied.id,seller,issueTime,applied,'commission_recorded']);
 });
 const combined={id:'full-carry-invoice',sellerId:seller,network:'BEP20',createdAt:issueTime,expectedMicros:84005748,requestedMicros:84005748,dueMicros:84005748,checkoutPolicy:marker,onchainRoute:route(56),commissions:[{id:peerId,dueMicros:84000000,createdAt:issueTime},{id,dueMicros:5748,createdAt:issueTime}]};
 await audit(db,combined,'issued');
 const receipt=obs(combined,'0x'+'c'.repeat(64));
 await db.transaction(async tx=>{
  const update={paymentStatus:'paid',paymentNetwork:combined.network,paymentVerificationStatus:'verified',paymentSignature:receipt.signature,recipientWalletAddress:recipient,paidAt:new Date(receipt.timestamp).toISOString(),paymentBatchSettlement:{batchId:combined.id,signatureKey:receipt.receiptKey,groupReceivedMicros:receipt.amountMicros}};
  for(const member of combined.commissions)await tx.query("UPDATE alpha_exchange.commissions SET payment_status='paid',payload=payload||$1::jsonb WHERE id=$2",[update,member.id]);
  await audit(tx,combined,'settled',{attribution:'seller_preissued_payment_reference',receipt});
 });
 const paid=await db.query('SELECT payment_status,payload FROM alpha_exchange.commissions WHERE seller_id=$1 ORDER BY id',[seller]);
 assert.equal(paid.rows.length,2);assert.ok(paid.rows.every(r=>r.payment_status==='paid'&&r.payload.paymentVerificationStatus==='verified'));
 assert.equal(paid.rows.reduce((sum,r)=>sum+Math.round(r.payload.commissionAmount*1e6),0),84005748);
 assert.equal((await db.query('SELECT count(*)::int n FROM alpha_exchange.commission_evm_receipt_claims WHERE checkout_id=$1',[combined.id])).rows[0].n,1);
 await assert.rejects(audit(db,{...combined,id:'duplicate-carry-checkout'},'issued'),/already has|does not match|not unpaid|payable|Unpaid|paid|ledger/i);
 console.log('PASS FULL SQL ledger: all prior receipt/route/namespace guards plus carry guard issue and settle exact84+.005748; paid records and one receipt claim verified; duplicate issuance rejected.');
 console.log('EVM receiving policy defaults off; invalid anchor/chain/coverage and forged receiver refused; original invoices are immutable; a hash may settle once per chain, a historical raw hash remains globally reserved, failed writes roll back.');
} finally {await db.close();}

}
