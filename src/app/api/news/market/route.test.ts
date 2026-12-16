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
