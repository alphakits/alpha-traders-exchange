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
  expect(staleQuote({...q,sourceDelayed:true},now)).toBe(true);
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

const todayQuery=()=>selection(new URLSearchParams("view=week&today=1&start="+(now-420000)+"&end="+(now+85980000)),now);
it("surfaces recent delayed reports across midnight in one read while keeping archive rows and cursors separate",async()=>{
  vi.useFakeTimers().setSystemTime(now);
  const recent={...wire,id:"f".repeat(64),arrival:true};
  const db=pool(recent,announcement);
  const result=await readBoard(db,todayQuery());
  expect(db.query).toHaveBeenCalledOnce();
  expect(result).toMatchObject({stories:[{id:announcement.id}],arrivals:[{id:recent.id,lateArrival:true,publishedAt:wire.published}],next:null});
  expect(JSON.stringify(result)).not.toMatch(/detectedAt|historical|source=test/);
  expect(await readBoard(pool(recent),weekly())).toMatchObject({stories:[],next:null});
});
it("does not let rejected, old, historical, duplicate or untrusted arrivals take a supplement slot",async()=>{
  vi.useFakeTimers().setSystemTime(now);
  const blocked=[{current:false},{detectedAt:iso(1)},{detectedAt:iso(-900000)},{published:iso(-86400001)},
    {historical:true},{published:iso(-90000)},{status:"unconfirmed"},{url:"https://invalid.example/"}]
    .map(row=>({...wire,arrival:true,...row}));
  const query=todayQuery();
  for(const candidate of blocked)expect(JSON.stringify(await readBoard(pool(candidate),query))).not.toContain(wire.id);
  const current={...wire,published:iso(-400000)};
  const result=await readBoard(pool(current,{...current,arrival:true,id:"e".repeat(64)}),query);
  expect(JSON.stringify(result)).not.toContain("e".repeat(64));
});
it("keeps all 80 chronological stories and the original next cursor even with extra late reports",async()=>{
  vi.useFakeTimers().setSystemTime(now);
  const news=Array.from({length:81},(_,i)=>({...announcement,id:i.toString(16).padStart(64,"0"),published:iso(-1000-i)}));
  const result=await readBoard(pool(...news,{...wire,arrival:true}),todayQuery());
  if(!("stories" in result))throw Error("week");
  expect(result.stories).toHaveLength(80);
  expect(result.next).toBe((now-1079)+"_"+news[79].id);
  expect(result).toMatchObject({arrivals:[{id:wire.id}]});
});
it("stops a slow rejected scan before starting another batch",async()=>{
  vi.useFakeTimers().setSystemTime(now);
  const query=vi.fn(async()=>{vi.setSystemTime(Date.now()+8100);return {rows:Array(160).fill({...wire,status:"invalid"})};});
  await expect(readBoard({query} as unknown as Pool,weekly())).rejects.toThrow();
  expect(query).toHaveBeenCalledOnce();
});
it("keeps a revised public story at a page boundary from appearing twice",async()=>{
  vi.useFakeTimers().setSystemTime(now);
  const query=selection(new URLSearchParams("view=week&start="+(now-86400000)+"&end="+(now+1000)+"&cursor="+(now-1800000)+"_"+wire.id),now);
  const result=await readBoard(pool(wire,{...announcement,id:"c".repeat(64),published:wire.published},
    {...wire,id:"b".repeat(64),title:"Edited report"},{...wire,id:"a".repeat(64),published:iso(-1900000)}),query);
  if(!("stories" in result))throw Error("week");
  expect(result.stories.map(s=>s.id)).toEqual(["c".repeat(64),"a".repeat(64)]);
});

it("shows only canonical dated rolling news pages as developing and never as verified breaking",async()=>{
  vi.useFakeTimers().setSystemTime(now);
  const url="https://www.aljazeera.com/news/liveblog/2026/12/16/trade-developments";
  const report={...announcement,source:"Al Jazeera",url:url+"?ref=test",title:"Live trade developments",category:"politics",kind:"report"};
  const input=pool(report,{...report,title:"Later caption",id:"a".repeat(64)},
    ...[url.replace("/news/","/sports/"),url.replace(".com",".com.example.org"),url.replace("/16/","/extra/"),url+"/more"].map((url,i)=>({...report,id:String(i).repeat(64),url})));
  const args=new URLSearchParams({view:"week",start:String(now-86400000),end:String(now+1)});
  const weekly=await readBoard(input,selection(args));
  expect(weekly).toMatchObject({stories:[{status:"developing",title:report.title,url}]});
  expect(await readBoard(input,selection(new URLSearchParams("view=breaking")))).toMatchObject({stories:[]});
});

it("projects only the validated dated publisher prefix on newsfeed clips",async()=>{
  vi.useFakeTimers().setSystemTime(now);
  const url="https://www.aljazeera.com/video/newsfeed/2026/12/16/aje-onl-nf_energy-markets";
  const report={...announcement,source:"Al Jazeera",url:url+"?traffic_source=rss",title:"Energy markets",category:"politics",kind:"report",status:"developing"};
  const input=pool(report,...[url.replace("nf_","nf__"),url.replace("newsfeed","live"),url.replace("nf_","nf%5f"),url.replace(".com",".com.example.org"),url.replace("aje-onl-nf_","other_"),url.replace("energy-markets","1".repeat(12)),url+"/more"].map((url,i)=>({...report,id:String(i).repeat(64),url})));
  const args=new URLSearchParams({view:"week",start:String(now-86400000),end:String(now+1)});
  expect(await readBoard(input,selection(args))).toMatchObject({stories:[{url,status:"developing"}]});
  expect(await readBoard(input,selection(new URLSearchParams("view=breaking")))).toMatchObject({stories:[]});
});

it("keeps a late publisher at position 81 in arrivals without changing the page cursor",async()=>{
  vi.useFakeTimers().setSystemTime(now);
  const rows=Array.from({length:80},(_,i)=>({...announcement,id:i.toString(16).padStart(64,"0"),published:iso(-1000-i)}));
  const article={...wire,published:iso(-400000)};
  const result=await readBoard(pool(...rows,article,{...article,arrival:true}),todayQuery());
  if(!("stories" in result))throw Error("week");
  expect(result.stories.map(item=>item.id)).toEqual(rows.map(row=>row.id));
  expect(result.next).toBe((now-1079)+"_"+rows[79].id);
  expect(result.arrivals).toMatchObject([{id:article.id,lateArrival:true}]);
});
