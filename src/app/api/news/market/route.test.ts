// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";
const mocks=vi.hoisted(()=>({auth:vi.fn(),pool:vi.fn()}));
vi.mock("@/lib/api-auth",()=>({requireApiUser:mocks.auth}));
vi.mock("@/lib/postgres-runtime",()=>({getRuntimePostgresPool:mocks.pool}));
import { GET } from "./route";

const request=(view:string)=>new Request("https://www.alphatraders.co.il/api/news/market?view="+view);
beforeEach(()=>{
  vi.resetAllMocks();
  vi.stubEnv("ALPHA_INTELLIGENCE_ENABLED","true");
  vi.stubEnv("ALPHA_INTELLIGENCE_MEMBER_NEWS","true");
});
afterEach(()=>vi.unstubAllEnvs());

it.each(["breaking","context"])("checks session eligibility before reading %s",async view=>{
  mocks.auth.mockResolvedValueOnce({unauthorized:NextResponse.json({ok:false},{status:401})})
    .mockResolvedValueOnce({user:{id:"disabled",disabled:true}});
  const denied=await GET(request(view));
  expect(denied.status).toBe(401);
  expect(denied.headers.get("Cache-Control")).toBe("private, no-store");
  expect((await GET(request(view))).status).toBe(403);
  expect(mocks.pool).not.toHaveBeenCalled();
});

it("coalesces reads but authenticates each request, without retaining private data",async()=>{
  mocks.auth.mockResolvedValue({user:{id:"member"}});
  const query=vi.fn().mockResolvedValue({rows:[{current:true,agenda:[],releases:[],ownerOnly:"hidden"}]});
  mocks.pool.mockReturnValue({query,waitingCount:0,totalCount:1,idleCount:1});
  const results=await Promise.all([GET(request("context")),GET(request("context"))]);
  expect(mocks.auth).toHaveBeenCalledTimes(2);
  expect(query).toHaveBeenCalledOnce();
  for(const response of results) {
    expect(response.status).toBe(200);
    expect(response.headers.get("Vary")).toBe("Cookie");
    expect(await response.json()).toEqual({delayed:false,agenda:[],releases:[]});
  }
});

it("protects the last connection and recovers after temporary contention", async()=>{
  mocks.auth.mockResolvedValue({user:{id:"member"}});
  const db={waitingCount:0,totalCount:5,idleCount:1,query:vi.fn().mockResolvedValue({rows:[{current:true}]})};
  mocks.pool.mockReturnValue(db);
  const retry=await GET(request("breaking"));
  expect(retry.status).toBe(503);
  expect(retry.headers.get("Retry-After")).toBe("10");
  expect(db.query).not.toHaveBeenCalled();
  db.idleCount=3;
  expect((await GET(request("breaking"))).status).toBe(200);
  expect(db.query).toHaveBeenCalledOnce();
});

function overlap() {
  mocks.auth.mockResolvedValue({user:{id:"member"}});
  const rows={rows:[{current:true}]};
  let release!: () => void;
  const blocked = new Promise<typeof rows>(resolve=>{release=()=>resolve(rows);});
  const query=vi.fn().mockReturnValueOnce(blocked).mockReturnValueOnce(blocked).mockResolvedValue(rows);
  const db={query,waitingCount:0,totalCount:2,idleCount:0};
  mocks.pool.mockReturnValue(db);
  const active=[GET(request("markets")),GET(request("calendar"))];
  return {db,active,release};
}

it("waits one bounded turn for a member slot and joins identical reads after authorization", async()=>{
  const {db,active,release}=overlap();
  const reads=[...active,GET(request("breaking")),GET(request("breaking"))];
  await Promise.resolve();
  expect(db.query).toHaveBeenCalledTimes(2);
  release();
  const results=await Promise.all(reads);
  expect(results.map(r=>r.status)).toEqual([200,200,200,200]);
  expect(mocks.auth).toHaveBeenCalledTimes(4);
  expect(db.query).toHaveBeenCalledTimes(3);
});

