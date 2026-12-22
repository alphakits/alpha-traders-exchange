// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Pool } from "pg";
import { breaking, readBoard, selection, weeklyItem } from "./member-board";
import { signalNames } from "./member-signals";

const now = Date.parse("2026-12-20T14:00:00Z");
const iso = (delta: number) => new Date(now + delta).toISOString();
const id = (n: number) => n.toString(16).padStart(64, "0");
const today = (extra = {}) => selection(new URLSearchParams({
  view:"week", today:"1", start:String(now - 420_000), end:String(now + 85_980_000), ...extra,
}), now);
const db = (...rows: unknown[]) => ({ query:vi.fn(async () => ({rows})) }) as unknown as Pool;
const wire = {
  current:true, historical:false, id:id(100), source:"DW World", category:"politics", kind:"report",
  title:"Energy market report", url:"https://www.dw.com/en/market/a-12345678/",
  status:"developing", confidence:"medium", published:iso(-180_000), detectedAt:iso(-40_000),
  severity:"high", score:75, amount:null, side:null, symbol:null,
};
const move = {
  ...wire, source:"Gold API", kind:"measurement", category:"price", status:"confirmed", confidence:"high",
  symbol:"XAU", url:"https://api.gold-api.com/price/XAU", title:"XAU/USD price up 0.25% in 91s", score:39, severity:"early-signal",
};
beforeEach(() => {vi.useFakeTimers().setSystemTime(now);});
afterEach(() => {vi.useRealTimers();});

it("shows a DW article with a trailing slash once across caption, slug, query and URL variants",async () => {
  const clean = wire.url.slice(0,-1);
  const input = db({...wire,url:wire.url+"?ref=test"}, {...wire,id:id(101),url:clean},
    {...wire,id:id(102),url:clean.replace("/market/", "/revision/"),title:"Corrected caption"},
    {...wire,id:id(103),url:wire.url.replace("12345678","12345679")});
  for (const view of [today(),selection(new URLSearchParams("view=ticker"))]) {
    const data=await readBoard(input,view);
    const stories="stories" in data ? data.stories : "highlights" in data ? data.highlights : [];
    expect(stories.map(s=>s.id)).toEqual([wire.id,id(103)]);
    expect(stories[0]).toMatchObject({url:wire.url,status:"developing"});
  }
  for(const url of [wire.url+"extra",wire.url+"/",wire.url.replace(".com",".com.example.org"),wire.url.replace("/a-","/v-")])
    expect(weeklyItem({...wire,url},now)).toBeNull();
});

it.each([
  ["SEC releases","newsroom/press-releases/2026-"],
  ["SEC litigation","enforcement-litigation/litigation-releases/lr-"],
])("distinguishes numbered %s with identical headlines and collapses edits of the same URL", async(source,path)=>{
  const item={...wire,source,kind:"official",category:"regulation",status:"confirmed",confidence:"high",
    title:"Enforcement action",url:"https://www.sec.gov/"+path+"101"};
  const result=await breaking(db(item,{...item,id:id(101),url:item.url+"/?ref=test",title:"Revised enforcement action"},
    {...item,id:id(102),url:"https://www.sec.gov/"+path+"102"}));
  expect(result.stories.map(s=>s.id)).toEqual([item.id,id(102)]);
});

it.each(["USDC","USDT"])("includes exact Kraken recovery and deviation measurements for %s",symbol=>{
  const item={...move,source:"Kraken",category:"stablecoin",symbol,url:"https://api.kraken.com/0/public/Trades?private=true",
    title:symbol+"/USD returned within 0.1% of peg",score:42,severity:"moderate"};
  expect(weeklyItem(item,now)).toMatchObject({topic:"peg",symbol,pegRecovered:true,url:"https://api.kraken.com/0/public/Trades?pair="+symbol+"USD&count=1"});
  expect(weeklyItem({...item,title:symbol+"/USD peg deviation -0.210%"},now)).toMatchObject({topic:"peg",symbol,value:-0.21});
  for (const change of [{title:"ETH/USD returned within 0.1% of peg"}, {title:symbol+"/USD returned within 1% of peg"},
    {url:item.url.replace(".com",".com.invalid")},{symbol:"ETH"},{status:"developing"}])
    expect(weeklyItem({...item,...change},now)).toBeNull();
});

