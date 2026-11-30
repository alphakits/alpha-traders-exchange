'use strict';
const {Client}=require('/app/node_modules/pg');
const {X509Certificate}=require('node:crypto');
const fs=require('node:fs');
const p=require('node:path');
const expected={project:'c3c9e98d-d371-40f8-91f0-63c9e7d0a262',environment:'c8e5aa0e-4dc1-4149-9926-770e502c4f98',service:'e995e76b-b2fe-48ff-a7c8-a96b49cc6709',dbProject:'pihtougaocftqvcfcdhj',pooler:'aws-0-eu-west-1.pooler.supabase.com',ca:'80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA'};
const guard=(ok,code)=>{if(!ok)throw Error(code)};
async function main(){
 const e=process.env;
 const id=e.RAILWAY_DEPLOYMENT_ID;guard(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id||'')&&e.RAILWAY_DEPLOYMENT_ID===id,'WRONG_DEPLOYMENT');
 guard(e.RAILWAY_PROJECT_ID===expected.project&&e.RAILWAY_ENVIRONMENT_ID===expected.environment&&e.RAILWAY_SERVICE_ID===expected.service,'WRONG_RAILWAY_RUNTIME');
 guard(e.NODE_ENV==='production'&&e.ALPHA_DEPLOYMENT_ENV==='production'&&!e.VERCEL&&e.ALPHA_EXCHANGE_FORCE_INMEMORY_REPOSITORY!=='1'&&e.ALPHA_E2E_TEST_SUPPORT!=='1'&&e.NEXT_PUBLIC_SITE_URL==='https://www.alphatraders.co.il'&&e.NEXT_PUBLIC_SUPABASE_URL==='https://'+expected.dbProject+'.supabase.co','WRONG_SERVICE_CONFIGURATION');
 guard(e.NODE_TLS_REJECT_UNAUTHORIZED!=='0'&&e.SUPABASE_DB_SSL!=='false','INSECURE_TLS');
 let db,ca;try{db=new URL(e.SUPABASE_DB_URL);ca=new X509Certificate(e.SUPABASE_DB_CA);}catch{throw Error('MISSING_DB_CONFIGURATION')}
 guard(['postgresql:','postgres:'].includes(db.protocol)&&db.hostname===expected.pooler&&db.port==='6543'&&db.pathname==='/postgres'&&db.username.endsWith('.'+expected.dbProject)&&db.password&&ca.fingerprint256===expected.ca,'WRONG_DATABASE');
 const client=new Client({host:db.hostname,port:6543,user:decodeURIComponent(db.username),password:decodeURIComponent(db.password),database:'postgres',ssl:{ca:ca.toString(),rejectUnauthorized:true,servername:db.hostname},connectionTimeoutMillis:7000,application_name:'alpha-private-inactive-fee-migration'});
 const manifest=JSON.parse(fs.readFileSync(p.join(__dirname,'expected.json'),'utf8'));
 const sql=fs.readFileSync(p.join(__dirname,'reviewed-schema-only.sql'));
 const hash=bytes=>require('node:crypto').createHash('sha256').update(bytes).digest('hex');
 guard(manifest.transactionSha256==='c2122de1ba71371296d76a0000946f831b733dc231d0df39fb49cd3f80c6f747'&&hash(sql)===manifest.transactionSha256,'MIGRATION_BYTES_CHANGED');
 const versions=manifest.versions.map(row=>row.version);
 async function history(){
   const rows=(await client.query("SELECT version,name, CASE WHEN cardinality(statements)=1 THEN encode(sha256(convert_to(statements[1],'UTF8')),'hex') END AS digest FROM supabase_migrations.schema_migrations WHERE version=ANY($1::text[]) ORDER BY version",[versions])).rows;
   if(rows.length===0)return false;
   guard(rows.length===5 && rows.every((row,i)=>row.version===versions[i]&&row.name===manifest.versions[i].name&&row.digest===manifest.versions[i].sha256),'PARTIAL_OR_MISMATCHED_HISTORY');
   return true;
 }
 async function verifySchema(){
   guard(await history(),'MISSING_VERSION_RECEIPTS');
   const q=await client.query(fs.readFileSync(p.join(__dirname,'installed-checks.sql'),'utf8'));
   const {history_retired,evm_enabled,...readiness}=q.rows[0]||{};
   guard(Object.keys(readiness).length===6 && Object.values(readiness).every(v=>v===true),'INSTALLED_SCHEMA_MISMATCH');
   return {historyRetired:history_retired,enabledEvmRails:Number(evm_enabled)};
 }
 try{
   await client.connect();
   await client.query('BEGIN READ ONLY');
   await client.query("SET LOCAL statement_timeout='12s'");
   await client.query("SET LOCAL lock_timeout='2s'");
   guard((await client.query("SHOW transaction_read_only")).rows[0]?.transaction_read_only==='on','READ_ONLY_UNCONFIRMED');
   const installed=await history();
   if(installed){
     const state=await verifySchema(); await client.query('ROLLBACK');
     console.log(JSON.stringify({privatePredeploy:true,deployment:id,installed:true,historyVerified:5,...state}));return;
   }
   const origin=(await client.query(fs.readFileSync(p.join(__dirname,'baseline-checks.sql'),'utf8'))).rows[0]||{};
   guard(Object.keys(origin).length===10&&Object.values(origin).every(v=>v===true),'BASELINE_CATALOG_MISMATCH');
   await client.query('ROLLBACK');
   console.log(JSON.stringify({privatePredeploy:true,deployment:id,readOnlyPreflightPassed:true,matchedCatalogChecks:10}));
   // The verified file contains BEGIN, an advisory transaction lock, repeated predecessor
   // checks, all five migrations and history receipts, inactive-policy checks and COMMIT.
   try{await client.query(sql.toString('utf8'));}catch(err){
     await client.query('ROLLBACK').catch(()=>{});throw err;
   }
   await client.query('BEGIN READ ONLY');
   const state=await verifySchema();await client.query('ROLLBACK');
   console.log(JSON.stringify({privatePredeploy:true,deployment:id,installed:true,historyVerified:5,...state}));
 } finally {await client.end();}
}
main().catch(e=>{const message=/^[A-Z_]{5,55}$/.test(e.message||'')?e.message:'PREFLIGHT_FAILED';console.error(message);process.exitCode=1;});
