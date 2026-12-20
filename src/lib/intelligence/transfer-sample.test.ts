// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { chainPollers } from "./chain";
import { eventFor } from "./store";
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
afterEach(()=>vi.unstubAllEnvs());

function reader(logs:unknown[],chain="0x1"):Read {
  return async(url,headers,body)=>{
    expect(url).toBe("https://eth.drpc.org");
    const {id,method,params}=JSON.parse(body!);
    expect(["eth_chainId","eth_blockNumber","eth_getLogs"]).toContain(method);
    if(method==="eth_getLogs")expect(params).toEqual([{address:[token,usdt],topics:[topic],fromBlock:"0xffe",toBlock:"0xffe"}]);
    return JSON.stringify({id,jsonrpc:"2.0",result:method==="eth_chainId"?chain:method==="eth_blockNumber"?"0x1000":logs});
  };
}
it("samples exactly one recent Ethereum block, preserves timestamps and deduplicates across explorers",async()=>{
  const read=vi.fn(reader([row,{...row,logIndex:"0x3",address:usdt},{...row,logIndex:"0x4",data:word("1")},
    {...row,logIndex:"0x5",topics:[topic,word("0"),to]}]));
  const {signals}=await poller(sample).poll(read);
  expect(read).toHaveBeenCalledTimes(3);
  expect(signals).toHaveLength(2);
  expect(signals![0]).toMatchObject({source:sample,category:"whale",publishedAt:new Date(seconds*1000).toISOString(),
    externalId:"eth:"+row.transactionHash+":2"});
  expect(signals![1].headline).toContain("USDT");
  expect(eventFor(signals![0],Date.now()).id).toBe(eventFor({...signals![0],source},Date.now()).id);
  expect(JSON.stringify(signals)).not.toContain(from);
});
it("never marks an empty block as an event or accepts a different chain",async()=>{
  expect((await poller(sample).poll(reader([]))).signals).toEqual([]);
  await expect(poller(sample).poll(reader([row],"0x38"))).rejects.toThrow();
});
it.each([{removed:true},{address:"0x1234"},{topics:[word("1"),from,to]},{topics:[topic,from]},{blockNumber:"0xffd"},
  {blockTimestamp:null},{blockTimestamp:"0x1"},{blockHash:"wrong"},{transactionHash:"not-verified"},{data:"0xf"}])(
  "rejects malformed or stale sampled logs %j",async change=>{
    await expect(poller(sample).poll(reader([{...row,...change}]))).rejects.toThrow();
});
it("never mixes block versions or conflicting timestamps",async()=>{
  for(const change of [{blockHash:word("aa")},{blockTimestamp:"0x"+(seconds-1).toString(16)}])
    await expect(poller(sample).poll(reader([row,{...row,...change,logIndex:"0x5"}]))).rejects.toThrow();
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
