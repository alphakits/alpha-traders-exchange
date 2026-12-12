import "server-only";
import { normalizeClientIp, isPublicClientIp } from "@/lib/client-ip";
import { VPN4, VPN6, TOR4, TOR6 } from "./temporary-network-snapshot";

type Range = { start: bigint; end: bigint };
type Snapshot = { vpn4: Range[]; vpn6: Range[]; tor: Set<string> };
const MAX_LINES = 40_000;
const SNAPSHOT_VERIFIED_AT = Date.parse("2026-12-12T14:30:00Z");
const SNAPSHOT_MAX_AGE_MS = 30 * 60 * 60_000;
let cached: Snapshot | null = null;

function asNumber(ip: string): bigint {
  if (!ip.includes(":")) return ip.split(".").reduce((n, octet) => (n << BigInt(8)) | BigInt(octet), BigInt(0));
  const [left, right] = ip.split("::");
  const a = left ? left.split(":") : [];
  const b = right ? right.split(":") : [];
  const segments = right === undefined ? a : [...a, ...Array(8 - a.length - b.length).fill("0"), ...b];
  return segments.reduce((n, item) => (n << BigInt(16)) | BigInt(`0x${item}`), BigInt(0));
}

function entries(body: string): string[] {
  const values = body.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
  if (values.length > MAX_LINES) throw Error("Oversized network data");
  return values;
}

export function parseVpnRanges(body: string, version: 4 | 6): Range[] {
  const bits = version === 4 ? 32 : 128;
  const values = entries(body).map((line): Range => {
    const m = /^([0-9a-fA-F.:]+)\/(\d{1,3})$/.exec(line);
    if (!m) throw Error("Invalid network entry");
    const ip = normalizeClientIp(m[1]);
    const prefix = Number(m[2]);
    if (!ip || ip.includes(":") !== (version === 6) || !isPublicClientIp(ip)
      || prefix < (version === 4 ? 8 : 16) || prefix > bits) throw Error("Invalid network prefix");
    const hostBits = BigInt(bits - prefix);
    const start = (asNumber(ip) >> hostBits) << hostBits;
    return { start, end: start + (BigInt(1) << hostBits) - BigInt(1) };
  });
  values.sort((a, b) => a.start < b.start ? -1 : a.start > b.start ? 1 : 0);
  const merged: Range[] = [];
  for (const range of values) {
    const tail = merged.at(-1);
    if (!tail || range.start > tail.end + BigInt(1)) merged.push(range);
    else if (range.end > tail.end) tail.end = range.end;
  }
  return merged;
}

export function inVpnRanges(ranges: Range[], ip: string): boolean {
  const value = asNumber(ip);
  let low = 0, high = ranges.length - 1;
  while (low <= high) {
    const mid = (low + high) >>> 1, range = ranges[mid];
    if (value < range.start) high = mid - 1;
    else if (value > range.end) low = mid + 1;
    else return true;
  }
  return false;
}

function parseTor(body: string): Set<string> {
  const ips = new Set(entries(body).map((line) => {
    const ip = normalizeClientIp(line);
    if (!ip || !isPublicClientIp(ip)) throw Error("Invalid Tor entry");
    return ip;
  }));
  if (ips.size < 100) throw Error("Incomplete Tor data");
  return ips;
}

function loadBundledLists(): Snapshot {
  const vpn4 = parseVpnRanges(VPN4, 4), vpn6 = parseVpnRanges(VPN6, 6);
  const tor = parseTor(TOR4 + "\n" + TOR6);
  if (vpn4.length < 100 || vpn6.length < 10) throw Error("Incomplete VPN data");
  return { vpn4, vpn6, tor };
}

export function fallbackExpiry(value: string | undefined): number {
  if (!value || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(value)) return 0;
  const expires = Date.parse(value);
  return Number.isFinite(expires) && expires > Date.now() && expires - Date.now() <= 48 * 60 * 60_000 ? expires : 0;
}

export async function screenTemporaryNetwork(ip: string, expiresAt: number) {
  const now = Date.now();
  if (!expiresAt || now >= expiresAt || now >= SNAPSHOT_VERIFIED_AT + SNAPSHOT_MAX_AGE_MS || !isPublicClientIp(ip)) return null;
  try {
    cached ??= loadBundledLists();
    return { tor: cached.tor.has(ip), vpn: inVpnRanges(ip.includes(":") ? cached.vpn6 : cached.vpn4, ip) };
  } catch { return null; }
}
