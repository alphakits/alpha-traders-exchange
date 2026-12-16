// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import type { Pool } from "pg";
import { BREAKING_WINDOW, localDay, staleQuote } from "./news-policy";
import { breaking, readBoard, selection, publicRelease } from "./member-board";

const now = Date.parse("2026-12-16T12:00:00.000Z");
const iso = (delta: number) => new Date(now + delta).toISOString();
const announcement = {
  current:true, historical:false, id:"d".repeat(64), source:"Federal Reserve", category:"macro",
  url:"https://www.federalreserve.gov/newsevents/test.htm?tracking=removed",
  kind:"official", severity:"high", score:75, title:"FOMC statement on interest rates",
  status:"confirmed", direction:"neutral", confidence:"high", published:iso(-60000), detectedAt:iso(-40000),
};
const pool = (...rows: unknown[])=>({ query:vi.fn(async()=>({rows})) }) as unknown as Pool;
afterEach(()=>{vi.useRealTimers()});

it("limits breaking alerts to fresh confirmed primary publications, with a safe projection",async()=>{
  vi.useFakeTimers().setSystemTime(now);
  const input=pool(announcement,{...announcement,id:"a".repeat(64),title:"FOMC statement on interest rates."});
  const result=await readBoard(input,selection(new URLSearchParams("view=breaking")));
  expect(result).toMatchObject({delayed:false,next:null,stories:[{topic:"rates",url:"https://www.federalreserve.gov/newsevents/test.htm"}]});
  expect(JSON.stringify(result)).not.toContain("detectedAt");
  expect(input.query).toHaveBeenCalledOnce();
});

it.each([
  {published:iso(-BREAKING_WINDOW)}, {published:iso(1)}, {detectedAt:iso(-80000)},
  {title:"Unconfirmed rate cut"}, {title:"Scheduled public meeting"}, {current:false},
  {historical:true}, {confidence:"medium"}, {score:65}, {kind:"report"}, {kind:"social"},
  {status:"developing"}, {status:"unconfirmed"}, {url:"https://example.org/"},
])("withholds unsafe or stale alerts %j",async override=>{
  vi.useFakeTimers().setSystemTime(now);
  expect((await breaking(pool({...announcement,...override}))).stories).toHaveLength(0);
});

it("keeps upcoming results and private forecasts out of market context",async()=>{
  vi.useFakeTimers().setSystemTime(now);
  const event={id:"e".repeat(64),title:"CPI",source:"BLS calendar",country:"US",at:iso(60000),
    major:true,url:"https://www.bls.gov/schedule",actual:"7",forecast:"5 (Trading Economics)"};
  expect(publicRelease(event)?.actual).toBeUndefined();
  const data=await readBoard(pool({current:true,agenda:[event],releases:[announcement,{...announcement,status:"developing"}]}),{view:"context"});
  if(!("releases" in data)) throw Error("missing release context");
  expect(data.releases).toHaveLength(1);
  expect(data.agenda).toHaveLength(1);
  expect(data.agenda[0]).not.toHaveProperty("forecast");
  expect(data.agenda[0]).not.toHaveProperty("actual");
});

it("distinguishes a weekend from a stale daily series and rejects future clock skew",()=>{
  const q={symbol:"S&P 500",source:"FRED daily",price:10,currency:"pts",at:"2026-12-13"};
  expect(staleQuote(q,now)).toBe(false);
  expect(staleQuote({...q,at:"2026-12-08"},now)).toBe(true);
  expect(staleQuote({...q,at:iso(30000)},now)).toBe(true);
  expect(staleQuote({...q,at:iso(-121000)},now)).toBe(true);
});

it("uses consecutive local midnights and accepts short and long calendar days",()=>{
  for(const stamp of [Date.parse("2026-03-27T13:00Z"),Date.parse("2026-10-25T13:00Z")]){
    const [start,end]=localDay(stamp);
    expect(new Date(start).getHours()).toBe(0);
    expect(new Date(end).getHours()).toBe(0);
    expect(start).toBeLessThan(stamp);
    expect(end).toBeGreaterThan(stamp);
    expect(selection(new URLSearchParams({view:"week",start:String(start),end:String(end)}),stamp)).toMatchObject({start,end});
  }
});

const weekly=()=>selection(new URLSearchParams("view=week&start="+(now-86400000)+"&end="+(now+1000)));
const wire={...announcement,source:"BBC Business",category:"news",kind:"report",status:"developing",published:iso(-1800000),
  title:"Energy market report",url:"https://www.bbc.co.uk/news/articles/cab3d4ef6gh7?source=test"};

it("marks recent late arrivals without exposing ingestion time, historical rows or raw fields",async()=>{
  vi.useFakeTimers().setSystemTime(now);
  const result=await readBoard(pool(wire),weekly());
  expect(result).toMatchObject({stories:[{lateArrival:true}]});
  expect(JSON.stringify(result)).not.toMatch(/detectedAt|historical|source=test/);
});
it.each([{historical:true},{historical:null},{detectedAt:iso(1)},{detectedAt:iso(-900000)},{published:iso(-300000)},
  {detectedAt:null},{status:"unconfirmed"},{current:false}])("does not promote other rows %j",async override=>{
  vi.useFakeTimers().setSystemTime(now);
  const result=await readBoard(pool({...wire,...override}),weekly());
  expect(JSON.stringify(result)).not.toContain("lateArrival");
});
it("deduplicates dated news revisions without collapsing distinct publications or losing original IDs",async()=>{
  vi.useFakeTimers().setSystemTime(now);
  const rows=[wire,{...wire,id:"b".repeat(64),title:"Edited market report",url:wire.url.split("?")[0]},
    {...wire,id:"a".repeat(64),published:iso(-1900000)}];
  for(const view of [weekly(),selection(new URLSearchParams("view=ticker"))]){
    const result=await readBoard(pool(...rows),view);
    const stories="stories" in result?result.stories:"highlights" in result?result.highlights:[];
    expect(stories.map(s=>s.id)).toEqual([rows[0].id,rows[2].id]);
  }
});
it("keeps distinct official announcements with a shared title",async()=>{
  vi.useFakeTimers().setSystemTime(now);
  const result=await breaking(pool(announcement,{...announcement,id:"e".repeat(64),source:"ECB",url:"https://www.ecb.europa.eu/press/pr/example.html"}));
  expect(result.stories).toHaveLength(2);
});
