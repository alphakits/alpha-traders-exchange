// @vitest-environment node
import { PGlite } from "@electric-sql/pglite";
import type { Pool, PoolClient } from "pg";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { eventFor, persistEvents } from "./store";
import { deliver } from "./delivery";
import type { Signal } from "./types";

vi.mock("../push-signing", () => ({
  browserPushConfiguration: () => ({}),
  parseBrowserPushSubscription: () => ({}),
  pushHash: (id: string) => id,
}));

const db = new PGlite();
const client = db as unknown as PoolClient;
const pool = db as unknown as Pool;
const item = (title: string, age: number | null, extra: Partial<Signal> = {}) => {
  const now = Date.now();
  return eventFor({headline:title, category:"news", kind:"official", source:"Synthetic",
    url:"https://example.test/release", publishedAt:age===null ? null : new Date(now-age).toISOString(),
    ...extra}, now);
};
const pending = async () => (await db.query("select kind from alpha_intelligence.outbox order by kind")).rows;

const report = (url:string, title:string, age=30000, source="Al Jazeera") =>
  item(title,age,{source,url,kind:"report",category:"politics"});
const storyUrl="https://www.aljazeera.com/news/2026/12/16/fixture";
it("retains first detection, publication and identity for index and RSS headline edits",async()=>{
  const stored=report(storyUrl+"?ref=feed","First account");
  expect(await persistEvents(client,[stored])).toBe(1);
  expect(await persistEvents(client,[report(storyUrl+"#update","A corrected headline")])).toBe(0);
  expect((await db.query("select id, payload->>'publishedAt' as published, payload->>'detectedAt' as detected from alpha_intelligence.events")).rows)
    .toEqual([{id:stored.id,published:stored.publishedAt,detected:stored.detectedAt}]);
  expect(await pending()).toHaveLength(1);
});
it("never re-alerts an edited initial article or merges distinct article paths",async()=>{
  const a=report(storyUrl,"First report");
  const b=report(storyUrl+"/","Corrected report");
  expect(await persistEvents(client,[a,b],true)).toBe(1);
  expect(await persistEvents(client,[b])).toBe(0);
  expect(await pending()).toEqual([]);
  expect(await persistEvents(client,[report(storyUrl+"-other","Other release")])).toBe(1);
});
it("deduplicates BBC tracking variants and DW localized slugs, leaving separate sources alone",async()=>{
  const bbc="https://www.bbc.co.uk/news/articles/c123456789ab";
  const dw="https://www.dw.com/en/name/a-12345678";
  expect(await persistEvents(client,[report(bbc,"Original",10000,"BBC World"),report(dw,"Article",9000,"DW World")])).toBe(2);
  expect(await persistEvents(client,[report(bbc+"?x=1","Correction",13000,"BBC Business"),report(dw.replace("name","slug"),"Changed",8000,"DW World")])).toBe(0);
  expect(await persistEvents(client,[item("New primary notice",10000)])).toBe(1);
});
it("does not reinsert a pruned article from an old feed tail as newly detected news",async()=>{
  expect(await persistEvents(client,[report(storyUrl,"Last month",31*86400000)])).toBe(0);
  expect(await persistEvents(client,[report(storyUrl+"-2","A real delay",3600000)])).toBe(1);
});


beforeAll(async () => {
  await db.exec(`create schema alpha_intelligence;
    create table alpha_intelligence.events(id text primary key,detected timestamptz,feed_at timestamptz,latency bigint,payload jsonb);
    create table alpha_intelligence.active_device(enrolled timestamptz,subscription jsonb,sensitivity text);
    create table alpha_intelligence.outbox(id text primary key,kind text,expires timestamptz,enrolled timestamptz,
      severity text,queued timestamptz default now(),attempts int default 0,available timestamptz default now(),
      status text default 'pending',schedule_source text,schedule_id text,scheduled_at timestamptz);
    create table alpha_intelligence.runtime(lease_id uuid,lease_until timestamptz,push_after timestamptz,
      push_generation timestamptz,push_claim uuid);
    create table alpha_intelligence.calendar(source text,id text,at timestamptz,payload jsonb);`);
}, 30000);
afterAll(async () => { await db.close(); });
beforeEach(async () => {
  await db.exec(`truncate alpha_intelligence.events,alpha_intelligence.active_device,
    alpha_intelligence.runtime,alpha_intelligence.outbox;
    insert into alpha_intelligence.active_device values(now()-interval '2 minutes','{}','maximum');
    insert into alpha_intelligence.runtime default values;`);
});

