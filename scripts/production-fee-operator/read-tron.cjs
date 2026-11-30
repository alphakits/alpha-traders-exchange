if(!require('./diagnostic-scope.cjs')(process.env))process.exit(0);
// Read-only public egress probe. It ignores environment credentials and customer addresses.
const sleep=ms=>new Promise(ok=>setTimeout(ok,ms));const url="https://api.trongrid.io",token="TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";
async function sample(n){
 const start=Date.now(),result={sample:n,head:0,index:0,receipt:0,ms:0,retrySeconds:0};
 async function call(part,path,body){const r=await fetch(url+path,{method:body?"POST":"GET",headers:body?{"Content-Type":"application/json"}:{},body:body?JSON.stringify(body):undefined,redirect:"error",signal:AbortSignal.timeout(8000)});
  result[part]=r.status; if(!r.ok){const v=r.headers.get("retry-after");if(v){const t=/^[0-9]+$/.test(v)?Number(v):Math.ceil((Date.parse(v)-Date.now())/1000);if(Number.isFinite(t))result.retrySeconds=Math.max(0,t);}throw Error("provider");}
  return r.json();}
 try{const head=await call("head","/walletsolidity/getnowblock",{});const tx=head.transactions?.[0]?.txID;
 if(!/^[a-f0-9]{64}$/i.test(tx||"")||!Number.isSafeInteger(head.block_header?.raw_data?.number)||Math.abs(Date.now()-head.block_header.raw_data.timestamp)>180000)throw Error("finality");
 await sleep(2000);const index=await call("index","/v1/accounts/"+token+"/transactions/trc20?only_confirmed=true&only_to=true&limit=1&contract_address="+token);
 if(!index.success||!Array.isArray(index.data))throw Error("index");await sleep(2000);
 const receipt=await call("receipt","/walletsolidity/gettransactioninfobyid",{value:tx});result.verified=receipt.id===tx&&receipt.blockNumber===head.block_header.raw_data.number;
 }catch{result.verified=false;}result.ms=Date.now()-start;console.log("ALPHA_PRIVATE_TRON "+JSON.stringify(result));return result;}
async function runTron(){for(let n=1;n<=6;n++){const started=Date.now(),r=await sample(n);if(n<6)await sleep(Math.max(0,started+60000-Date.now(),r.retrySeconds*1000));}}
if(require.main===module)runTron().catch(()=>{console.error("ALPHA_PRIVATE_TRON_UNAVAILABLE");process.exitCode=1;});
module.exports={runTron};