it("expires a queued view without leaving a background read", async()=>{
  vi.useFakeTimers();
  try {
    const {db,active,release}=overlap();
    const waiting=GET(request("breaking"));
    await vi.advanceTimersByTimeAsync(251);
    expect((await waiting).status).toBe(503);
    release();
    await Promise.all(active);
    expect(db.query).toHaveBeenCalledTimes(2);
  } finally { vi.useRealTimers(); }
});

it("respects cancellation and rechecks account traffic before running a queued read",async()=>{
  const {db,active,release}=overlap();
  const controller=new AbortController();
  const cancelled=GET(new Request(request("breaking"),{signal:controller.signal}));
  const queued=GET(request("context"));
  await Promise.resolve();
  controller.abort();
  expect((await cancelled).status).toBe(503);
  db.waitingCount=1;
  release();
  await Promise.all(active);
  expect((await queued).status).toBe(503);
  expect(db.query).toHaveBeenCalledTimes(2);
});

it("expires individual breaking stories during a shared read and on a hot cache hit", async()=>{
  const start=Date.parse("2026-12-16T12:00:00Z");
  vi.useFakeTimers().setSystemTime(start);
  try {
    mocks.auth.mockResolvedValue({user:{id:"member"}});
    const alert=(key:string,remaining:number)=>({
      current:true,historical:false,id:key.repeat(64),source:"Federal Reserve",category:"macro",
      url:"https://www.federalreserve.gov/newsevents/test.htm",title:"FOMC statement "+key,
      kind:"official",severity:"high",score:75,status:"confirmed",confidence:"high",
      published:new Date(start-15*60_000+remaining).toISOString(),detectedAt:new Date(start).toISOString(),
    });
    const rows=[alert("c",60000),alert("b",2000),alert("a",1000)];
    let release!: () => void;
    const blocked=new Promise<{rows:typeof rows}>(resolve=>{release=()=>resolve({rows});});
    const query=vi.fn().mockReturnValue(blocked);
    mocks.pool.mockReturnValue({query,waitingCount:0,totalCount:1,idleCount:1});
    const pending=[GET(request("breaking")),GET(request("breaking"))];
    await Promise.resolve();
    expect(query).toHaveBeenCalledOnce();
    vi.setSystemTime(start+1000);
    release();
    for (const response of await Promise.all(pending)) {
      expect(await response.json()).toMatchObject({delayed:false,next:null,stories:[{id:rows[0].id},{id:rows[1].id}]});
    }
    vi.setSystemTime(start+2000);
    const cached=await GET(request("breaking"));
    expect(cached.headers.get("X-Alpha-News-Time")).toBe(String(start+2000));
    expect(cached.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await cached.json()).toMatchObject({delayed:false,next:null,stories:[{id:rows[0].id}]});
    expect(query).toHaveBeenCalledOnce();
    expect(mocks.auth).toHaveBeenCalledTimes(3);
  } finally { vi.useRealTimers(); }
});

it("never shares a cached Today supplement with an ordinary archive of the same dates",async()=>{
  const worker=vi.fn().mockResolvedValueOnce({rows:[{current:true}]}).mockResolvedValueOnce({rows:[{current:false}]});
  const editorial=vi.fn().mockResolvedValue({rows:[]});
  const query=vi.fn((sql:string)=>sql.includes("from alpha_intelligence.events")?worker():editorial(sql));
  const db={query,waitingCount:0,totalCount:1,idleCount:1};
  mocks.auth.mockResolvedValue({user:{id:"member"}});mocks.pool.mockReturnValue(db);
  const now=Date.now();
  const url="week&start="+(now-420000)+"&end="+(now+85980000);
  for(const [view,delayed] of [[url+"&today=1",false],[url,true],[url+"&today=1",false]] as const){
    const result=await GET(request(view));
    expect(result.status).toBe(200);
    expect(await result.json()).toMatchObject({delayed});
  }
  expect(worker).toHaveBeenCalledTimes(2);
  expect(editorial).toHaveBeenCalledTimes(2);
  for(const [sql] of editorial.mock.calls) expect(sql).toContain("from alpha_intelligence.bulletins");
  expect(query).toHaveBeenCalledTimes(4);
  expect(mocks.auth).toHaveBeenCalledTimes(3);
});

