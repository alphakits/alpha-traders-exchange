// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { Meter, Transport, successDelay, Problem } from "./transport";
import { newsPollers } from "./news";
import { sourceHealth } from "./engine";

const time=Date.UTC(2026,11,16,12);
const low={requests:10,maxCalls:1000,bytes:100,maxBytes:10000};
const poller=(name:string)=>newsPollers().find(x=>x.name===name)!;
afterEach(()=>vi.restoreAllMocks());

it.each([
  ["Al Jazeera",300],["ESMA",180],["BleepingComputer",240],["UK FCA",300],
  ["Federal Reserve",60],["BBC Business",900],["BBC World",900],
  ["CoinDesk",300],["SEC releases",120],["SEC statements",180],["SEC litigation",180],
  ["UN peace and security",300],["DW World",240],
  ["ECB",60],["European Commission",180],["BIS",240],["Kraken status",120],["Coinbase status",120],
  ["US Treasury",180],["UK OFSI",300],["Bank of Canada",180],["Swiss National Bank",180],["Bank of England",3600],["BEA",1020],
] as const)("avoids quiet-period drift for %s with budget headroom", (name,seconds)=>{
  const p=poller(name);
  expect(successDelay(p,100,low,time)).toBe(seconds*1000);
  expect(successDelay(p,0,low,time)).toBe(seconds*1000);
  expect(successDelay(p,100,{...low,requests:400},time)).toBeGreaterThanOrEqual(seconds*2000);
  expect(successDelay(p,100,{...low,bytes:4000},time)).toBeGreaterThanOrEqual(seconds*2000);
});

const xml=(ttl:string)=>`<rss version="2.0"><channel><ttl>${ttl}</ttl><item>
  <title>Fixture bulletin</title><link>https://www.aljazeera.com/news/fixture</link>
  <pubDate>Tue, 01 Dec 2026 10:00:00 GMT</pubDate>
</item></channel></rss>`;

it.each([["15","public, max-age=30",900],["5","max-age=720, public",720],["bad","max-age=20",300],
  ["-1","no-store, max-age=555",300],["0","s-maxage=990",300]] as const)(
  "applies the greater feed minimum across publisher and local limits (%s, %s)",async(ttl,cache,expected)=>{
    const meter=new Meter(),p=poller("Al Jazeera");
    const transport=new Transport(meter,vi.fn().mockResolvedValue(new Response(xml(ttl),{headers:{"Cache-Control":cache}})));
    const data=await p.poll(transport.reader(sourceHealth(p.name)));
    expect(data.signals?.[0].publishedAt).toBe("2026-12-01T10:00:00.000Z");
    expect(data.refreshFloorSec).toBe(expected);
    expect(successDelay(p,65,low,time,data.refreshFloorSec)).toBe(expected*1000);
  });

it("preserves Retry-After and a per-host pause on a busy feed",async()=>{
  const send=vi.fn().mockResolvedValue(new Response(null,{status:429,headers:{"Retry-After":"1200"}}));
  const p=poller("Al Jazeera"),t=new Transport(new Meter(),send);
  await expect(p.poll(t.reader(sourceHealth(p.name)))).rejects.toMatchObject({delay:1200000});
  await expect(p.poll(t.reader(sourceHealth(p.name)))).rejects.toBeInstanceOf(Problem);
  expect(send).toHaveBeenCalledTimes(1);
});

it("leaves metered social polling and non-news intervals alone",()=>{
  const p=poller("Bluesky · apnews.com");
  expect(successDelay(p,48,low,time)).toBeGreaterThanOrEqual(p.intervalSec*2000);
  expect(successDelay({intervalSec:60},48,low,time)).toBeGreaterThanOrEqual(120000);
});

it("retains a longer publisher cache lifetime on a conditional 304",async()=>{
  const send=vi.fn().mockResolvedValueOnce(new Response(xml("1"),{headers:{"Cache-Control":"max-age=900",etag:'"v1"'}}))
    .mockResolvedValueOnce(new Response(null,{status:304}));
  const p=poller("Al Jazeera"),t=new Transport(new Meter(),send);
  const read=t.reader(sourceHealth(p.name));
  expect((await p.poll(read)).refreshFloorSec).toBe(900);
  expect((await p.poll(read)).refreshFloorSec).toBe(900);
  expect(send.mock.calls[1][1].headers["If-None-Match"]).toBe('"v1"');
  expect(t.meter.bytes).toBe(Buffer.byteLength(xml("1")));
});

// Sampled publisher cache lifetimes and ages, plus a near-expiry case. The local interval must
// not start the entire cache lifetime again on an already-aged response.
it.each([
  ["BleepingComputer","www.bleepingcomputer.com",600,116,484],
  ["BleepingComputer","www.bleepingcomputer.com",600,291,309],
  ["BleepingComputer","www.bleepingcomputer.com",600,599,240],
  ["ESMA","www.esma.europa.eu",300,262,180],
  ["UK FCA","www.fca.org.uk",900,219,681],
] as const)("rechecks %s on %s after max-age %i with Age %i and minimum wait %i",async(name,host,maxAge,age,expected)=>{
  const p=poller(name);
  for(const [ttl,elapsed,wait] of [["0",age,expected],["0",0,maxAge],["30",age,1800]] as const){
    const body=xml(ttl).replace("www.aljazeera.com",host);
    const send=vi.fn().mockResolvedValue(new Response(body,{headers:{
      "Cache-Control":"public, max-age="+maxAge,Age:String(elapsed)
    }}));
    const data=await p.poll(new Transport(new Meter(),send).reader(sourceHealth(p.name)));
    expect(data.signals?.length).toBe(1);
    expect(data.refreshFloorSec).toBe(wait);
    expect(successDelay(p,100,low,time,data.refreshFloorSec)).toBe(wait*1000);
  }
});

it("backs off a denied endpoint without freezing another feed or losing the HTTP status during cleanup",async()=>{
  const denied=new Response("no",{status:403});
  vi.spyOn(denied.body!,"cancel").mockRejectedValue(new Error("cleanup"));
  const send=vi.fn().mockResolvedValueOnce(denied).mockResolvedValueOnce(new Response("other"));
  const t=new Transport(new Meter(),send);
  await expect(t.reader(sourceHealth("rss"))("https://example.test/news")).rejects.toMatchObject({label:"HTTP 403",delay:3600000});
  expect(t.cooldowns()).toEqual({});
  await expect(t.reader(sourceHealth("calendar"))("https://example.test/calendar")).resolves.toBe("other");
});

it.each([[60,3600000],[7200,7200000]])("retains explicit host Retry-After %i on denied requests over a restart",async(seconds,delay)=>{
  const send=vi.fn().mockResolvedValueOnce(new Response(null,{status:403,headers:{"Retry-After":String(seconds)}}));
  const t=new Transport(new Meter(),send), start=Date.now();
  await expect(t.reader(sourceHealth("rss"))("https://example.test/feed")).rejects.toMatchObject({label:"HTTP 403",delay});
  expect(t.cooldowns()["example.test"]).toBeGreaterThanOrEqual(start+seconds*1000);
  expect(t.cooldowns()["example.test"]).toBeLessThanOrEqual(Date.now()+seconds*1000);
  const resumed=new Transport(new Meter(),send);
  resumed.restoreCooldowns(t.cooldowns());
  await expect(resumed.reader(sourceHealth("calendar"))("https://example.test/calendar")).rejects.toMatchObject({label:"Provider cooldown"});
  expect(send).toHaveBeenCalledTimes(1);
});
