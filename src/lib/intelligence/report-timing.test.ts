// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import type { Pool } from "pg";
import { Engine,sourceHealth } from "./engine";
import { marketPollers } from "./markets";
import { newsPollers } from "./news";
import { calendarPollers } from "./calendar";
import { successDelay, Meter, Transport } from "./transport";
import * as store from "./store";

const base=Date.parse("2026-12-16T12:00:00Z");
const iso=(delta:number)=>new Date(base+delta).toISOString();
const low={requests:10,maxCalls:1000,bytes:100,maxBytes:10000};
afterEach(()=>{ vi.useRealTimers();vi.restoreAllMocks(); });

it("measures read to read and does not add a twelve second write to a five minute wait",async()=>{
  vi.useFakeTimers().setSystemTime(base);
  const poll=vi.fn(async()=>({signals:[],refreshFloorSec:300}));
  const p={name:"Test news",intervalSec:120,rss:true,poll};
  const save=vi.spyOn(store,"saveBatch").mockImplementation(async()=>{vi.setSystemTime(base+12000);return 1;});
  const engine=new Engine({} as Pool,[p],[]);
  const health=sourceHealth(p.name);
  Object.assign(engine,{running:true, leaseDeadline:base+45000});
  await engine["poll"](p,health);
  expect(save).toHaveBeenCalledOnce();
  expect(health.lastSuccess).toBe(iso(12000));
  expect(health.nextAttempt).toBe(iso(300000));
  vi.setSystemTime(base+300000);
  Object.assign(engine,{leaseDeadline:base+345000});
  await engine["poll"](p,health);
  expect(health.pollGapSec).toBe(300);
  expect(health.nextAttempt).toBe(iso(600000));
  expect(save).toHaveBeenCalledOnce();
});

it("respects budget backoff after storage, even with a slow successful save",async()=>{
  vi.useFakeTimers().setSystemTime(base);
  vi.spyOn(Math,"random").mockReturnValue(0.5);
  vi.spyOn(store,"saveBatch").mockImplementation(async()=>{vi.setSystemTime(base+12000);return 1;});
  const p={name:"Test news",intervalSec:120,rss:true,poll:async()=>({signals:[]})};
  const engine=new Engine({} as Pool,[p],[]);
  engine.meter.bytes=engine.meter.maxBytes;
  Object.assign(engine,{running:true, leaseDeadline:base+45000});
  const h=sourceHealth(p.name);await engine["poll"](p,h);
  expect(Date.parse(h.nextAttempt!)).toBeGreaterThanOrEqual(base+132000);
});

it("holds the one-minute BLS release window only when funded and near an event",async()=>{
  vi.useFakeTimers().setSystemTime(base);
  const p=calendarPollers().find(x=>x.name==="BLS calendar")!;
  const calendar=(at:string)=>"BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART:"+at+"\nSUMMARY:Consumer Price Index\nEND:VEVENT\nEND:VCALENDAR";
  await p.poll(async()=>calendar("20261216T122000Z"));
  expect(p.intervalSec).toBe(60);
  expect(successDelay(p,100,low,base)).toBe(60000);
  expect(successDelay(p,100,{...low,requests:500},base)).toBeGreaterThanOrEqual(120000);
  await p.poll(async()=>calendar("20261219T122000Z"));
  expect(successDelay(p,100,low,base)).toBeGreaterThanOrEqual(1200000);
});

it("retains a valid publication outside the index ingestion window without replay",async()=>{
  const p=newsPollers().find(x=>x.name==="Al Jazeera news index")!;
  vi.useFakeTimers().setSystemTime(base);
  const url="https://www.aljazeera.com/news/2026/12/16/energy";
  const xml='<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:news="http://www.google.com/schemas/sitemap-news/0.9"><url><loc>'+url+'</loc><news:news><news:publication><news:name>Al Jazeera</news:name><news:language>en</news:language></news:publication><news:publication_date>'+iso(-14400000)+'</news:publication_date><news:title>Energy</news:title></news:news></url></urlset>';
  const engine=new Engine({} as Pool,[p],[]);
  vi.spyOn(engine.http,"reader").mockReturnValue(async()=>xml);
  const save=vi.spyOn(store,"saveBatch").mockResolvedValue(0);
  Object.assign(engine,{running:true,leaseDeadline:base+45000});
  const h=sourceHealth(p.name);await engine["poll"](p,h);
  expect(h.latestPublication).toBe(iso(-14400000));
  expect(save.mock.calls[0][1]).toEqual({signals:[]});
});