it("retains a recent initial import in history without sending it on first sight or replay", async () => {
  const story = item("Imported release", 30000);
  expect(await persistEvents(client,[story],true)).toBe(1);
  expect(await persistEvents(client,[story])).toBe(0);
  expect(await pending()).toEqual([]);
});

it("keeps untimed, future, stale and pre-enrollment stories off the device", async () => {
  const stories = [item("No time", null),item("Future", -60000),item("Stale", 930000),
    item("Before enrollment", 180000),item("Day alone", null,{publishedAt:"2026-01-01"}),
    item("Missing report time", null,{kind:"report"}),item("No social time", null,{kind:"social",category:"social"})];
  expect(await persistEvents(client,stories)).toBe(stories.length);
  expect(await pending()).toEqual([]);
});

it("rechecks historical queued rows at claim time before any provider call", async () => {
  await persistEvents(client,[item("Imported",2000)],true);
  await persistEvents(client,[item("Missing",null),item("Before enrollment",200000)]);
  await db.exec(`insert into alpha_intelligence.outbox(id,kind,expires,enrolled,severity)
    select id,'signal',now()+interval '10 minutes',enrolled,'critical'
    from alpha_intelligence.events cross join alpha_intelligence.active_device on conflict do nothing`);
  expect(await pending()).toHaveLength(3);
  const send = vi.fn();
  await deliver(pool,send);
  expect(send).not.toHaveBeenCalled();
  expect((await db.query("select sum(attempts)::int attempts from alpha_intelligence.outbox")).rows).toEqual([{attempts:0}]);
});

it("delivers a fresh item once through a fake provider and honors preference changes", async () => {
  const story = item("Current release", 2000);
  await persistEvents(client,[story,story]);
  await persistEvents(client,[story]);
  expect(await pending()).toEqual([{kind:"signal"}]);
  const send = vi.fn();
  await db.exec("update alpha_intelligence.active_device set sensitivity='critical'; update alpha_intelligence.outbox set severity='moderate'");
  await deliver(pool,send);
  expect(send).not.toHaveBeenCalled();
  await db.exec("update alpha_intelligence.active_device set sensitivity='maximum'");
  await deliver(pool,send);
  await deliver(pool,send);
  expect(send).toHaveBeenCalledTimes(1);
  expect((await db.query("select attempts,status from alpha_intelligence.outbox")).rows).toEqual([{attempts:1,status:"accepted"}]);
});

it("preserves live chain observations and health alerts but suppresses imported chain samples", async () => {
  const sample = {kind:"report",category:"whale",externalId:"btc:"+"a".repeat(64)} as const;
  await persistEvents(client,[item("Initial sample",null,{...sample, externalId:"btc:"+"b".repeat(64)})],true);
  await persistEvents(client,[item("Live sample",null,sample), item("Health",1000,{kind:"system",category:"health"})]);
  expect(await pending()).toEqual([{kind:"health"},{kind:"signal"}]);
  const send = vi.fn();
  await deliver(pool,send);
  expect(send).toHaveBeenCalledTimes(2);
});

it("leaves renewed registrations, disabled devices and expired alerts alone", async () => {
  const send = vi.fn();
  await persistEvents(client,[item("First registration",2000)]);
  await db.exec("update alpha_intelligence.active_device set enrolled=now()-interval '30 seconds'");
  await deliver(pool,send);
  await persistEvents(client,[item("Second registration",2000)]);
  await db.exec("update alpha_intelligence.outbox set expires=now()-interval '1 second'");
  await deliver(pool,send);
  await persistEvents(client,[item("Disabled",2000)]);
  await db.exec("delete from alpha_intelligence.active_device");
  await deliver(pool,send);
  expect(send).not.toHaveBeenCalled();
  expect(await pending()).toHaveLength(3);
});

