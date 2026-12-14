'use strict';
const p=require('node:path'),{X509Certificate}=require('node:crypto');
const {createRequire}=require('node:module');
if(!require('./diagnostic-scope.cjs')(process.env))process.exit(0);
const root='/app', req=createRequire(p.join(root,'package.json'));
const {Client}=req('pg');
const guard=(ok,tag)=>{if(!ok)throw Error(tag)};
const realLog=console.log.bind(console);let phase='scope';
async function main(){
 const e=process.env;
 guard(e.RAILWAY_PROJECT_ID==='c3c9e98d-d371-40f8-91f0-63c9e7d0a262'&&e.RAILWAY_ENVIRONMENT_ID==='c8e5aa0e-4dc1-4149-9926-770e502c4f98'&&e.RAILWAY_SERVICE_ID==='e995e76b-b2fe-48ff-a7c8-a96b49cc6709'&&e.RAILWAY_DEPLOYMENT_ID===process.argv[2]&&e.NODE_ENV==='production'&&e.ALPHA_DEPLOYMENT_ENV==='production'&&e.ALPHA_E2E_TEST_SUPPORT!=='1'&&e.ALPHA_EXCHANGE_FORCE_INMEMORY_REPOSITORY!=='1'&&e.ALPHA_EXCHANGE_COMMISSION_CHECKOUT_V1==='1','WRONG_RUNTIME');
 const url=new URL(e.SUPABASE_DB_URL),ca=new X509Certificate(e.SUPABASE_DB_CA);
 guard(url.hostname==='aws-0-eu-west-1.pooler.supabase.com'&&url.port==='6543'&&url.pathname==='/postgres'&&url.username.endsWith('.pihtougaocftqvcfcdhj')&&ca.fingerprint256==='80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA'&&e.NODE_TLS_REJECT_UNAUTHORIZED!=='0','WRONG_DATABASE');
 const client=new Client({host:url.hostname,port:6543,user:decodeURIComponent(url.username),password:decodeURIComponent(url.password),database:'postgres',ssl:{ca:ca.toString(),rejectUnauthorized:true,servername:url.hostname},connectionTimeoutMillis:6000,application_name:'alpha-private-checkout-readonly'});
 const previous={recipient:e.ALPHA_EXCHANGE_TRUST_WALLET_TRC20_RECEIVE_ADDRESS,activated:e.ALPHA_EXCHANGE_TRUST_WALLET_TRC20_ACTIVATED_AT};
 const reported={privateWorkflowRead:true,readOnly:true,live:{rows:0,readable:0,protected:0,offeredRoutes:0},rehearsal:{rows:0,held:0,protected:0}};
 const originalConsole={log:console.log,warn:console.warn,error:console.error,info:console.info};
 // No application-level record, ID, amount, address or diagnostic message is emitted.
 for(const method of Object.keys(originalConsole))console[method]=()=>{};
 try{
  phase='connection';await client.connect();await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await client.query("SET LOCAL statement_timeout='12s'");await client.query("SET LOCAL lock_timeout='2s'");
  guard((await client.query("SHOW transaction_read_only")).rows[0].transaction_read_only==='on','READ_ONLY_UNCONFIRMED');
  const readOnlyPool={query:async(q,args)=>{const sql=typeof q==='string'?q:q.text;guard(/^\s*(SELECT|WITH)\b/i.test(sql),'NON_READ_REQUESTED');return client.query(q,args);},connect:()=>{throw Error('MUTABLE_CONNECTION_UNAVAILABLE')}};
  global.__alphaTradersRuntimeDbPool=readOnlyPool;
  phase='load_bundle';const server=p.join(root,'.next/server');
  await req(p.join(server,'app/api/alpha-exchange/commissions/checkout/route.js'));
  const runtime=req(p.join(server,'webpack-runtime.js'));
  const hits=Object.entries(runtime.m).filter(([,f])=>f.toString().includes('Automatic checkout storage guards are unavailable')&&f.toString().includes('Durable checkout storage is required'));
  guard(hits.length===1,'COMPILED_RUNTIME_UNRESOLVED');const exports=await runtime(Number(hits[0][0]));const funcs=Object.values(exports).filter(x=>typeof x==='function');guard(funcs.length===1,'COMPILED_RUNTIME_EXPORT_CHANGED');
  const getService=funcs[0];
  phase='ledger_cohort';const sellers=(await client.query("SELECT seller_id,count(*)::int AS entries FROM alpha_exchange.commissions WHERE payment_status IS DISTINCT FROM 'paid' GROUP BY seller_id")).rows;
  guard(sellers.every(r=>typeof r.seller_id==='string'&&r.entries>0),'INVALID_HISTORICAL_COHORT');
  const subset=await client.query("SELECT bool_and(NOT(payload ?| ARRAY['onchainRoute','checkoutPolicy'])) AS unmarked FROM alpha_exchange.commissions WHERE payment_status IS DISTINCT FROM 'paid'");
  guard(subset.rows[0]?.unmarked===true,'COHORT_MIXED');
  phase='registry';const registry=await client.query("SELECT count(*)=2 AND bool_and(recipient='0x0392a8E26894FA0cF6fAC4E74b8009E3860cf4FF' AND ((network='ERC20' AND chain_id=1 AND decimals=6 AND contract='0xdac17f958d2ee523a2206206994597c13d831ec7') OR (network='BEP20' AND chain_id=56 AND decimals=18 AND contract='0x55d398326f99059ff775485246999027b3197955'))) AS pinned FROM alpha_exchange.commission_evm_rail_policy");
  reported.databaseEvmRailsPinned=registry.rows[0]?.pinned===true;
  const owner='TMJSbY4sKzPn5rDbnuDPwCuuqrS3SiC63Z';
  for(const lane of ['live','rehearsal']){
   if(lane==='rehearsal'){
     // Process-local only; the PostgreSQL connection is read-only and the serving web process is untouched.
     e.ALPHA_EXCHANGE_TRUST_WALLET_TRC20_RECEIVE_ADDRESS=owner;
     e.ALPHA_EXCHANGE_TRUST_WALLET_TRC20_ACTIVATED_AT=new Date(Date.now()-30000).toISOString();
   }
   phase=lane+'_service';const service=await getService();guard(typeof service.state==='function','WORKFLOW_ENTRY_MISSING');
   for(const row of sellers){reported[lane].rows+=row.entries;
    try{phase=lane+'_state';const state=await service.state(row.seller_id);guard(state.pendingCount>=row.entries,'STATE_COUNT_MISMATCH');if(lane==='live'){reported.live.readable+=row.entries;if(state.checkout||state.allowedNewNetworks?.length)reported.live.offeredRoutes+=row.entries;}else{guard(state.legacyPaymentInstructionsRetired===true&&state.checkout===null&&Array.isArray(state.allowedNewNetworks)&&!state.allowedNewNetworks.length&&!state.canChangeNetwork,'HISTORICAL_HOLD_FAILED');reported.rehearsal.held+=row.entries;}}
    catch(error){if(error.code==='seller_required'){reported[lane].protected+=row.entries;continue;}throw error;}
   }
  }
  guard(reported.databaseEvmRailsPinned&&reported.rehearsal.rows===reported.rehearsal.held+reported.rehearsal.protected,'AGGREGATE_MISMATCH');
  await client.query('ROLLBACK');return reported;
 }finally{await client.query('ROLLBACK').catch(()=>{});await client.end().catch(()=>{});delete global.__alphaTradersRuntimeDbPool;
 for(const [key,method] of Object.entries(originalConsole))console[key]=method;
 for(const [key,v] of [['ALPHA_EXCHANGE_TRUST_WALLET_TRC20_RECEIVE_ADDRESS',previous.recipient],['ALPHA_EXCHANGE_TRUST_WALLET_TRC20_ACTIVATED_AT',previous.activated]]){if(v===undefined)delete e[key];else e[key]=v;}}
}
main().then(report=>{realLog('ALPHA_PRIVATE_WORKFLOW '+JSON.stringify(report));process.exit(0)}).catch(err=>{realLog('ALPHA_PRIVATE_WORKFLOW '+JSON.stringify({privateWorkflowRead:false,phase,condition:/^[A-Z_]{4,70}$/.test(err.message||'')?err.message:(/^\w{5}$/.test(err.code||'')?err.code:'WORKFLOW_READ_UNCONFIRMED')}));process.exit(1)});