it("never classifies the UN daily timestamp as a measured latency or fresh alert",()=>{
  const item={category:"politics",kind:"report",source:"UN peace and security",url:"https://news.un.org/en/story/2026/12/1234567",headline:"Oil market report",publishedAt:iso(0)} as const;
  expect(store.eventFor(item,base+1000).latencyMs).toBeNull();
  expect(store.eventFor({...item,source:"BBC World"},base+1000).latencyMs).toBe(1000);
  expect(store.eventFor({...item,publishedAt:iso(500)},base+1000).latencyMs).toBe(500);
});

it.each([["",true],["  ",true],["not-a-date",false],["2026-12-16",false],["2026-12-17T01:00:00Z",false]])("resolves only empty primary dates from same-row dc:date %s",async(primary,ok)=>{
  vi.useFakeTimers().setSystemTime(base);
  const p=newsPollers().find(x=>x.name==="BBC Business")!;
  const data=await p.poll(async()=>'<rss xmlns:dc="http://purl.org/dc/elements/1.1/"><channel><item><title>Exports</title><link>https://www.bbc.co.uk/news/articles/cab3d4ef6gh7</link><pubDate>'+primary+'</pubDate><dc:date>'+iso(-120000)+'</dc:date></item></channel></rss>');
  expect(data.signals?.[0].publishedAt).toBe(ok?iso(-120000):null);
});

it.each(["European Commission","SEC litigation"])("ignores an embedded event clock without a publication timestamp for %s",async name=>{
  vi.useFakeTimers().setSystemTime(base);
  const p=newsPollers().find(x=>x.name===name)!;
  const url=name==="European Commission"?"https://ec.europa.eu/commission/presscorner/detail/en/example":"https://www.sec.gov/enforcement-litigation/litigation-releases/example";
  const data=await p.poll(async()=>'<rss><channel><item><title>Press notice</title><link>'+url+'</link><description><![CDATA[<time datetime="'+iso(-600000)+'">Meeting</time>]]></description></item></channel></rss>');
  expect(data.signals?.[0].publishedAt).toBeNull();
});
it("retains the preceding successful read and floor only for a newly observed news batch",async()=>{
  vi.useFakeTimers().setSystemTime(base);
  const p={name:"BBC World",rss:true,intervalSec:900,poll:async()=>({signals:[],refreshFloorSec:900})};
  const save=vi.spyOn(store,"saveBatch").mockResolvedValue(1);
  const engine=new Engine({} as Pool,[p],[]);
  Object.assign(engine,{running:true,leaseDeadline:base+45000});
  const h={...sourceHealth(p.name),lastReadAt:iso(-900000),lastSuccess:iso(-898000),refreshFloorSec:900};
  await engine["poll"](p,h);
  expect(save.mock.calls[0][6]).toEqual({previousReadAt:iso(-900000),floorSec:900});
  vi.setSystemTime(base+900000);Object.assign(engine,{leaseDeadline:base+945000});
  await engine["poll"](p,h);
  expect(save).toHaveBeenCalledOnce();
});

