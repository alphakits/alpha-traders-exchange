// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { fallbackExpiry, inVpnRanges, parseVpnRanges, screenTemporaryNetwork } from "./temporary-network-blocklists";
import { VPN4, VPN6, TOR4, TOR6 } from "./temporary-network-snapshot";

afterEach(() => vi.useRealTimers());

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
it("checks actual IPv4, IPv6 and Tor snapshot rows before allowing ordinary addresses", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-12T14:35:00Z"));
  const expires = fallbackExpiry("2026-12-13T10:00:00Z");
  expect(expires).toBeGreaterThan(Date.now());
  expect(await screenTemporaryNetwork("8.8.8.8",expires)).toEqual({tor:false,vpn:false});
  expect(await screenTemporaryNetwork(VPN4.split("\n")[0].split("/")[0],expires)).toMatchObject({vpn:true});
  expect(await screenTemporaryNetwork(VPN6.split("\n")[0].split("/")[0],expires)).toMatchObject({vpn:true});
  expect(await screenTemporaryNetwork(TOR4.split("\n")[0],expires)).toMatchObject({tor:true});
  expect(await screenTemporaryNetwork(TOR6.split("\n")[0],expires)).toMatchObject({tor:true});
  expect(await screenTemporaryNetwork("127.0.0.1",expires)).toBeNull();
  expect(await screenTemporaryNetwork("8.8.8.8",Date.now()-1)).toBeNull();
  vi.setSystemTime(new Date("2026-12-14T00:00:00Z"));
  expect(await screenTemporaryNetwork("8.8.8.8",Date.now()+60_000)).toBeNull();
  expect(fallbackExpiry("not a date")).toBe(0);
});
