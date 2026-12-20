// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { chainPollers } from "./chain";
import { eventFor } from "./store";
import { Engine,sourceHealth } from "./engine";
import { Transport,Meter } from "./transport";
import type { Pool } from "pg";
import type { Read } from "./types";

const sample="dRPC • Ethereum transfer sample";
const source="Blockscout • USDC transfers";
const token="0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48";
const usdt="0xdac17f958d2ee523a2206206994597c13d831ec7";
const topic="0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const word=(n:string)=>"0x"+n.padStart(64,"0");
const from=word("1"),to=word("2");
const seconds=Math.floor(Date.now()/1000)-30;
const row={address:token,topics:[topic,from,to],removed:false,logIndex:"0x2",
  transactionHash:word("abcd"),blockNumber:"0xffe",blockHash:word("1234"),
  data:word((1000000*1000000).toString(16)),blockTimestamp:"0x"+seconds.toString(16)};
const poller=(name:string)=>chainPollers().find(p=>p.name===name)!;
afterEach(()=>{vi.unstubAllEnvs();vi.useRealTimers();});

const pair=()=>{
  const all=chainPollers();
  return {supply:all.find(p=>p.name==="dRPC • stablecoin supply")!,sample:all.find(p=>p.name===sample)!};
};
function supplyReader(chain="0x1",head="0x1000"):Read {
  return async(url,headers,body)=>{
    expect(url).toBe("https://eth.drpc.org");
    const {id,method,params}=JSON.parse(body!);
    expect(["eth_chainId","eth_blockNumber","eth_getLogs"]).toContain(method);
    if(method==="eth_getLogs")expect(params[0]).toMatchObject({fromBlock:"0xfa1",toBlock:"0x1000"});
    return JSON.stringify({id,jsonrpc:"2.0",result:method==="eth_chainId"?chain:method==="eth_blockNumber"?head:[]});
  };
}
async function runSample(read:Read) {
  const sources=pair();
  (await sources.supply.poll(supplyReader())).onSaved!();
  return sources.sample.poll(read);
}