it("retries an already due feed at the end of a shared cooldown without faking a read or a failed attempt",async()=>{
  vi.useFakeTimers().setSystemTime(base);
  const p=newsPollers().find(x=>x.name==="BBC Business")!;
  const engine=new Engine({} as Pool,[p],[]);
  Object.assign(engine,{running:true,leaseDeadline:base+45000});
  const h={...sourceHealth(p.name),lastReadAt:iso(-900000),lastSuccess:iso(-899500),refreshFloorSec:900};
  const prior={...h};
  const send=vi.fn().mockResolvedValue(new Response('<rss><channel><ttl>15</ttl><item><title>Bank</title><link>https://www.bbc.co.uk/news/articles/cab3d4ef6gh7</link></item></channel></rss>'));
  Object.assign(engine.http,{request:send});
  vi.spyOn(store,"saveBatch").mockResolvedValue(1);
  engine.http.restoreCooldowns({"feeds.bbci.co.uk":base+20000});
  await engine["poll"](p,h);
  expect(send).not.toHaveBeenCalled();
  expect(h).toEqual({...prior,nextAttempt:iso(20000)});
  vi.setSystemTime(base+20000);
  await engine["poll"](p,h);
  expect(send).toHaveBeenCalledOnce();
  expect(h.pollGapSec).toBe(920);
  expect(h.nextAttempt).toBe(iso(920000));
});
it("defers a saturated queue without overriding the previous failure or time of successful receipt",async()=>{
  vi.useFakeTimers().setSystemTime(base);
  const p=newsPollers().find(x=>x.name==="BBC World")!;
  const engine=new Engine({} as Pool,[p],[]);
  Object.assign(engine,{running:true,leaseDeadline:base+45000});
  const h={...sourceHealth(p.name),failures:1,error:"HTTP 503",lastSuccess:iso(-960000),refreshFloorSec:900};
  const prior={...h};
  engine.http["slots"].set("feeds.bbci.co.uk",base+17000);
  await engine["poll"](p,h);
  expect(h).toEqual({...prior,nextAttempt:iso(17000)});
});
it.each([[429,20,900],[503,1800,1800]])("keeps publisher limits and retry-after for dispatched HTTP %i",async(status,retry,delay)=>{
  vi.useFakeTimers().setSystemTime(base);
  vi.spyOn(Math,"random").mockReturnValue(0);
  const p=newsPollers().find(x=>x.name==="BBC Business")!;
  const engine=new Engine({} as Pool,[p],[]);
  Object.assign(engine,{running:true,leaseDeadline:base+45000});
  Object.assign(engine.http,{request:vi.fn().mockResolvedValue(new Response(null,{status,headers:{"retry-after":String(retry)}}))});
  const h=sourceHealth(p.name);
  await engine["poll"](p,h);
  expect(h).toMatchObject({requests:1,failures:1,error:"HTTP "+status,nextAttempt:iso(delay*1000)});
});
it("does not commit a Kraken deviation band or a recovery until storage succeeds",async()=>{
  vi.useFakeTimers().setSystemTime(base);
  const p=marketPollers().find(x=>x.name==="Kraken USDT")!;
  const engine=new Engine({} as Pool,[p],[]);
  const h={...sourceHealth(p.name),lastSuccess:iso(-60000)};
  Object.assign(engine,{running:true,leaseDeadline:base+45000});
  let price="1.006", stamp=base-12000;
  vi.spyOn(engine.http,"reader").mockReturnValue(async()=>JSON.stringify({error:[],result:{USDTZUSD:[[price,"55",stamp/1000]]}}));
  const ok:string[]=[];let fail=true;
  const save=vi.spyOn(store,"saveBatch").mockImplementation(async(_pool,data)=>{
    expect(data).not.toHaveProperty("onSaved");
    if(fail)throw Error("storage");
    for(const s of data.signals??[])ok.push(s.externalId!);
    return 1;
  });
  const read=()=>engine["poll"](p,h);
  await read();expect(h.failures).toBe(1);
  fail=false;await read();expect(ok).toEqual(["peg:USDT:"+stamp]);
  stamp+=1000;await read();expect(ok).toHaveLength(1);
  price="1.000";stamp+=1000;fail=true;await read();expect(h.failures).toBe(1);
  fail=false;await read();expect(ok).toHaveLength(2);expect(ok[1]).toBe("recovery:USDT:"+stamp);
  stamp+=1000;await read();expect(ok).toHaveLength(2);expect(save).toHaveBeenCalledTimes(6);
});

it.each([["1",299],["6",360]])("uses only the remaining cache seconds after transfer with a %s minute RSS floor",async(ttl,expected)=>{
  const t=vi.spyOn(performance,"now").mockReturnValue(12000);
  const bytes=new TextEncoder().encode('<rss><channel><ttl>'+ttl+'</ttl><item><title>Bank</title><link>https://www.bleepingcomputer.com/news/security/credit/</link></item></channel></rss>');
  const body=new ReadableStream<Uint8Array>({pull(controller){t.mockReturnValue(22600);controller.enqueue(bytes);controller.close();}},{highWaterMark:0});
  const p=newsPollers().find(x=>x.name==="BleepingComputer")!;
  const response=new Response(body,{headers:{"cache-control":"max-age=600",age:"291"}});
  const reader=new Transport(new Meter(),vi.fn().mockResolvedValue(response)).reader(sourceHealth(p.name));
  expect((await p.poll(reader)).refreshFloorSec).toBe(expected);
});
it.each([["BBC World","https://www.bbc.co.uk/news/articles/cab3d4ef6gh7"],["BBC Business","https://www.bbc.co.uk/news/articles/cab3d4ef6gh7"],["BleepingComputer","https://www.bleepingcomputer.com/news/security/credit/"]])("does not promote a description clock to publication time for %s",async(name,url)=>{
  const p=newsPollers().find(x=>x.name===name)!;
  const result=await p.poll(async()=>'<rss><channel><item><title>Notice</title><link>'+url+'</link><description><![CDATA[<time datetime="'+iso(-600000)+'">Meeting</time>]]></description></item></channel></rss>');
  expect(result.signals?.[0].publishedAt).toBeNull();
});
