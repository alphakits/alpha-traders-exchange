// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { Meter, Transport, delayFor, successDelay } from "./transport";
import { newsPollers } from "./news";
import { sourceHealth } from "./engine";

const noon = Date.UTC(2026, 11, 16, 12);
const low = {requests:5, maxCalls:100, bytes:20, maxBytes:1000};
const short = {intervalSec:300,timelyNews:true};
afterEach(()=>{ vi.restoreAllMocks(); vi.unstubAllEnvs(); });

it("bounds quiet time only on eligible successful news reads",()=>{
  vi.spyOn(Math,"random").mockReturnValue(0.5);
  expect(successDelay(short,60,low,noon)).toBe(300000);
  expect(successDelay({...short,intervalSec:240},60,low,noon)).toBe(285000);
  expect(successDelay({...short,intervalSec:60},0,low,noon)).toBe(62400);
  expect(successDelay({intervalSec:300},60,low,noon)).toBe(624000);
  expect(successDelay({...short,intervalSec:900},60,low,noon)).toBe(1872000);
  expect(delayFor(300000,1,0,1800000)).toBe(1800000);
});

it.each([{requests:40},{bytes:400},{maxCalls:0},{maxBytes:0}])("backs off under actual budget pressure %o",part=>{
  expect(successDelay(short,60,{...low,...part},noon)).toBeGreaterThanOrEqual(600000);
  expect(successDelay(short,60,low,Date.UTC(2026,11,17))).toBeGreaterThanOrEqual(600000);
});

it("respects long feed lifetimes and leaves social adapters unchanged",()=>{
  vi.stubEnv("INTELLIGENCE_X_APPROVED","true");
  vi.stubEnv("INTELLIGENCE_X_BEARER","fixture");
  const pollers=newsPollers();
  for(const name of ["White House","Federal Reserve","US Treasury","CoinDesk","SEC releases"]){
    expect(pollers.find(p=>p.name===name)?.timelyNews).toBe(true);
  }
  for(const name of ["BBC Business","Bank of England","Bluesky · apnews.com","X · @realDonaldTrump"]){
    const p=pollers.find(x=>x.name===name);
    expect(p).toBeDefined();
    expect(p?.timelyNews).toBeFalsy();
  }
});

it("revalidates the large fixed listing and charges only bytes actually received",async()=>{
  const listing="https://www.whitehouse.gov/news/";
  const body="a".repeat(280000);
  const responses=vi.fn().mockResolvedValueOnce(new Response(body,{headers:{etag:'"v1"'}}))
    .mockResolvedValueOnce(new Response(null,{status:304}));
  const meter=new Meter(), read=new Transport(meter,responses).reader(sourceHealth("demo"));
  expect((await read(listing)).length).toBe(body.length);
  expect(await read(listing)).toBe(body);
  expect(responses.mock.calls[1][1].headers["If-None-Match"]).toBe('"v1"');
  expect(meter.requests).toBe(2);
  expect(meter.bytes).toBe(body.length);
});
