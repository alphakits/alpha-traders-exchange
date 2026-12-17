// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import type { Pool } from "pg";
import { Engine,sourceHealth } from "./engine";
import { newsPollers } from "./news";
import { calendarPollers } from "./calendar";
import { successDelay } from "./transport";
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