function reader(logs:unknown[]):Read {
  return async(url,headers,body)=>{
    expect(url).toBe("https://eth.drpc.org");
    const {id,method,params}=JSON.parse(body!);
    expect(method).toBe("eth_getLogs");
    expect(params).toEqual([{address:[token,usdt],topics:[topic],fromBlock:"0xffe",toBlock:"0xffe"}]);
    return JSON.stringify({id,jsonrpc:"2.0",result:logs});
  };
}
it("samples exactly one recent Ethereum block, preserves timestamps and deduplicates across explorers",async()=>{
  const read=vi.fn(reader([row,{...row,logIndex:"0x3",address:usdt},{...row,logIndex:"0x4",data:word("1")},
    {...row,logIndex:"0x5",topics:[topic,word("0"),to]}]));
  const {signals}=await runSample(read);
  expect(read).toHaveBeenCalledOnce();
  expect(signals).toHaveLength(2);
  expect(signals![0]).toMatchObject({source:sample,category:"whale",publishedAt:new Date(seconds*1000).toISOString(),
    externalId:"eth:"+row.transactionHash+":2"});
  expect(signals![1].headline).toContain("USDT");
  expect(eventFor(signals![0],Date.now()).id).toBe(eventFor({...signals![0],source},Date.now()).id);
  expect(JSON.stringify(signals)).not.toContain(from);
});
it("never marks an empty block as an event or accepts a different chain",async()=>{
  expect((await runSample(reader([]))).signals).toEqual([]);
  const sources=pair();
  await expect(sources.supply.poll(supplyReader("0x38"))).rejects.toThrow();
  await expect(sources.supply.poll(supplyReader("0x1","0xffffffffffffff"))).rejects.toThrow();
  const read=vi.fn();
  await expect(sources.sample.poll(read)).rejects.toMatchObject({label:"Waiting for verified block"});
  expect(read).not.toHaveBeenCalled();
});
it("makes exactly four requests for both checks and cannot reuse a head before commit or after consumption",async()=>{
  const sources=pair(),supplyRead=vi.fn(supplyReader()),read=vi.fn(reader([row]));
  const batch=await sources.supply.poll(supplyRead);
  expect(supplyRead).toHaveBeenCalledTimes(3);
  await expect(sources.sample.poll(read)).rejects.toMatchObject({label:"Waiting for verified block"});
  batch.onSaved!();
  expect((await sources.sample.poll(read)).signals).toHaveLength(1);
  await expect(sources.sample.poll(read)).rejects.toMatchObject({label:"Waiting for verified block"});
  expect(read).toHaveBeenCalledOnce();
});
it.each([-1000,90_001])("defers a sample with a head aged %d ms without recording a success or failure",async age=>{
  const now=Date.now();
  vi.useFakeTimers().setSystemTime(now);
  const sources=pair();
  (await sources.supply.poll(supplyReader())).onSaved!();
  vi.setSystemTime(now+age);
  const engine=new Engine({} as Pool,[sources.sample],[]);
  Object.assign(engine,{running:true,leaseDeadline:Date.now()+45000});
  const health={...sourceHealth(sample),failures:1,error:"HTTP 429"};
  const prior={...health},request=vi.fn();
  Object.assign(engine.http,{request});
  await engine["poll"](sources.sample,health);
  expect(health).toEqual({...prior,nextAttempt:new Date(Date.now()+15_000).toISOString()});
  expect(request).not.toHaveBeenCalled();
});
it.each([5,900])("shares a full dRPC throttle interval and honors Retry-After %ds",async seconds=>{
  const send=vi.fn(async()=>new Response(null,{status:429,headers:{"retry-after":String(seconds)}}));
  const transport=new Transport(new Meter(),send);
  const start=Date.now();
  await expect(pair().supply.poll(transport.reader(sourceHealth("supply")))).rejects.toMatchObject({label:"HTTP 429"});
  expect(transport.cooldowns()["eth.drpc.org"]).toBeGreaterThanOrEqual(start+Math.max(seconds,360)*1000);
  await expect(transport.reader(sourceHealth(sample))("https://eth.drpc.org")).rejects.toMatchObject({label:"Provider cooldown"});
  expect(send).toHaveBeenCalledOnce();
});
it.each([{removed:true},{address:"0x1234"},{topics:[word("1"),from,to]},{topics:[topic,from]},{blockNumber:"0xffd"},
  {blockTimestamp:null},{blockTimestamp:"0x1"},{blockHash:"wrong"},{transactionHash:"not-verified"},{data:"0xf"}])(
  "rejects malformed or stale sampled logs %j",async change=>{
    await expect(runSample(reader([{...row,...change}]))).rejects.toThrow();
});
it("never mixes block versions or conflicting timestamps",async()=>{
  for(const change of [{blockHash:word("aa")},{blockTimestamp:"0x"+(seconds-1).toString(16)}])
    await expect(runSample(reader([row,{...row,...change,logIndex:"0x5"}]))).rejects.toThrow();
});
it("uses the official keyed Blockscout endpoint only when configured and does not publish keys",async()=>{
  const key="proapi_"+"a".repeat(32);
  vi.stubEnv("INTELLIGENCE_BLOCKSCOUT_API_KEY",key);
  const data=await poller(source).poll(async url=>{
    expect(url).toBe("https://api.blockscout.com/1/api/v2/tokens/"+token+"/transfers?apikey="+key);
    return JSON.stringify({items:[{token:{address_hash:token},total:{decimals:"6",value:"1000000000000"},
      from:{hash:"0x"+from.slice(-40)},to:{hash:"0x"+to.slice(-40)},transaction_hash:row.transactionHash,
      log_index:2,timestamp:new Date(seconds*1000).toISOString()}]});
  });
  expect(data.signals).toHaveLength(1);
  expect(JSON.stringify(data)).not.toContain(key);
  const denied=vi.fn(async(url:string)=>{throw Error(url);});
  await expect(poller(source).poll(denied)).rejects.toThrow("Blockscout data unavailable");
  expect(denied).toHaveBeenCalledOnce();
});
it("rejects malformed credentials without sending them",async()=>{
  vi.stubEnv("INTELLIGENCE_BLOCKSCOUT_API_KEY","invalid&another=value");
  const read=vi.fn();
  await expect(poller(source).poll(read)).rejects.toThrow();
  expect(read).not.toHaveBeenCalled();
});