it("admits only bounded XAU/USD movement templates from Gold API",()=>{
  expect(weeklyItem(move,now)).toMatchObject({topic:"price",symbol:"XAU",value:0.25,seconds:91});
  expect(weeklyItem({...move,title:"XAU/USD price down 1.21% in 300s"},now)?.value).toBe(-1.21);
  for (const change of [{url:move.url+"/more"},{url:move.url.replace(".com",".com.invalid")},{symbol:"BTC"},
    {title:"XAU/USDT price up 0.25% in 91s"},{title:"XAU/USD price up 0.25% in 301s"},
    {title:"XAU/USD price up 0.19% in 91s"},{title:"XAU/USD price down 100.10% in 91s"}])
    expect(weeklyItem({...move,...change},now)).toBeNull();
});

const burst=Array.from({length:81},(_,i)=>({...move,id:id(i),source:"Binance spot",symbol:"BTC",
  title:"BTC/USDT price up 0.55% in 32s",url:"https://www.binance.com/en/trade/BTC_USDT",published:iso(-1000-i)}));
const report={...wire,url:wire.url.slice(0,-1),arrival:true,timely:true};

it("keeps up to two on-time reports visible behind 81 measurements without changing the seek cursor",async()=>{
  const pool=db(...burst,report,{...report,id:id(101),url:wire.url}, {...report,id:id(102),url:wire.url.replace("12345678","12345679")},
    {...report,id:id(103),url:wire.url.replace("12345678","12345680")});
  const result=await readBoard(pool,today());
  if(!("stories" in result))throw Error("week");
  expect(pool.query).toHaveBeenCalledOnce();
  expect(result.stories.map(s=>s.id)).toEqual(burst.slice(0,80).map(s=>s.id));
  expect(result.next).toBe((now-1079)+"_"+id(79));
  expect(result.reports?.map(s=>s.id)).toEqual([wire.id,id(102)]);
  expect(JSON.stringify(result.reports)).not.toMatch(/lateArrival|detectedAt|historical|timely/);
  expect(result.arrivals).toBeUndefined();
});

it("never supplements a filtered, delayed, cursor, or archive page with timely reports",async()=>{
  for(const params of [{high:"1"},{topic:"world"},{q:"Energy"},{cursor:(now-1000)+"_"+id(79)},{today:"0"}]){
    expect(await readBoard(db(...burst,report),today(params))).not.toHaveProperty("reports");
  }
  for(const change of [{historical:true},{detectedAt:iso(1)},{detectedAt:iso(-200_000)},{current:false},{published:iso(-361_000)},
    {published:iso(-345_000),detectedAt:iso(-1000)},{status:"unconfirmed"},{url:"https://example.org"},
    {source:"UN peace and security",url:"https://news.un.org/en/story/2026/12/123456",published:"2026-12-20T12:00:00.000Z"}]){
    expect(await readBoard(db(...burst,{...report,...change}),today())).not.toHaveProperty("reports");
  }
  expect(await readBoard(db(wire,...burst,report),today())).not.toHaveProperty("reports");
  const rollover=today({start:String(now-100000),end:String(now+86_300_000)});
  expect(await readBoard(db(...burst,report),rollover)).not.toHaveProperty("reports");
});

it("uses the same bounded calendar health check for the shared market context and global calendar",async()=>{
  const pool=db({current:false,agenda:[],releases:[]});
  for(const view of ["context","calendar"] as const){
    const data=await readBoard(pool,{view});
    expect(data.delayed).toBe(true);
    const [sql,args]=vi.mocked(pool.query).mock.calls.at(-1)! as unknown as [string,unknown[]];
    expect(sql).toContain("nextAttempt");
    expect(sql).toContain("140 minutes");
    expect(args.at(-1)).toHaveLength(7);
  }
});

