// @vitest-environment node
import { PGlite } from "@electric-sql/pglite";
import type { PoolClient } from "pg";
import { expect, it, vi } from "vitest";
import { newsPollers } from "./news";
import { eventFor, persistEvents } from "./store";

const poller = newsPollers().find(p => p.name === "US Treasury OFAC")!;
function row(daysAgo = 0, suffix = "") {
  const date = new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10);
  return { date, title: "Test designations &amp; notices", url: "/recent-actions/" + date.replaceAll("-", "") + suffix + "/" };
}

it("reads only the official OFAC index and respects a longer cache lifetime", async () => {
  const read = vi.fn(async (_url:string, _headers?:unknown, _body?:unknown, floor?:(seconds:number)=>void) => {
    floor?.(3600);
    return JSON.stringify([row()]);
  });
  const result = await poller.poll(read);
  expect(read).toHaveBeenCalledOnce();
  expect(read.mock.calls[0][0]).toBe("https://ofac.treasury.gov/recent-actions/index.json");
  expect(poller.intervalSec).toBe(1800);
  expect(result.refreshFloorSec).toBe(3600);
  expect(result.signals?.[0]).toMatchObject({source:"US Treasury OFAC",category:"regulation",kind:"official",
    url:"https://ofac.treasury.gov"+row().url.slice(0,-1),headline:"Test designations & notices",publishedAt:null});
});

it("limits the archive to the ten latest unique valid notices, keeping numbered notices distinct", async () => {
  const items = Array.from({length:13}, (_,i) => row(12-i));
  const result = await poller.poll(async () => JSON.stringify([row(0,"_2"), ...items, row(), row(0,"_2")]));
  expect(result.signals?.map(s => s.url)).toEqual([row(0,"_2"), ...items.reverse().slice(0,9)]
    .map(item => "https://ofac.treasury.gov"+item.url.slice(0,-1)));
});

it("isolates malformed, stale, future, mismatched and off-site links without guessing an action time", async () => {
  const bad = [null, row(31), row(-1), { ...row(), date:"2026-02-31",url:"/recent-actions/20260231/" },
    { ...row(), date:row(1).date }, { ...row(), title:" " }, { ...row(), title:42 },
    ...["https://example.test"+row().url, "//example.test"+row().url, row().url+"?page=2",
      row().url+"more",row(0,"_a").url, row(0,"_1#").url].map(url => ({ ...row(), url }))];
  const result = await poller.poll(async () => JSON.stringify([...bad,row(2)]));
  expect(result.signals).toHaveLength(1);
  expect(result.signals?.[0].url).toBe("https://ofac.treasury.gov"+row(2).url.slice(0,-1));
  for (const data of [bad, {}, []]) {
    await expect(poller.poll(async () => JSON.stringify(data))).rejects.toThrow();
  }
});

it("keeps the existing HTML notice identity and never queues a date-only import or replay", async () => {
  const db = new PGlite();
  const client = db as unknown as PoolClient;
  try {
    await db.exec("create schema alpha_intelligence;"+
      "create table alpha_intelligence.events(id text primary key,detected timestamptz,feed_at timestamptz,latency bigint,payload jsonb);"+
      "create table alpha_intelligence.active_device(enrolled timestamptz,sensitivity text);"+
      "insert into alpha_intelligence.active_device values(now()-interval '3 days','maximum');"+
      "create table alpha_intelligence.outbox(id text primary key,kind text,expires timestamptz,enrolled timestamptz,severity text);");
    const previous = eventFor({source:"US Treasury OFAC",kind:"official",category:"regulation",
      url:"https://ofac.treasury.gov"+row(1).url.slice(0,-1),headline:"Test designations & notices",publishedAt:null},Date.now()-86_400_000);
    expect(await persistEvents(client,[previous])).toBe(1);
    const result = await poller.poll(async () => JSON.stringify([row(),row(1)]));
    const events = result.signals!.map(s => eventFor(s,Date.now()));
    expect(events[1].id).toBe(previous.id);
    expect(await persistEvents(client,events)).toBe(1);
    expect(await persistEvents(client,events)).toBe(0);
    expect((await db.query("select * from alpha_intelligence.outbox")).rows).toEqual([]);
  } finally { await db.close(); }
},30_000);