it("respects schedule changes while allowing device tests and current reminders", async () => {
  await db.exec(`insert into alpha_intelligence.calendar values
    ('fixture','new',now()+interval '3 minutes','{"major":true}'),
    ('fixture','past',now()+interval '3 minutes','{"major":true,"actual":5}');
    insert into alpha_intelligence.outbox(id,kind,expires,enrolled,schedule_source,schedule_id,scheduled_at)
    select id,'5',at,enrolled,source,id,at from alpha_intelligence.calendar cross join alpha_intelligence.active_device;
    insert into alpha_intelligence.outbox(id,kind,expires,enrolled)
    select 'check','test',now()+interval '2 minutes',enrolled from alpha_intelligence.active_device`);
  const send=vi.fn();
  await deliver(pool,send);
  expect(send).toHaveBeenCalledTimes(2);
  expect((await db.query("select id from alpha_intelligence.outbox where status='accepted' order by id")).rows)
    .toEqual([{id:"check"},{id:"new"}]);
});

it("keeps untimed supply recovery in history and only pages for timely supply logs",async()=>{
  for(const provider of ["dRPC","PublicNode"]){
    const source=provider+" • stablecoin supply";
    const prefix="eth:0x"+(provider==="dRPC"?"a":"b").repeat(64)+":";
    const supply=(index:number,age:number|null)=>item("Supply "+index,age,{
      kind:"measurement",category:"stablecoin",source,externalId:prefix+index
    });
    expect(await persistEvents(client,[supply(0,null),supply(1,10000),supply(2,960000)])).toBe(3);
  }
  expect(await pending()).toEqual([{kind:"signal"},{kind:"signal"}]);
  expect((await db.query("select count(*)::int as n from alpha_intelligence.events")).rows).toEqual([{n:6}]);
  const send=vi.fn();
  await deliver(pool,send);
  expect(send).toHaveBeenCalledTimes(2);
});
it("accepts live chain removals and rejects malformed IDs or undated daily comparisons",async () => {
  await persistEvents(client,[
    item("Removed",null,{kind:"report",category:"flows",externalId:"eth:0x"+"a".repeat(64)+":1:removed"}),
    item("Bad ID",null,{kind:"report",category:"flows",externalId:"eth:0xabc"}),
    item("Reference",null,{kind:"measurement",category:"price",externalId:"daily:EUR:2026-01-01"}),
  ]);
  expect(await pending()).toEqual([{kind:"signal"}]);
  const send=vi.fn();
  await deliver(pool,send);
  expect(send).toHaveBeenCalledTimes(1);
});
it("keeps a single first observation across newsfeed video edits but retains the separate text article",async()=>{
  const url=storyUrl.replace("/news/","/video/newsfeed/");
  const original=report(url,"Original video report");
  expect(await persistEvents(client,[original],true)).toBe(1);
  expect(await persistEvents(client,[report(url+"/?ref=rss","Edited video report")])).toBe(0);
  expect(await pending()).toEqual([]);
  expect(await persistEvents(client,[report(storyUrl,"Separate written account")],true)).toBe(1);
});

it("separates immutable BBC article IDs even when the publication date and headline match",async()=>{
  const a=report("https://www.bbc.co.uk/news/articles/cab3d4ef6gh7","Market update",60000,"BBC World");
  const b=report("https://www.bbc.co.uk/news/articles/cab3d4ef6gh8","Market update",60000,"BBC World");
  expect(await persistEvents(client,[a,b],true)).toBe(2);
  expect(await persistEvents(client,[report(b.url,"Changed headline",30000,"BBC Business")])).toBe(0);
  expect(await pending()).toEqual([]);
});
it("does not replay a previously undated BBC article when publication metadata returns",async()=>{
  const url="https://www.bbc.co.uk/news/articles/cab3d4ef6gh7";
  const a=item("Unstamped",null,{source:"BBC World",url,kind:"report"});
  expect(await persistEvents(client,[a],true)).toBe(1);
  const dated=report(url+"?ref=test","Release",60000,"BBC Business");
  expect(await persistEvents(client,[dated])).toBe(1);
  expect(await pending()).toEqual([]);
  expect((await db.query("select payload->'backfill' as historical from alpha_intelligence.events where latency is not null")).rows).toEqual([{historical:true}]);
  expect(await persistEvents(client,[{...a,id:"c".repeat(64)}])).toBe(0);
});
it("prefers dated reports in the same response and ignores later date loss",async()=>{
  const url="https://www.bbc.co.uk/news/articles/cab3d4ef6gh7";
  const a=item("Unknown clock",null,{source:"BBC World",url,kind:"report"});
  const b=report(url,"Original report",60000,"BBC Business");
  expect(await persistEvents(client,[a,b],true)).toBe(1);
  expect((await db.query("select id from alpha_intelligence.events")).rows).toEqual([{id:b.id}]);
  expect(await persistEvents(client,[a])).toBe(0);
  expect(await pending()).toEqual([]);
});