it("keeps the Today supplement, calendar health and gold filters consistent in PostgreSQL",async()=>{
  const {PGlite}=await import("@electric-sql/pglite");
  const pg=new PGlite();
  try {
    await pg.exec(`
      create schema alpha_intelligence;
      create table alpha_intelligence.runtime(heartbeat timestamptz);
      create table alpha_intelligence.health(name text primary key,payload jsonb);
      create table alpha_intelligence.events(id text primary key,detected timestamptz,latency bigint,payload jsonb);
      create table alpha_intelligence.calendar(at timestamptz,payload jsonb);
      insert into alpha_intelligence.runtime values(now());
      insert into alpha_intelligence.health
        select name,jsonb_build_object('failures',0,
          'lastSuccess',to_char(now() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
          'nextAttempt',to_char((now()+interval '60 seconds') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
        from unnest(array['Binance spot stream','Bybit liquidations','BLS calendar','BEA calendar','ECB calendar',
          'Federal Reserve calendar','UK ONS calendar','RBA calendar','Bank of Japan calendar']) name;
    `);
    const now=Date.now();
    const ago=(time:number)=>new Date(now-time).toISOString();
    const burst=Array.from({length:81},(_,i)=>({
      source:"Binance spot",assets:["BTC"],kind:"measurement",status:"confirmed",category:"price",score:42,severity:"moderate",
      headline:"BTC/USDT price up 0.45% in 32s",url:"https://www.binance.com/en/trade/BTC_USDT",publishedAt:ago(1000+i),
    }));
    const wire={source:"DW World",kind:"report",category:"politics",status:"developing",score:55,severity:"moderate",
      headline:"Currency report",url:"https://www.dw.com/en/story/a-12345678/",publishedAt:ago(180_000)};
    const events=[...burst,wire,{...wire,headline:"Late report",url:wire.url.replace("78/","79/"),publishedAt:ago(400_000)},
      {...burst[0],source:"Gold API",assets:["XAU"],headline:"XAU/USD price up 0.45% in 90s",
        url:"https://api.gold-api.com/price/XAU",publishedAt:ago(200_000)}];
    await pg.query(`insert into alpha_intelligence.events
      select lpad(to_hex(n),64,'0'), (p->>'detectedAt')::timestamptz,
        round(extract(epoch from ((p->>'detectedAt')::timestamptz-(p->>'publishedAt')::timestamptz))*1000),p
        from jsonb_array_elements($1::jsonb) with ordinality as data(p,n)`,
      [JSON.stringify(events.map(item=>({...item,detectedAt:ago(500)})))]);
    mocks.auth.mockResolvedValue({user:{id:"member"}});
    const makePool=()=>mocks.pool.mockReturnValue({query:pg.query.bind(pg),waitingCount:0,totalCount:1,idleCount:1});
    makePool();
    const url="week&today=1&start="+(now-420_000)+"&end="+(now+85_980_000);
    const get=async(view:string)=>{
      const res=await GET(request(view));
      expect(res.status).toBe(200);
      return res.json();
    };
    const first=await get(url);
    expect(first.bulletins).toBeUndefined();
    expect(first.stories).toHaveLength(80);
    expect(first.reports).toMatchObject([{title:"Currency report"}]);
    expect(first.arrivals).toMatchObject([{title:"Late report",lateArrival:true}]);
    expect(JSON.stringify(first)).not.toMatch(/detectedAt|historical|latency|timely/);
    const second=await get(url+"&cursor="+first.next);
    expect(second.stories).toHaveLength(4);
    expect(second.next).toBeNull();
    expect(second.reports).toBeUndefined();
    const global=await get(url+"&topic=world");
    expect(global.stories).toMatchObject([{source:"DW World"},{source:"Gold API"},{source:"DW World"}]);
    expect(global.reports).toBeUndefined();
    const crypto=await get(url+"&topic=crypto");
    expect((await get(url+"&topic=crypto&cursor="+crypto.next)).stories).toMatchObject([{source:"Binance spot"}]);
    // An editorial outage must not hide worker stories or require a process restart to recover.
    await pg.exec(`create table alpha_intelligence.bulletins(
      slug text primary key, severity text, en jsonb, ar jsonb, he jsonb, sources text[],
      published_at timestamptz, updated_at timestamptz, withdrawn_at timestamptz)`);
    const sample={summary:"Fixture",impact:"Test only",result:"Test only"};
    await pg.query(`insert into alpha_intelligence.bulletins values
      ('fixture-only','high',$1,$2,$3,array['https://example.org/fixture'],now(),now(),null)`,
      ["Test notice","إشعار اختباري","הודעת בדיקה"].map(title=>JSON.stringify({...sample,title})));
    const byTitle=await get(url+"&q="+encodeURIComponent("הודעת"));
    expect(byTitle.bulletins).toEqual([{slug:"fixture-only",severity:"high",updatedAt:expect.any(String),
      en:"Test notice",ar:"إشعار اختباري",he:"הודעת בדיקה"}]);
    expect((await get(url+"&q=unrelated")).bulletins).toBeUndefined();
    expect((await get(url+"&high=1")).bulletins).toEqual(byTitle.bulletins);
    await pg.exec("update alpha_intelligence.bulletins set withdrawn_at=now()");
    expect((await get(url+"&q="+encodeURIComponent("הודעת"))).bulletins).toBeUndefined();
    expect((await get("calendar")).delayed).toBe(false);
    expect((await get("context")).delayed).toBe(false);
    await pg.exec("update alpha_intelligence.health set payload=payload||'{\"failures\":1}'::jsonb where name='BLS calendar'");
    makePool(); // A new pool isolates this observation from the previous request cache.
    expect((await get("calendar")).delayed).toBe(true);
    expect((await get("context")).delayed).toBe(true);
    expect((await get(url)).delayed).toBe(false);
    await pg.exec(`
      create table alpha_intelligence.quotes(symbol text primary key,at timestamptz,payload jsonb);
      insert into alpha_intelligence.quotes
        select name,now(),jsonb_build_object('symbol',name,'source','FRED daily','at',to_char(now()-interval '1 day','YYYY-MM-DD'),
          'price',100,'currency',case when name='WTI' then 'USD' else 'pts' end)
        from unnest(array['WTI','Nasdaq','S&P 500']) name;
      insert into alpha_intelligence.health
        select 'FRED Nasdaq',payload || '{"failures":0}'::jsonb from alpha_intelligence.health where name='BLS calendar'
        union all select 'FRED S&P 500',payload from alpha_intelligence.health where name='ECB calendar';
    `);
    makePool();
    const prices=await get("markets");
    expect(prices.delayed).toBe(false);
    expect(prices.quotes).toHaveLength(3);
    expect(prices.quotes.filter((q:{sourceDelayed?:true})=>q.sourceDelayed)).toMatchObject([{symbol:"WTI"}]);
    await pg.exec(`update alpha_intelligence.health set payload=payload||'{"failures":0,"lastSuccess":"2020-01-01T00:00:00.000Z"}'::jsonb
      where name='FRED S&P 500';
      update alpha_intelligence.health set payload=payload||'{"failures":1}'::jsonb where name='FRED Nasdaq'`);
    makePool();
    expect((await get("markets")).quotes.filter((q:{sourceDelayed?:true})=>q.sourceDelayed)).toHaveLength(3);
  } finally {await pg.close();}
},30_000);
