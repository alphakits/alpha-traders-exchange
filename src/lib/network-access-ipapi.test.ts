// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { enforceNetworkAccess, parseIpapiAssessment } from "./network-access";

const ip = "8.8.8.8";
const valid = { ip, is_vpn: false, is_proxy: false, is_tor: false };
const fetchMock = vi.fn<typeof fetch>();
let generation = 0;
const request = () => new NextRequest("https://www.alphatraders.co.il/ar/login", {
  headers: { "x-vercel-forwarded-for": ip, cookie: "synthetic-private-session", authorization: "Bearer synthetic-private-user" },
});

beforeEach(() => {
  vi.stubEnv("VERCEL", "1");
  vi.stubEnv("ALPHA_NETWORK_ACCESS_MODE", "vpn-tor");
  vi.stubEnv("ALPHA_NETWORK_ACCESS_PROVIDER", "ipapi");
  vi.stubEnv("ALPHA_IPAPI_LOOKUP_KEY", `ro_synthetic-${++generation}`);
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it("does not send credentials, session data or lookups to another region", async () => {
  fetchMock.mockResolvedValue(Response.json(valid));
  expect(await enforceNetworkAccess(request())).toBeNull();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, options] = fetchMock.mock.calls[0];
  expect(String(url)).toBe("https://de.ipapi.is/?q=8.8.8.8");
  expect(options).toMatchObject({
    headers: { Authorization: `Bearer ${process.env.ALPHA_IPAPI_LOOKUP_KEY}`, Accept: "application/json" },
    redirect: "error", cache: "no-store",
  });
  expect(JSON.stringify(options)).not.toMatch(/synthetic-private/);
});
it.each(["is_vpn", "is_tor"])("enforces explicit %s", async (flag) => {
  fetchMock.mockResolvedValue(Response.json({ ...valid, [flag]: true }));
  expect((await enforceNetworkAccess(request()))?.status).toBe(403);
});
it.each([{}, null, { ...valid, is_vpn: null }, { ...valid, is_tor: "false" }, { ...valid, ip: "1.1.1.1" }, { ...valid, error: "quota" }])("fails closed for an incomplete or invalid result", async (body) => {
  fetchMock.mockResolvedValue(Response.json(body));
  expect((await enforceNetworkAccess(request()))?.status).toBe(503);
});
it("fails closed when quota runs out", async () => {
  fetchMock.mockResolvedValue(Response.json({ error: "quota" }, { status: 429, headers: { "X-Quota-Remaining": "0" } }));
  expect((await enforceNetworkAccess(request()))?.status).toBe(503);
});
it("does not use an unscoped key", async () => {
  vi.stubEnv("ALPHA_IPAPI_LOOKUP_KEY", "synthetic-unscoped");
  expect((await enforceNetworkAccess(request()))?.status).toBe(503);
  expect(fetchMock).not.toHaveBeenCalled();
});
it("matches IPv6 responses after normalization", () => {
  expect(parseIpapiAssessment({ ...valid, ip: "2606:4700:4700:0:0:0:0:1111" }, "2606:4700:4700::1111").verdict).toBe("clear");
});
