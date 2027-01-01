// @vitest-environment node
import { NextRequest, NextResponse } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("next-intl/middleware", () => ({ default: () => () => NextResponse.next() }));
import middleware from "@/middleware";
import { AUTH_COOKIE_NAME, AUTH_VERIFIED_COOKIE_NAME } from "@/lib/auth-constants";

let key = 0;
const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => {
  vi.stubEnv("VERCEL", "1"); vi.stubEnv("ALPHA_NETWORK_ACCESS_MODE", "enforce");
  vi.stubEnv("PROXYCHECK_API_KEY", `middleware-synthetic-key-${++key}`);
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset().mockImplementation(async () => Response.json({ status: "ok", "8.8.8.8": { detections: { vpn: true, proxy: false, tor: false } } }));
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
function request(path: string, method = "GET", headers: Record<string, string> = {}) {
  return new NextRequest(`https://www.alphatraders.co.il${path}`, { method, headers: { "x-vercel-forwarded-for": "8.8.8.8", ...headers } });
}

describe("VPN checks cannot be skipped through application entry points", () => {
  it.each(["/", "/offline", "/maintenance", "/en", "/ar/login", "/en/admin", "/en/trade-room/trade-1", "/api/auth/me", "/api/alpha-exchange/listings", "/api/mobile/v1/app-config"])("blocks %s before returning content or redirects", async (path) => {
    const response = await middleware(request(path, "GET", { cookie: `${AUTH_COOKIE_NAME}=forged; ${AUTH_VERIFIED_COOKIE_NAME}=1`, "x-middleware-subrequest": "middleware", "x-network-verified": "1" }));
    expect(response.status).toBe(403);
    expect(response.headers.get("x-middleware-next")).toBeNull();
    expect(response.headers.get("location")).toBeNull();
  });
  it("checks native login even when device metadata satisfies the origin policy", async () => {
    const response = await middleware(request("/api/mobile/v1/auth/login", "POST", { "x-device-id": "synthetic-device-id-001", "x-app-version": "1.0.0", "x-platform": "ios" }));
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { code: "NETWORK_RESTRICTED" } });
  });
  it("still checks the network in an explicitly isolated loopback E2E runtime", async () => {
    vi.stubEnv("NODE_ENV", "production"); vi.stubEnv("VERCEL", ""); vi.stubEnv("VERCEL_ENV", "");
    vi.stubEnv("ALPHA_E2E_TEST_SUPPORT", "1"); vi.stubEnv("ALPHA_E2E_LOOPBACK_ONLY", "1");
    const response = await middleware(new NextRequest("http://127.0.0.1:3000/api/auth/me", {
      headers: { "x-forwarded-for": "8.8.8.8" },
    }));
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "NETWORK_RESTRICTED" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("retains origin protection without making a lookup for a rejected mutation", async () => {
    const response = await middleware(request("/api/auth/login", "POST", { origin: "https://attacker.example", "sec-fetch-site": "cross-site" }));
    expect(await response.json()).toEqual({ error: "Invalid request origin." });
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("still rejects signed-out account pages after the connection is checked", async () => {
    fetchMock.mockResolvedValue(Response.json({ status: "ok", "8.8.8.8": { detections: { vpn: false, proxy: false, tor: false } } }));
    const response = await middleware(request("/en/dashboard"));
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("https://www.alphatraders.co.il/en/login?redirectTo=%2Fen%2Fdashboard");
  });
  it.each([
    ["8.8.8.8", "Mozilla/5.0 (iPhone) CriOS/145 Mobile Safari/604.1", "en"],
    ["2606:4700:4700::1111", "Mozilla/5.0 (Linux; Android 15) Chrome/145 Mobile", "ar"],
    ["::ffff:8.8.8.8", "Mozilla/5.0 (iPhone) Version/26 Mobile Safari/605.1.15", "ar"],
  ])("keeps sign-in and origin checks on a shared ISP address %s", async (address, browser, locale) => {
    vi.stubEnv("VERCEL", ""); vi.stubEnv("VERCEL_ENV", "");
    vi.stubEnv("RAILWAY_PROJECT_ID", "test-project"); vi.stubEnv("RAILWAY_ENVIRONMENT_ID", "test-env");
    vi.stubEnv("ALPHA_TRUSTED_INGRESS", "railway-public");
    vi.stubEnv("ALPHA_NETWORK_ACCESS_MODE", "vpn-tor");
    vi.stubEnv("ALPHA_NETWORK_ACCESS_PROVIDER", "ipregistry");
    vi.stubEnv("IPREGISTRY_API_KEY", `middleware-isp-test-${++key}`);
    fetchMock.mockResolvedValue(Response.json({
      ip: address.replace(/^::ffff:/, ""), connection: { type: "isp" },
      security: { is_vpn: true, is_proxy: false, is_tor: false, is_relay: false, is_cloud_provider: false, is_threat: false },
    }));
    const headers = { "user-agent": browser, "x-real-ip": address, "x-forwarded-for": "1.1.1.1", "x-vercel-forwarded-for": "1.1.1.1" };
    const login = await middleware(request(`/${locale}/login`, "GET", headers));
    expect(login.headers.get("x-middleware-next")).toBe("1");
    expect(login.headers.get("set-cookie")).toBeNull();
    const path = `/${locale}/usdt-exchange`;
    const exchange = await middleware(request(path, "GET", headers));
    expect(exchange.status).toBe(307);
    expect(exchange.headers.get("location")).toBe(`https://www.alphatraders.co.il/${locale}/login?redirectTo=${encodeURIComponent(path)}`);
    const rejected = await middleware(request("/api/auth/login", "POST", { ...headers, origin: "https://attacker.example" }));
    expect(rejected.status).toBe(403);
    expect(await rejected.json()).toEqual({ error: "Invalid request origin." });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("admits normal Safari through a verified Apple relay while preserving the sign-in gate", async () => {
    vi.stubEnv("ALPHA_NETWORK_ACCESS_PROVIDER", "ipregistry");
    vi.stubEnv("IPREGISTRY_API_KEY", `middleware-relay-key-${++key}`);
    fetchMock.mockResolvedValue(Response.json({
      ip: "8.8.8.8", security: { is_vpn: false, is_proxy: false, is_tor: false, is_relay: true },
    }));
    const headers = { "user-agent": "Mozilla/5.0 (iPhone) Version/26.0 Mobile Safari/605.1.15" };
    const login = await middleware(request("/en/login", "GET", headers));
    expect(login.headers.get("x-middleware-next")).toBe("1");
    expect(login.headers.get("set-cookie")).toBeNull();
    const dashboard = await middleware(request("/en/dashboard", "GET", headers));
    expect(dashboard.status).toBe(307);
    expect(dashboard.headers.get("location")).toBe("https://www.alphatraders.co.il/en/login?redirectTo=%2Fen%2Fdashboard");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it.each(["/api/twilio/status", "/api/twilio/whatsapp/webhook", "/api/discord/marketplace-events", "/api/meta/whatsapp/webhook", "/api/marketing/unsubscribe"])("lets the callback or token handler authenticate %s", async (path) => {
    const response = await middleware(request(path, "POST"));
    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it.each([
    ["/api/cron/browser-push", "outage"], ["/api/cron/browser-push", "vpn classification"],
    ["/api/cron/mobile-push-delivery", "outage"], ["/api/cron/mobile-push-delivery", "vpn classification"],
    ["/api/cron/buy-request-notifications", "outage"], ["/api/cron/buy-request-notifications", "vpn classification"],
    ["/api/cron/journal-cleanup", "outage"], ["/api/cron/journal-cleanup", "vpn classification"],
    ["/api/cron/mentorship-email-delivery", "outage"], ["/api/cron/mentorship-email-delivery", "vpn classification"],
  ])("lets %s reach its secret guard despite a network provider %s", async (path, scenario) => {
    vi.stubEnv("ALPHA_NETWORK_ACCESS_MODE", "vpn-tor");
    vi.stubEnv("ALPHA_NETWORK_ACCESS_PROVIDER", "ipregistry");
    vi.stubEnv("IPREGISTRY_API_KEY", `middleware-cron-key-${++key}`);
    if (scenario === "outage") fetchMock.mockRejectedValue(new Error("provider unavailable"));
    else fetchMock.mockResolvedValue(Response.json({
      ip: "8.8.8.8", security: { is_vpn: true, is_proxy: false, is_tor: false, is_relay: false },
    }));
    // Passing middleware does not authorize a sweep: each route independently
    // checks its scheduler secret, including when Authorization is absent.
    const response = await middleware(request(path));
    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps unsubscribe confirmation available without exempting request or adjacent paths", async () => {
    const confirmation = await middleware(request("/api/marketing/unsubscribe?token=synthetic"));
    expect(confirmation.headers.get("x-middleware-next")).toBe("1");
    expect(fetchMock).not.toHaveBeenCalled();
    for (const path of ["/api/marketing/mentorship-invitation", "/api/marketing/unsubscribe/extra"]) {
      expect((await middleware(request(path))).status).toBe(403);
    }
  });
});
