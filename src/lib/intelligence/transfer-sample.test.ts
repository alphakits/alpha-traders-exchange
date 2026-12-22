// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { chainPollers } from "./chain";
import { eventFor } from "./store";
import { Engine,sourceHealth } from "./engine";
import { Transport,Meter,Problem } from "./transport";
import type { Pool } from "pg";
import type { Read } from "./types";

const sample="PublicNode • Ethereum transfer sample";
const source="Blockscout • USDC transfers";
const token="0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48";
const usdt="0xdac17f958d2ee523a2206206994597c13d831ec7";
const topic="0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const word=(n:string)=>"0x"+n.padStart(64,"0");
const from=word("1"),to=word("2");
const seconds=Math.floor(Date.now()/1000)-30;
const row={transactionIndex:"0x0",address:token,topics:[topic,from,to],removed:false,logIndex:"0x2",
  transactionHash:word("abcd"),blockNumber:"0xffe",blockHash:word("1234"),
  data:word((1000000*1000000).toString(16)),blockTimestamp:"0x"+seconds.toString(16)};
const poller=(name:string)=>chainPollers().find(p=>p.name===name)!;
afterEach(()=>{vi.unstubAllEnvs();vi.useRealTimers();});

const publicRpc="https://ethereum-rpc.publicnode.com",drpc="https://eth.drpc.org";
const supply="Ethereum • stablecoin supply";
const forToken=(asset:string)=>"PublicNode • "+asset+" transfers";
const tx="0x"+"9".repeat(64);
const height=4096,hex=(n:number)=>"0x"+n.toString(16);
const digest=(n:number)=>n===height-2?row.blockHash:word(n.toString(16));

type Opts={chain?:string;head?:unknown;filter?:"USDC"|"USDT"|"supply";header?:Record<string,unknown>;bad?:string};
function reader(logs:unknown[],opts:Opts={}):Read {
  return async(url,headers,body)=>{
    expect(url===publicRpc || (opts.filter==="supply" && url===drpc)).toBe(true);
    expect(headers).toEqual({"Content-Type":"application/json"});
    const {id,method,params}=JSON.parse(body!);
    expect(["eth_chainId","eth_blockNumber","eth_getLogs","eth_getBlockByNumber"]).toContain(method);
    let result:unknown;
    if(method==="eth_getLogs"){
      if(opts.filter==="supply")expect(params[0]).toMatchObject({fromBlock:"0xfa1",toBlock:"0x1000",address:[token,usdt]});
      else expect(params).toEqual([{
        address:opts.filter==="USDC"?token:opts.filter==="USDT"?usdt:[token,usdt],topics:[topic],
        fromBlock:opts.filter?"0xffc":"0xffe",toBlock:opts.filter?"0xffd":"0xffe"
      }]);
      result=logs;
    }else if(method==="eth_chainId")result=opts.chain??"0x1";
    else if(method==="eth_blockNumber")result=opts.head??"0x1000";
    else {
      expect(params[1]).toBe(false);
      const n=params[0]==="latest"?height:Number(params[0]);
      result={number:hex(n),hash:digest(n),parentHash:digest(n-1),transactions:[row.transactionHash,tx],
        timestamp:hex(seconds+(n-height+2)*12),...opts.header};
    }
    return JSON.stringify({id,jsonrpc:"2.0",result,...(opts.bad===method?{error:{code:-1}}:{})});
  };
}
async function runSample(read:Read) { return poller(sample).poll(read); }

