// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { VPN4, VPN6, TOR4, TOR6 } from "./temporary-network-snapshot";
const pinStore = vi.hoisted(() => ({} as Record<string, unknown>));
vi.mock("./screening-build-pins.json", () => ({ default: pinStore }));

const HOUR = 3600000;
const deadline = Date.parse("2026-12-13T10:00:00Z");
const sha = "a".repeat(40);
function pinSources(overrides: Record<string, unknown> = {}) {
  for (const key of ["X4BNet/lists_vpn", "fschaefer/tor-exits"]) {
    pinStore[key] = { sha, date: deadline - 12 * HOUR, checkedAt: deadline - 60000, ...overrides };
  }
}
const source = { vpn: VPN4, vpn6: VPN6, date: deadline - 12 * HOUR, status: "ok", tor: TOR6 };
const feed = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async url => {
  if (url.includes("/commits?")) return Response.json([{ sha, commit: { committer: { date: new Date(source.date).toISOString() } } }]);
  if (!url.startsWith("https://raw.githubusercontent.com/") || !url.includes("/" + sha + "/")) throw Error("Unexpected source");
  if (url.endsWith("/meta.json")) return Response.json({ generated: source.date / 1000, status: source.status,
    counts: { ipv4: TOR4.trim().split("\n").length, ipv6: TOR6.trim().split("\n").length } });
  if (url.endsWith("ipv4.txt")) return new Response(source.vpn);
  if (url.endsWith("ipv6.txt")) return new Response(source.vpn6);
  if (url.endsWith("exits.ipv4")) return new Response(TOR4);
  if (url.endsWith("exits.ipv6")) return new Response(source.tor);
  throw Error("Unknown source");
});
beforeEach(() => {
  for (const key of Object.keys(pinStore)) delete pinStore[key];
  vi.resetModules(); vi.useFakeTimers(); vi.setSystemTime(deadline);
  vi.stubGlobal("fetch", feed); feed.mockClear();
  vi.stubEnv("ALPHA_NETWORK_ACCESS_PROVIDER", "refreshed-blocklists");
  vi.stubEnv("ALPHA_NETWORK_ACCESS_MODE", "vpn-tor");
  vi.stubEnv("ALPHA_TEMPORARY_SCREENING_EXPIRES_AT", "2026-12-13T10:00:00Z");
  vi.stubEnv("RAILWAY_PROJECT_ID", "test"); vi.stubEnv("RAILWAY_ENVIRONMENT_ID", "test");
  vi.stubEnv("ALPHA_TRUSTED_INGRESS", "railway-public");
  for (const method of ["error", "warn", "info", "log"] as const) vi.spyOn(console, method).mockImplementation(() => {});
  Object.assign(source, { vpn: VPN4, vpn6: VPN6, date: deadline - 12 * HOUR, status: "ok", tor: TOR6 });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const request = (ip = "8.8.8.8") => new NextRequest("https://www.alphatraders.co.il/ar/usdt-exchange", {
  headers: { "x-real-ip": ip, cookie: "dummy=session-test" },
});
it("survives metadata transport errors on boot and rechecks both live sources in five minutes", async () => {
  pinSources();
  feed.mockResolvedValueOnce(new Response(null, { status: 429 })).mockRejectedValueOnce(Error("private failure text"));
  const { refreshedScreeningReady } = await import("./refreshed-blocklists");
  expect(await Promise.all([refreshedScreeningReady(), refreshedScreeningReady()])).toEqual([true, true]);
  expect(feed).toHaveBeenCalledTimes(7);
  expect(console.warn).toHaveBeenCalledWith("[structured-log]", expect.objectContaining({
    outcome: "success",
    metadata: expect.objectContaining({ revisionSource: "build_pin", vpnFallback: "rate_limit", torFallback: "transport" }),
  }));
  expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain("private failure text");
  vi.setSystemTime(deadline + 300_000);
  const tasks: Promise<void>[] = [];
  expect(await refreshedScreeningReady({ waitUntil: t => tasks.push(t) })).toBe(true);
  await Promise.all(tasks);
  expect(feed).toHaveBeenCalledTimes(14);
  expect(console.info).toHaveBeenCalledWith("[structured-log]", expect.objectContaining({ reason: "verified" }));
});

it("keeps live metadata authoritative and never consults pins on a warm refresh", async () => {
  pinSources();
  const { refreshedScreeningReady } = await import("./refreshed-blocklists");
  expect(await refreshedScreeningReady()).toBe(true);
  expect(console.warn).not.toHaveBeenCalled();
  vi.setSystemTime(deadline + HOUR);
  feed.mockResolvedValueOnce(new Response(null, { status: 503 }));
  const tasks: Promise<void>[] = [];
  expect(await refreshedScreeningReady({ waitUntil: t => tasks.push(t) })).toBe(true);
  await Promise.all(tasks);
  expect(feed).toHaveBeenCalledTimes(9);
  expect(console.error).toHaveBeenCalledWith("[structured-log]", expect.objectContaining({
    metadata: expect.objectContaining({ phase: "metadata", failureClass: "upstream_5xx" }),
  }));
});

it("aborts a stalled metadata request before downloading the pinned live files", async () => {
  pinSources();
  feed.mockImplementationOnce(async (_url, init) => new Promise<Response>((_ok, fail) => {
    init?.signal?.addEventListener("abort", () => fail(Error("aborted")), { once: true });
  }));
  const { refreshedScreeningReady } = await import("./refreshed-blocklists");
  const outcome = refreshedScreeningReady();
  await vi.advanceTimersByTimeAsync(8001);
  expect(await outcome).toBe(true);
  expect(feed).toHaveBeenCalledTimes(7);
});

it.each([
  { checkedAt: deadline - 2 * HOUR }, { checkedAt: deadline + 1 },
  { date: deadline - 24 * HOUR }, { date: deadline + 1000 },
  { sha: "main" }, { date: "bad" },
])("refuses a stale, future or invalid pin %#", async overrides => {
  pinSources(overrides);
  feed.mockRejectedValueOnce(Error("offline"));
  const { refreshedScreeningReady } = await import("./refreshed-blocklists");
  expect(await refreshedScreeningReady()).toBe(false);
  expect(feed).toHaveBeenCalledTimes(2);
});

it("recovers from a broken response body with a fresh pin", async () => {
  pinSources();
  feed.mockResolvedValueOnce(new Response(new ReadableStream({
    start(controller) { controller.error(Error("disconnected")); },
  })));
  const { refreshedScreeningReady } = await import("./refreshed-blocklists");
  expect(await refreshedScreeningReady()).toBe(true);
});

it.each(["rejected", "redirect", "malformed", "older", "invalid list", "old exit data"])(
  "never uses pins to bypass %s", async kind => {
    pinSources();
    if (kind === "rejected") feed.mockResolvedValueOnce(new Response(null, { status: 403 }));
    if (kind === "redirect") feed.mockResolvedValueOnce(new Response(null, { status: 302 }));
    if (kind === "malformed") feed.mockResolvedValueOnce(Response.json([{ sha: "main" }]));
    if (kind === "older") source.date -= HOUR;
    if (kind === "invalid list") { feed.mockRejectedValueOnce(Error("offline")); source.vpn += "bad\n"; }
    if (kind === "old exit data") {
      feed.mockRejectedValueOnce(Error("offline")).mockRejectedValueOnce(Error("offline"));
      source.date = deadline - 25 * HOUR;
    }
    const { refreshedScreeningReady } = await import("./refreshed-blocklists");
    expect(await refreshedScreeningReady()).toBe(false);
  },
);

it("checks ordinary, VPN and exit addresses after the old cutoff with a single bounded refresh", async () => {
  const { enforceNetworkAccess } = await import("./network-access");
  const results = await Promise.all(["8.8.8.8", VPN4.split("/")[0], VPN6.split("/")[0], TOR4.split("\n")[0], TOR6.split("\n")[0]]
    .map(ip => enforceNetworkAccess(request(ip))));
  expect(results.map(r => r?.status ?? 200)).toEqual([200,403,403,403,403]);
  expect(feed).toHaveBeenCalledTimes(7);
  for (const [url, options] of feed.mock.calls) {
    expect(new URL(url).hostname).toMatch(/^(api\.github\.com|raw\.githubusercontent\.com)$/);
    expect(options).toMatchObject({ redirect: url.includes("/commits?") ? "manual" : "error",
      credentials: "omit", cache: "no-store" });
    expect(JSON.stringify([url,options])).not.toMatch(/8\.8\.8\.8|session-test|x-real-ip/i);
  }
  expect((await enforceNetworkAccess(request("127.0.0.1")))?.status).toBe(503);
});
const reviewed = ["2601:2100::/25", "2601:2180::/27"];
it("screens the complete reviewed December 21 IPv6 aggregates on a cold start", async () => {
  source.vpn6 = VPN6.trimEnd() + "\n" + reviewed.join("\n") + "\n";
  const { refreshedScreeningReady, screenRefreshedNetwork } = await import("./refreshed-blocklists");
  expect(await refreshedScreeningReady()).toBe(true);
  for (const ip of ["2601:2100::1", "2601:217f:ffff:ffff:ffff:ffff:ffff:ffff",
    "2601:2180::1", "2601:219f:ffff:ffff:ffff:ffff:ffff:ffff"]) {
    expect(await screenRefreshedNetwork(ip)).toMatchObject({ vpn: true });
  }
  expect(await screenRefreshedNetwork("2001:4860:4860::8888")).toMatchObject({ vpn: false });
  expect(feed).toHaveBeenCalledTimes(7);
});
it.each(["2601:2100::1/25", "2601:2100::/24", "2601:21a0::/27", "2601:2180::/26", "2601:2000::/25", "2601:2100::/25"])(
  "rejects a changed, unreviewed or duplicate aggregate %s", async extra => {
    source.vpn6 = VPN6.trimEnd() + "\n" + [...reviewed, extra].join("\n") + "\n";
    const { refreshedScreeningReady } = await import("./refreshed-blocklists");
    expect(await refreshedScreeningReady()).toBe(false);
  });
it("warms in the background without delaying the bundled decision", async () => {
  const { enforceNetworkAccess } = await import("./network-access");
  const tasks: Promise<void>[] = [];
  vi.setSystemTime(deadline - 5 * 60_000);
  expect(await enforceNetworkAccess(request(), { waitUntil: t => tasks.push(t) })).toBeNull();
  expect(tasks).toHaveLength(1);
  await Promise.all(tasks);
  vi.setSystemTime(deadline);
  expect(await enforceNetworkAccess(request())).toBeNull();
  expect(feed).toHaveBeenCalledTimes(7);
});
it.each(["error", "old", "future", "short", "malformed", "wide", "oversize", "incomplete", "redirect", "offline"])(
  "blocks without a valid local copy when the upstream response is %s", async kind => {
    const { enforceNetworkAccess } = await import("./network-access");
    if (kind === "error") source.status = "error";
    if (kind === "old") source.date = deadline - 48 * HOUR;
    if (kind === "future") source.date = deadline + HOUR;
    if (kind === "short") source.vpn = "8.8.8.8/32";
    if (kind === "malformed") source.vpn += "bad\n";
    if (kind === "wide") source.vpn += "8.0.0.0/8\n";
    if (kind === "oversize") source.vpn = "x".repeat(450001);
    if (kind === "incomplete") source.tor = TOR6.split("\n").slice(1).join("\n");
    if (kind === "redirect") feed.mockResolvedValueOnce(new Response("", {status:302}));
    if (kind === "offline") feed.mockRejectedValueOnce(Error("offline"));
    expect((await enforceNetworkAccess(request()))?.status).toBe(503);
    const calls = feed.mock.calls.length;
    expect((await enforceNetworkAccess(request()))?.status).toBe(503);
    expect(feed.mock.calls.length).toBe(calls);
  });
it("retains a verified copy across failed refreshes, expires it and recovers on fresh data", async () => {
  const { enforceNetworkAccess } = await import("./network-access");
  const tasks: Promise<void>[] = [];
  expect(await enforceNetworkAccess(request())).toBeNull();
  source.status = "error"; vi.setSystemTime(deadline + 2 * HOUR);
  expect(await enforceNetworkAccess(request(), { waitUntil: t => tasks.push(t) })).toBeNull();
  await Promise.all(tasks);
  expect((await enforceNetworkAccess(request(TOR4.split("\n")[0])))?.status).toBe(403);
  vi.setSystemTime(deadline + 31 * HOUR);
  expect((await enforceNetworkAccess(request()))?.status).toBe(503);
  source.status = "ok"; source.date = deadline + 31 * HOUR;
  vi.setSystemTime(deadline + 32 * HOUR);
  expect(await enforceNetworkAccess(request())).toBeNull();
});
it("never extends the 48 hour ceiling on repeated identical data", async () => {
  const { enforceNetworkAccess } = await import("./network-access");
  source.date = deadline - 47 * HOUR;
  expect(await enforceNetworkAccess(request())).toBeNull();
  vi.setSystemTime(deadline + HOUR);
  expect((await enforceNetworkAccess(request()))?.status).toBe(503);
});
it("does not enable refresh for the old temporary provider", async () => {
  const { enforceNetworkAccess } = await import("./network-access");
  vi.stubEnv("ALPHA_NETWORK_ACCESS_PROVIDER","temporary-blocklists");
  expect((await enforceNetworkAccess(request()))?.status).toBe(503);
  expect(feed).not.toHaveBeenCalled();
});
it("checks for new data at expiry even when the last refresh was less than an hour ago", async () => {
  const { enforceNetworkAccess } = await import("./network-access");
  source.date = deadline - 48 * HOUR + 300_000;
  expect(await enforceNetworkAccess(request())).toBeNull();
  vi.setSystemTime(deadline + 300_000);
  source.date = deadline;
  expect(await enforceNetworkAccess(request())).toBeNull();
  expect(feed.mock.calls.length).toBe(14);
});
it("recovers quickly from a failed cold start and shares requests", async () => {
  const { enforceNetworkAccess } = await import("./network-access");
  feed.mockRejectedValueOnce(Error("temporary outage"));
  expect((await enforceNetworkAccess(request()))?.status).toBe(503);
  vi.setSystemTime(deadline + 11000);
  expect(await enforceNetworkAccess(request())).toBeNull();
});
it("aborts stalled fetches without accepting an unchecked connection", async () => {
  const { enforceNetworkAccess } = await import("./network-access");
  feed.mockImplementationOnce(async (_url, init) => new Promise<Response>((_ok, fail) => {
    init?.signal?.addEventListener("abort", () => fail(Error("aborted")), { once: true });
  }));
  const outcome = enforceNetworkAccess(request());
  await vi.advanceTimersByTimeAsync(30_001);
  expect((await outcome)?.status).toBe(503);
  expect(feed.mock.calls.length).toBe(2);
});
it("requires VPN and Tor mode for refreshed lists", async () => {
  const { enforceNetworkAccess } = await import("./network-access");
  vi.stubEnv("ALPHA_NETWORK_ACCESS_MODE", "tor-only");
  expect((await enforceNetworkAccess(request()))?.status).toBe(503);
  expect(feed).not.toHaveBeenCalled();
});
it("does not replace a current list with an older revision", async () => {
  const { enforceNetworkAccess } = await import("./network-access");
  const tasks: Promise<void>[] = [];
  expect(await enforceNetworkAccess(request())).toBeNull();
  vi.setSystemTime(deadline + 2 * HOUR);
  source.date -= HOUR;
  source.vpn += "8.8.8.8/32\n";
  expect(await enforceNetworkAccess(request(), { waitUntil: t => tasks.push(t) })).toBeNull();
  await Promise.all(tasks);
  expect(await enforceNetworkAccess(request())).toBeNull();
});
it("adopts validated newer data and enforces the updated decision", async () => {
  const { enforceNetworkAccess } = await import("./network-access");
  const tasks: Promise<void>[] = [];
  expect(await enforceNetworkAccess(request())).toBeNull();
  vi.setSystemTime(deadline + 2 * HOUR);
  source.date = deadline + HOUR;
  source.vpn += "8.8.8.8/32\n";
  expect(await enforceNetworkAccess(request(), { waitUntil: t => tasks.push(t) })).toBeNull();
  await Promise.all(tasks);
  expect((await enforceNetworkAccess(request()))?.status).toBe(403);
});

const health = () => new NextRequest("https://www.alphatraders.co.il/api/health");
it("keeps a new deployment unready when only its emergency bundle is available", async () => {
  const { enforceNetworkAccess } = await import("./network-access");
  vi.setSystemTime(deadline - 60_000);
  feed.mockRejectedValueOnce(Error("offline"));
  const denied = await enforceNetworkAccess(health());
  expect(denied?.status).toBe(503);
  expect(denied?.headers.get("cache-control")).toBe("no-store");
  expect(await enforceNetworkAccess(request())).toBeNull();
  vi.advanceTimersByTime(11_000);
  expect(await enforceNetworkAccess(health())).toBeNull();
  expect((await enforceNetworkAccess(request(TOR4.split("\n")[0])))?.status).toBe(403);
});
it("readiness and entry share one refresh and reject data past its deadline", async () => {
  const { enforceNetworkAccess } = await import("./network-access");
  expect(await Promise.all([enforceNetworkAccess(health()),enforceNetworkAccess(request())])).toEqual([null,null]);
  expect(feed).toHaveBeenCalledTimes(7);
  source.status = "error";
  vi.setSystemTime(deadline + 31 * HOUR);
  expect((await enforceNetworkAccess(health()))?.status).toBe(503);
  expect((await enforceNetworkAccess(request()))?.status).toBe(503);
});
it("uses the same immutable revision through the API on a raw-file outage", async () => {
  const { enforceNetworkAccess } = await import("./network-access");
  const original = feed.getMockImplementation()!;
  try {
    feed.mockImplementation(async (url, opts) => {
      if (url.includes("/commits?")) return original(url, opts);
      if (url.startsWith("https://raw.githubusercontent.com/")) return new Response("",{status:503});
      if (!url.startsWith("https://api.github.com/repos/") || !url.endsWith("?ref=" + sha)
          || new Headers(opts?.headers).get("accept") !== "application/vnd.github.raw+json"
          || opts?.redirect !== "error" || opts?.credentials !== "omit") throw Error("unsafe fallback");
      return original("https://raw.githubusercontent.com/" + sha + "/" + url.split("/contents/")[1].split("?")[0], opts);
    });
    expect(await enforceNetworkAccess(health())).toBeNull();
    expect(feed).toHaveBeenCalledTimes(12);
    expect((await enforceNetworkAccess(request(VPN4.split("/")[0])))?.status).toBe(403);
    source.status = "error";
    vi.setSystemTime(deadline + 31 * HOUR);
    expect((await enforceNetworkAccess(health()))?.status).toBe(503);
  } finally { feed.mockImplementation(original); }
});