it.each(["USDC","USDT"].flatMap(symbol=>[
  "Blockscout • "+symbol+" transfers","PublicNode • "+symbol+" transfers",
  "dRPC • Ethereum transfer sample","PublicNode • Ethereum transfer sample",
].map(source=>({symbol,source}))))("accepts only validated $symbol transfers and flows from $source",({symbol,source})=>{
  const url="https://eth.blockscout.com/tx/0x"+"ab".repeat(32);
  const whale={...move,symbol,source,url:url+"?tab=logs",category:"whale",
    title:"Ethereum • "+symbol+" transfer of 1,000,000.000001 "+symbol,detail:"internal note",from:"raw address"};
  const flow={...whale,category:"flows",kind:"report",title:"Ethereum • 100,000 "+symbol+" outflow from Kraken-labeled address and inflow to Coinbase Prime-labeled address"};
  const wrong=symbol==="USDC"?"USDT":"USDC";
  expect(signalNames).toContain(source);
  expect(weeklyItem(whale,now)).toMatchObject({source,symbol,url,topic:"whale",status:"confirmed"});
  expect(weeklyItem(flow,now)).toMatchObject({source,symbol,url,topic:"flows",status:"developing",confidence:"medium"});
  expect(JSON.stringify(weeklyItem(whale,now))).not.toMatch(/raw address|tab=|internal note/);
  for(const variant of [
    {...whale,category:"stablecoin",title:whale.title.replace("transfer","mint")},
    {...whale,category:"stablecoin",title:whale.title.replace("transfer","burn")},
    {...whale,title:whale.title.replace("1,000,000.000001","999,999.999999")},
    {...whale,title:whale.title+" 0x"+"10".repeat(20)},
    {...whale,title:whale.title.replace("000001","0000001")},
    {...whale,symbol:"ETH"},{...whale,symbol:wrong},
    {...whale,url:url.replace(".com",".com.example.org")},{...whale,url:url.slice(0,-1)},
    {...whale,source:"dRPC • stablecoin supply"},{...whale,kind:"report"},
    {...whale,source:"PublicNode • stablecoin supply"},{...flow,source:"PublicNode • stablecoin supply"},
    {...whale,source:"PublicNode • "+wrong+" transfers"},{...flow,source:"PublicNode • "+wrong+" transfers"},
    {...whale,source:"Blockscout • "+wrong+" transfers"},{...whale,source:source+" copy"},
    {...flow,title:flow.title.replace("100,000","99,999")},{...flow,title:flow.title.replace("Kraken","Unknown")},
    {...flow,kind:"measurement"},{...flow,category:"whale"},
  ])expect(weeklyItem(variant,now)).toBeNull();
});

it.each(["dRPC • stablecoin supply","PublicNode • stablecoin supply"])("keeps %s limited to verified supply measurements",source=>{
  const url="https://eth.blockscout.com/tx/0x"+"ab".repeat(32);
  expect(signalNames).toContain(source);
  for(const symbol of ["USDC","USDT"])for(const action of ["mint","burn"]){
    const row={...move,source,symbol,url:url+"?tab=logs",category:"stablecoin",score:42,severity:"moderate",
      title:"Ethereum • "+symbol+" "+action+" of 50,000 "+symbol};
    expect(weeklyItem(row,now)).toMatchObject({source,symbol,url,topic:"supply",status:"confirmed"});
    for(const change of [{source:source+" copy"},{kind:"report"},{category:"whale"},{symbol:"ETH"},
      {url:url.replace("eth.blockscout.com","ethereum-rpc.publicnode.com")},{title:row.title.replace("50,000","49,999.999999")},
      {title:row.title.replace(symbol,symbol==="USDT"?"USDC":"USDT")}])
      expect(weeklyItem({...row,...change},now)).toBeNull();
  }
});

it("checks FRED source health separately for each projected daily quote",async()=>{
  const equity={source:"FRED daily",symbol:"S&P 500",price:6000,currency:"pts",at:"2026-12-18"};
  const daily={payload:equity,failures:"0",lastSuccess:iso(-3*3600_000)};
  const crypto={source:"Binance spot",symbol:"BTC",price:10000,currency:"USDT",at:iso(-1000)};
  const pool=db({...daily,current:true},{...daily,failures:"1"},{...daily,lastSuccess:iso(-3*3600_000-1)},
    {...daily,lastSuccess:iso(10_001)},{...daily,lastSuccess:"invalid"},{payload:equity},{payload:crypto,failures:"1"});
  const data=await readBoard(pool,{view:"markets"});
  if(!("quotes" in data))throw Error("quotes");
  expect(data.delayed).toBe(false);
  expect(data.quotes).toEqual([equity,...Array(5).fill({...equity,sourceDelayed:true}),crypto]);
  expect(JSON.stringify(data)).not.toMatch(/lastSuccess|failures/);
});
