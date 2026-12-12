// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { fallbackExpiry, inVpnRanges, parseVpnRanges, screenTemporaryNetwork } from "./temporary-network-blocklists";

afterEach(() => vi.unstubAllGlobals());

it("matches IPv4 and IPv6 exactly across CIDR boundaries", () => {
  const v4 = parseVpnRanges("45.1.0.0/25\n45.1.1.0/25",4);
  const v6 = parseVpnRanges("2602:1::/48",6);
  expect(inVpnRanges(v4,"45.1.0.127")).toBe(true);
  expect(inVpnRanges(v4,"45.1.0.128")).toBe(false);
  expect(inVpnRanges(v6,"2602:1::42")).toBe(true);
  expect(inVpnRanges(v6,"2602:1:1::42")).toBe(false);
  expect(() => parseVpnRanges("0.0.0.0/0",4)).toThrow();
  expect(() => parseVpnRanges("garbage",4)).toThrow();
});
it("screens Tor, VPN and ordinary addresses locally, coalesces downloads, and fails closed on expired policy", async () => {
  const fetchMock = vi.fn(async (url: string, opts: RequestInit) => {
    expect(opts).toMatchObject({ redirect: "error", cache: "no-store" });
    expect(opts.body).toBeUndefined();
    expect(opts.headers).toBeUndefined();
    if (url.endsWith("/ipv4.txt")) return new Response(Array.from({ length:120 }, (_,i) => `45.0.${i}.0/25`).join("\n"));
    if (url.endsWith("/ipv6.txt")) return new Response(Array.from({ length:20 }, (_,i) => `2602:${i+1}::/48`).join("\n"));
    if (url === "https://check.torproject.org/torbulkexitlist") return new Response(Array.from({ length:150 }, (_,i) => `185.220.0.${i+1}`).join("\n"));
    throw Error("Unexpected URL");
  });
  vi.stubGlobal("fetch", fetchMock);
  const expires = Date.now()+60_000;
  const verdicts = await Promise.all(["8.8.8.8","45.0.7.127","185.220.0.1","127.0.0.1"].map(ip => screenTemporaryNetwork(ip,expires)));
  expect(verdicts).toEqual([{tor:false,vpn:false},{tor:false,vpn:true},{tor:true,vpn:false},null]);
  expect(fetchMock).toHaveBeenCalledTimes(3);
  expect(await screenTemporaryNetwork("8.8.8.8",Date.now()-1)).toBeNull();
  expect(fallbackExpiry("not a date")).toBe(0);
});