it("samples exactly one fresh block independently, verifies transaction positions and deduplicates across explorers",async()=>{
  const read=vi.fn(reader([row,{...row,logIndex:"0x3",address:usdt},{...row,logIndex:"0x4",data:word("1")},
    {...row,logIndex:"0x5",topics:[topic,word("0"),to]}]));
  const {signals,chainRead}=await runSample(read);
  expect(read).toHaveBeenCalledTimes(4);
  expect(signals).toHaveLength(2);
  expect(chainRead).toMatchObject({records:4,fromBlock:4094,toBlock:4094,provider:"PublicNode"});
  expect(signals![0]).toMatchObject({source:sample,category:"whale",publishedAt:new Date(seconds*1000).toISOString(),
    externalId:"eth:"+row.transactionHash+":2"});
  expect(signals![1].headline).toContain("USDT");
  expect(eventFor(signals![0],Date.now()).id).toBe(eventFor({...signals![0],source},Date.now()).id);
  expect(JSON.stringify(signals)).not.toContain(from);
});
it("requires a fresh header even on an empty sample and rejects RPC errors in HTTP 200",async()=>{
  expect((await runSample(reader([]))).signals).toEqual([]);
  for(const opts of [{chain:"0x38"},{head:"0xffffffffffffff"},{head:"0x00"},{header:{number:"0xffc"}},
      {header:{timestamp:hex(seconds-300)}},{header:{timestamp:hex(seconds+200)}},{header:{transactions:null}},
      {bad:"eth_getLogs"},{bad:"eth_getBlockByNumber"}])
    await expect(runSample(reader([],opts))).rejects.toThrow();
});
it.each(["USDC","USDT"] as const)("reads a separate bounded window for %s and dates missing log times only from matching headers",async filter=>{
  vi.stubEnv("INTELLIGENCE_BLOCKSCOUT_API_KEY","");
  const address=filter==="USDC"?token:usdt;
  const logs=[4092,4093].map(n=>({...row,blockHash:digest(n),blockNumber:hex(n),blockTimestamp:undefined,address,
    transactionIndex:n===4092?"0x0":"0x1",transactionHash:n===4092?row.transactionHash:tx}));
  const read=vi.fn(reader(logs,{filter}));
  const p=poller(forToken(filter)),result=await p.poll(read);
  expect(p.storageKey).toBe("Blockscout • "+filter+" transfers");
  expect(read).toHaveBeenCalledTimes(5);
  expect(result.chainRead).toMatchObject({provider:"PublicNode",records:2,fromBlock:4092,toBlock:4093});
  expect(result.signals?.map(s=>s.publishedAt)).toEqual([seconds-24,seconds-12].map(s=>new Date(s*1000).toISOString()));
  expect(result.signals?.every(s=>s.assets?.[0]===filter&&s.source===p.name)).toBe(true);
  await expect(p.poll(reader([{...logs[0],address:filter==="USDC"?usdt:token}],{filter}))).rejects.toThrow();
  await expect(p.poll(reader(logs,{filter,header:{parentHash:word("44")}}))).rejects.toThrow();
  await expect(p.poll(reader([row],{filter}))).rejects.toThrow();
});
it.each([{removed:true},{address:"0x1234"},{topics:[word("1"),from,to]},{topics:[topic,from]},{blockNumber:"0xffd"},
  {blockTimestamp:null},{blockTimestamp:"0x1"},{blockHash:"wrong"},{transactionHash:"not-verified"},{data:"0xf"},
  {transactionHash:tx},{transactionIndex:"0x1"},{timeStamp:hex(seconds+10)},{blockHash:word("aa")},{logIndex:"0x02"}])(
  "rejects malformed, mismatched and stale sampled logs %j",async change=>{
    await expect(runSample(reader([{...row,...change}]))).rejects.toThrow();
});
it("rejects duplicated indexes or conflicting timestamps and block hashes",async()=>{
  for(const change of [{logIndex:"0x2"},{blockHash:word("aa")},{blockTimestamp:hex(seconds-1)}])
    await expect(runSample(reader([row,{...row,logIndex:"0x5",...change}]))).rejects.toThrow();
});
it("respects host cooldowns after restart and validates the backup separately",async()=>{
  const mock=reader([],{filter:"supply"});
  const send=vi.fn(async(url:RequestInfo|URL,init?:RequestInit)=>{
    if(url===drpc)return new Response(null,{status:429,headers:{"retry-after":"900"}});
    return new Response(await mock(String(url),{"Content-Type":"application/json"},String(init?.body)));
  });
  const primary=new Transport(new Meter(),send);
  const start=Date.now();
  const data=await poller(supply).poll(primary.reader(sourceHealth(supply)));
  expect(data.chainRead).toMatchObject({provider:"PublicNode",fallback:"dRPC HTTP 429",records:0});
  expect(primary.cooldowns()["eth.drpc.org"]).toBeGreaterThanOrEqual(start+900_000);
  const resumed=new Transport(new Meter(),send);resumed.restoreCooldowns(primary.cooldowns());
  await expect(resumed.reader(sourceHealth(sample))(drpc)).rejects.toMatchObject({label:"Provider cooldown"});
  expect(send.mock.calls.filter(([url])=>url===drpc)).toHaveLength(1);
});
it("honors the six-minute spacing for dRPC failures, preserves primary errors and fails if both providers fail",async()=>{
  const send=vi.fn(async()=>new Response(null,{status:429,headers:{"retry-after":"5"}}));
  const transport=new Transport(new Meter(),send),start=Date.now();
  await expect(poller(supply).poll(transport.reader(sourceHealth(supply)))).rejects.toMatchObject({label:"HTTP 429"});
  expect(transport.cooldowns()["eth.drpc.org"]).toBeGreaterThanOrEqual(start+360000);
  expect(send).toHaveBeenCalledTimes(2);
  for(const label of ["Daily limit","Worker lease unavailable","HTTP 403"]){
    const read=vi.fn(async()=>{throw new Problem(label);});
    await expect(poller(supply).poll(read)).rejects.toMatchObject({label});
    expect(read).toHaveBeenCalledOnce();
  }
});
it("keeps supply on dRPC when healthy and does not retry bad data on another provider",async()=>{
  const read=vi.fn(reader([],{filter:"supply"}));
  expect((await poller(supply).poll(read)).chainRead?.provider).toBe("dRPC");
  expect(read.mock.calls.map(([url])=>url)).toEqual([drpc,drpc,drpc]);
  const invalid=vi.fn(reader([],{filter:"supply",chain:"0x38"}));
  await expect(poller(supply).poll(invalid)).rejects.toThrow();
  expect(invalid).toHaveBeenCalledOnce();
});
it("limits RPC destinations, methods, and headers to non-transaction requests",async()=>{
  const send=vi.fn(),read=new Transport(new Meter(),send).reader(sourceHealth(sample));
  const call=(method:string,params:unknown[])=>JSON.stringify({jsonrpc:"2.0",id:1,method,params});
  for(const url of [publicRpc+".invalid",publicRpc+"/?key=yes","http://ethereum-rpc.publicnode.com"]){
    await expect(read(url,{},call("eth_chainId",[]))).rejects.toMatchObject({label:"Invalid RPC destination"});
  }
  for(const body of [call("eth_sendTransaction",[]),call("eth_getBlockByNumber",["latest",true]),
    call("eth_getBlockByNumber",["pending",false]),call("eth_getBlockByNumber",[0,false])])
    await expect(read(publicRpc,{},body)).rejects.toMatchObject({label:"Invalid RPC method"});
  expect(send).not.toHaveBeenCalled();
});
it("never marks an unsaved observation or expired lease as healthy",async()=>{
  const current=poller(sample);
  for(const lost of [false,true]){
    const pool={connect:vi.fn(async()=>{throw Error("failed write");})};
    const engine=new Engine(pool as unknown as Pool,[current],[]);
    Object.assign(engine,{running:true,leaseDeadline:Date.now()+45000});
    const h=sourceHealth(sample);
    const p={...current,poll:async()=>{if(lost)engine.stop();return current.poll(reader([row]));}};
    await engine["poll"](p,h);
    expect(h.lastSuccess).toBeNull();
    expect(h.chainRead).toBeUndefined();
    expect(h.failures).toBe(lost?0:1);
    expect(pool.connect).toHaveBeenCalledTimes(lost?0:1);
  }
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