const rollingUrl=storyUrl.replace("/news/","/news/liveblog/");
it("retains one observation per rolling URL and publication instant across legacy and new reports",async()=>{
  const first=report(rollingUrl,"Early account",90000);
  expect(await persistEvents(client,[{...first,id:"old-caption-key"}],true)).toBe(1);
  const edit={...first,headline:"New caption",url:rollingUrl+"/?ref=rss"};
  expect(await persistEvents(client,[eventFor(edit,Date.now())])).toBe(0);
  const next=report(rollingUrl,"Early account",5000);
  expect(next.id).not.toEqual(first.id);
  expect(await persistEvents(client,[next])).toBe(1);
  expect(await pending()).toEqual([]);
});
it("never pages a device about an initial rolling headline and keeps other reports eligible",async()=>{
  const first=report(rollingUrl,"Live report");
  const second=report(rollingUrl+"-other","Live report");
  expect(await persistEvents(client,[first,second])).toBe(2);
  expect(await pending()).toEqual([]);
  expect(await persistEvents(client,[report(storyUrl,"New article")])).toBe(1);
  expect(await pending()).toEqual([{kind:"signal"}]);
});

it("keeps a legacy newsfeed observation after an indexed clip with the publisher prefix changes title",async()=>{
  const url=storyUrl.replace("/news/","/video/newsfeed/").replace("fixture","aje-onl-nf_energy-markets");
  expect(await persistEvents(client,[{...report(url+"?traffic_source=rss","Original clip"),id:"prior-clip"}],true)).toBe(1);
  expect(await persistEvents(client,[report(url,"Updated title")])).toBe(0);
  expect(await pending()).toEqual([]);
});

it("retains the first BleepingComputer observation per dated security report across title edits",async()=>{
  const url="https://www.bleepingcomputer.com/news/security/new-guidance/";
  const source="BleepingComputer";
  const first=report(url+"?via=rss","First statement",45000,source);
  await persistEvents(client,[{...first,id:"old-security-identifier"}],true);
  expect(await persistEvents(client,[eventFor({...first,url,headline:"Revised statement"},Date.now())])).toBe(0);
  expect(await pending()).toEqual([]);
  const other=eventFor({...first,url:url.replace("new-guidance","next-guidance")},Date.now());
  const revised=eventFor({...first,url,publishedAt:new Date(Date.now()-1000).toISOString()},Date.now());
  expect(new Set([first.id,other.id,revised.id]).size).toBe(3);
  expect(await persistEvents(client,[other,revised],true)).toBe(2);
});

it.each([
  ["SEC litigation","https://www.sec.gov/enforcement-litigation/litigation-releases/lr-"],
  ["SEC releases","https://www.sec.gov/newsroom/press-releases/2026-"]
])("distinguishes same-day %s captions and preserves legacy detection and outbox records",async(source,prefix)=>{
  const path=(n:number)=>prefix+n+(source==="SEC releases"?"-market-update":"");
  const notice=(n:number,title:string)=>item(title,30000,{source,url:path(n),category:"regulation"});
  const one=notice(12345,"Same case");
  const two=notice(12346,"Same case");
  expect(one.id).not.toBe(two.id);
  const old={...one,id:"f".repeat(64)};
  expect(await persistEvents(client,[old],true)).toBe(1);
  expect(await persistEvents(client,[notice(12345,"Updated caption"),two])).toBe(1);
  expect(await persistEvents(client,[notice(12346,"Corrected")])).toBe(0);
  expect((await db.query("select id from alpha_intelligence.events order by id")).rows).toEqual([{id:two.id},{id:old.id}]);
  expect(await pending()).toHaveLength(1);
});
