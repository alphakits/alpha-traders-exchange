// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { enforceNetworkAccess } from "./network-access";
afterEach(()=>vi.unstubAllEnvs());
it("keeps the scheduler preflight restricted to exact private host, production scope, route and method",async()=>{
  vi.stubEnv("ALPHA_NETWORK_ACCESS_MODE","vpn-tor");
  vi.stubEnv("ALPHA_NETWORK_ACCESS_PROVIDER","unconfigured");
  vi.stubEnv("RAILWAY_PROJECT_ID","c3c9e98d-d371-40f8-91f0-63c9e7d0a262");
  vi.stubEnv("RAILWAY_ENVIRONMENT_ID","c8e5aa0e-4dc1-4149-9926-770e502c4f98");
  vi.stubEnv("RAILWAY_SERVICE_ID","e995e76b-b2fe-48ff-a7c8-a96b49cc6709");
  const host="web.railway.internal:8080",path="/api/internal/scheduler-readiness";
  const req=(p=path,h=host,method="GET")=>new NextRequest("http://"+host+p,{method,headers:{host:h,"x-forwarded-host":host}});
  expect(await enforceNetworkAccess(req())).toBeNull();
  for(const request of [req(path,"www.alphatraders.co.il"),req(path,host,"HEAD"),req(path,host,"POST"),
      req(path+"?id=1"),req(path+"/"),req(path+"%2F"),req("/api/auth/profile"),req("/en/login")]){
    expect((await enforceNetworkAccess(request))?.status).toBe(503);
  }
  vi.stubEnv("RAILWAY_ENVIRONMENT_ID","a-preview-environment");
  expect((await enforceNetworkAccess(req()))?.status).toBe(503);
});
