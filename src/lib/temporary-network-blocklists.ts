import "server-only";
import { normalizeClientIp, isPublicClientIp } from "@/lib/client-ip";

type Range = { start: bigint; end: bigint };
type Snapshot = { until: number; vpn4: Range[]; vpn6: Range[]; tor: Set<string> };
const FEEDS = [
  "https://raw.githubusercontent.com/X4BNet/lists_vpn/main/output/vpn/ipv4.txt",
  "https://raw.githubusercontent.com/X4BNet/lists_vpn/main/output/vpn/ipv6.txt",
  "https://check.torproject.org/torbulkexitlist",
] as const;
const FRESH_MS = 15 * 60_000;
const STALE_LIMIT_MS = 2 * 60 * 60_000;
const RETRY_DELAY_MS = 30_000;
const MAX_BYTES = 1_048_576;
const MAX_LINES = 40_000;

let cached: Snapshot | null = null;
let pending: Promise<Snapshot | null> | null = null;
let nextAttempt = 0;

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

async function download(url: typeof FEEDS[number]): Promise<string> {
  // Requests fetch only public data: no visitor address, user-agent, cookies,
  // session fields, secrets or other request headers are forwarded.
  const response = await fetch(url, { signal: AbortSignal.timeout(3_000), redirect: "error", cache: "no-store" });
  if (!response.ok || !response.body) throw Error("Network data unavailable");
  const length = Number(response.headers.get("content-length"));
  if (length > MAX_BYTES) throw Error("Oversized network data");
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let total = 0, content = "";
  try {
    for (;;) {
      const result = await reader.read();
      if (result.done) break;
      total += result.value.byteLength;
      if (total > MAX_BYTES) {
        void reader.cancel().catch(() => undefined);
        throw Error("Oversized network data");
      }
      content += decoder.decode(result.value, { stream: true });
    }
  } finally { reader.releaseLock(); }
  return content + decoder.decode();
}

async function refresh(): Promise<Snapshot | null> {
  try {
    const [ipv4, ipv6, torRaw] = await Promise.all(FEEDS.map(download));
    const vpn4 = parseVpnRanges(ipv4, 4), vpn6 = parseVpnRanges(ipv6, 6), tor = parseTor(torRaw);
    if (vpn4.length < 100 || vpn6.length < 10) throw Error("Incomplete VPN data");
    return { until: Date.now() + FRESH_MS, vpn4, vpn6, tor };
  } catch { return null; }
}

export function fallbackExpiry(value: string | undefined): number {
  if (!value || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(value)) return 0;
  const expires = Date.parse(value);
  return Number.isFinite(expires) && expires > Date.now() && expires - Date.now() <= 48 * 60 * 60_000 ? expires : 0;
}

export async function screenTemporaryNetwork(ip: string, expiresAt: number) {
  if (!expiresAt || Date.now() >= expiresAt || !isPublicClientIp(ip)) return null;
  if ((!cached || Date.now() >= cached.until) && (pending || Date.now() >= nextAttempt)) {
    if (!pending) {
      pending = refresh().then((result) => {
        if (result) cached = result;
        else nextAttempt = Date.now() + RETRY_DELAY_MS;
        return result;
      }).finally(() => { pending = null; });
    }
    await pending;
  }
  if (!cached || Date.now() >= expiresAt || Date.now() >= cached.until + STALE_LIMIT_MS) return null;
  return { tor: cached.tor.has(ip), vpn: inVpnRanges(ip.includes(":") ? cached.vpn6 : cached.vpn4, ip) };
}
