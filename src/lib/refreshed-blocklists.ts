import "server-only";
import { isPublicClientIp, normalizeClientIp } from "./client-ip";
import { logEvent } from "./structured-logging";
import buildPins from "./screening-build-pins.json";
import {
  inVpnRanges, parseVpnRanges, screenTemporaryNetwork, fallbackExpiry,
} from "./temporary-network-blocklists";

const HOUR = 3_600_000;
const VPN = "X4BNet/lists_vpn";
const TOR = "fschaefer/tor-exits";
type Lists = {
  vpn4: ReturnType<typeof parseVpnRanges>;
  vpn6: ReturnType<typeof parseVpnRanges>;
  tor: Set<string>;
  vpnDate: number;
  torDate: number;
  until: number;
};
type Background = { waitUntil(task: Promise<void>): void };
let current: Lists | undefined;
let pending: Promise<void> | undefined;
let retryAt = 0;
let failures = 0;

// Only transport failures are eligible for a recently observed revision.
// Never fall back on malformed metadata, an older commit or rejected data.
class SourceUnavailable extends Error {}

// Only public, fixed sources. No incoming request data, credentials or redirects.
async function read(url: string, limit: number, signal: AbortSignal, rawApi = false, metadata = false) {
  let response: Response;
  try {
    response = await fetch(url, {
      signal, redirect: metadata ? "manual" : "error", credentials: "omit", cache: "no-store",
      headers: { "User-Agent": "AlphaTraders-list-refresh/1",
        ...(rawApi ? { Accept: "application/vnd.github.raw+json" } : {}) },
    });
  } catch {
    throw new SourceUnavailable(signal.aborted ? "timeout" : "transport");
  }
  if (response.type === "opaqueredirect" || response.redirected) throw Error("Unexpected redirect");
  if (response.status === 429 || (response.status === 403 && response.headers.get("x-ratelimit-remaining") === "0"))
    throw new SourceUnavailable("rate_limit");
  if (response.status >= 500 && response.status < 600) throw new SourceUnavailable("upstream_5xx");
  if (response.status !== 200 || !response.body) throw Error("Source unavailable");
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let result = "";
  try {
    while (true) {
      const { value, done } = await reader.read().catch(() => {
        throw new SourceUnavailable(signal.aborted ? "timeout" : "transport");
      });
      if (done) return result + decoder.decode();
      limit -= value.byteLength;
      if (limit < 0) throw Error("Source too large");
      result += decoder.decode(value, { stream: true });
    }
  } finally { reader.releaseLock(); }
}

function checkTime(value: number) {
  const age = Date.now() - value;
  if (!Number.isSafeInteger(value) || age < -300_000 || age >= 48 * HOUR) throw Error("Stale source");
  return value;
}

type Repository = typeof VPN | typeof TOR;
type Pin = { sha: string; date: number; checkedAt: number };
function recentPin(repository: Repository) {
  const pin = (buildPins as Partial<Record<Repository, Pin>>)[repository];
  const now = Date.now();
  if (current || !pin || typeof pin.sha !== "string" || !/^[0-9a-f]{40}$/.test(pin.sha)
      || !Number.isSafeInteger(pin.checkedAt) || !Number.isSafeInteger(pin.date)
      || pin.checkedAt > now || now - pin.checkedAt >= 2 * HOUR
      || pin.date > pin.checkedAt || now - pin.date >= 24 * HOUR) return;
  return pin;
}

async function revision(repository: Repository, path: string, signal: AbortSignal) {
  const url = "https://api.github.com/repos/" + repository + "/commits?path=" + encodeURIComponent(path) + "&per_page=1";
  const backup = recentPin(repository);
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (signal.aborted) throw Error("Cancelled");
  signal.addEventListener("abort", cancel, { once: true });
  const timer = backup ? setTimeout(cancel, 8000) : undefined;
  let raw: string;
  try {
    raw = await read(url, 65536, controller.signal, false, true);
  } catch (error) {
    if (signal.aborted || !(error instanceof SourceUnavailable) || !backup || !recentPin(repository)) throw error;
    return { repository, sha: backup.sha, date: backup.date, fallback: error.message };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", cancel);
  }
  const data = JSON.parse(raw);
  const sha = data?.[0]?.sha;
  if (!Array.isArray(data) || data.length !== 1 || typeof sha !== "string" || !/^[0-9a-f]{40}$/.test(sha))
    throw Error("Invalid revision");
  const date = checkTime(Date.parse(data[0].commit.committer.date));
  if (backup && date < backup.date) throw Error("Older source");
  return {
    repository, sha, date, fallback: null,
  };
}

// Two transports for the same immutable revision. Never fall back to a
// floating branch, bypass validation, extend a deadline or forward credentials.
async function download(source: Awaited<ReturnType<typeof revision>>, path: string, limit: number, signal: AbortSignal) {
  const { repository, sha } = source;
  const primary = new AbortController();
  const cancel = () => primary.abort();
  if (signal.aborted) throw Error("Cancelled");
  signal.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(cancel, 12_000);
  try {
    return await read("https://raw.githubusercontent.com/" + repository + "/" + sha + "/" + path, limit, primary.signal);
  } catch {
    if (signal.aborted) throw Error("Cancelled");
    return read("https://api.github.com/repos/" + repository + "/contents/" + path + "?ref=" + sha, limit, signal, true);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", cancel);
    primary.abort();
  }
}

function vpnRanges(raw: string, v: 4 | 6) {
  const rows = raw.trim().split(/\r?\n/);
  const min = v === 4 ? 8000 : 450;
  const max = v === 4 ? 18000 : 1500;
  // X4BNet/lists_vpn 3165d3b added these two exact IPv6 aggregates.
  // Keep their entire address space in the blocklist. A different broad
  // prefix (including a host-bit alias) or a repeated entry requires review.
  const reviewed = new Set(["2601:2100::/25", "2601:2180::/27"]);
  if (rows.length < min || rows.length > max || rows.some(row => {
    const prefix = Number(row.split("/")[1]);
    if (v === 4) return prefix < 16;
    return prefix < 28 && !reviewed.delete(row);
  })) throw Error("Implausible VPN data");
  const ranges = parseVpnRanges(raw, v);
  const coverage = ranges.reduce((sum, r) => sum + r.end - r.start + BigInt(1), BigInt(0));
  // Number of addresses in the reviewed December 12 snapshot for each family.
  const baseline = v === 4 ? BigInt(3329078) : BigInt("64660241292310532420323768270848");
  // Adjacent CIDRs are merged, so validate the resulting interval count separately.
  if (ranges.length < (v === 4 ? 5000 : 300) || coverage * BigInt(2) < baseline || coverage > baseline * BigInt(2))
    throw Error("Unexpected network coverage");
  return ranges;
}

function exits(body: string, version: 4 | 6, count: unknown) {
  const rows = body.trim().split(/\r?\n/);
  if (rows.length !== count || rows.length < (version === 4 ? 700 : 400) || rows.length > 5000)
    throw Error("Incomplete exit list");
  const result = new Set<string>();
  for (const row of rows) {
    const ip = normalizeClientIp(row);
    if (!ip || !isPublicClientIp(ip) || ip.includes(":") !== (version === 6)) throw Error("Invalid exit address");
    result.add(ip);
  }
  if (result.size !== count) throw Error("Duplicate exits");
  return result;
}

async function update() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30_000);
  const signal = controller.signal;
  let phase = "metadata";
  try {
    const [vpn, tor] = await Promise.all([revision(VPN, "output/vpn", signal), revision(TOR, "meta.json", signal)]);
    phase = "download";
    const [v4, v6, t4, t6, meta] = await Promise.all([
      download(vpn, "output/vpn/ipv4.txt", 450000, signal),
      download(vpn, "output/vpn/ipv6.txt", 100000, signal),
      download(tor, "tor-exits.ipv4", 100000, signal),
      download(tor, "tor-exits.ipv6", 220000, signal),
      download(tor, "meta.json", 32000, signal),
    ]);
    phase = "validation";
    const info = JSON.parse(meta);
    if (info.status !== "ok" || !Number.isSafeInteger(info.generated)) throw Error("Unhealthy exit feed");
    const torDate = checkTime(Math.min(tor.date, checkTime(info.generated * 1000)));
    const vpnDate = checkTime(vpn.date);
    if (current && (torDate < current.torDate || vpnDate < current.vpnDate)) throw Error("Older source");
    const tor4 = exits(t4, 4, info.counts.ipv4), tor6 = exits(t6, 6, info.counts.ipv6);
    // One atomic replacement. Re-reading unchanged inputs cannot extend their source expiry.
    const until = Math.min(Date.now() + 30 * HOUR, Math.min(vpnDate, torDate) + 48 * HOUR);
    const candidate = { vpn4: vpnRanges(v4, 4), vpn6: vpnRanges(v6, 6),
      tor: new Set([...tor4, ...tor6]), vpnDate, torDate, until };
    if (until <= Date.now()) throw Error("Expired during refresh");
    const pinned = !!(vpn.fallback || tor.fallback);
    if (pinned && ((vpn.fallback && !recentPin(VPN)) || (tor.fallback && !recentPin(TOR))
        || until - Date.now() <= 24 * HOUR)) throw Error("Insufficient freshness");
    current = candidate;
    failures = 0;
    retryAt = Math.min(until, Date.now() + (pinned ? 300_000 : HOUR));
    const nearExpiry = until - Date.now() <= 24 * HOUR;
    logEvent(nearExpiry || pinned ? "warn" : "info", { event: "screening_list_refresh", outcome: "success",
      reason: nearExpiry ? "expires_soon" : "verified", metadata: { validUntil: new Date(until).toISOString(),
        ...(pinned ? { revisionSource: "build_pin", vpnFallback: vpn.fallback, torFallback: tor.fallback } : {}) } });
  } catch (error) {
    const now = Date.now();
    const availableUntil = current && current.until > now ? current.until : 0;
    const backoff = Math.min(300_000, 10_000 * (2 ** Math.min(failures++, 5)));
    // At startup retry within the rollout window even if an old bundle is present.
    retryAt = availableUntil > now ? Math.min(availableUntil, now + 300_000) : now + backoff;
    logEvent("error", { event: "screening_list_refresh", outcome: "failed", reason: "refresh_unavailable",
      metadata: { phase: signal.aborted ? "timeout" : phase,
        ...(error instanceof SourceUnavailable ? { failureClass: error.message } : {}),
        validUntil: current ? new Date(current.until).toISOString() : null } });
  } finally {
    clearTimeout(timeout);
    controller.abort();
    pending = undefined;
  }
}

function refreshIfDue(event?: Background) {
  if (!pending && Date.now() >= retryAt) pending = update();
  const task = pending;
  if (task && event) event.waitUntil(task);
  return task;
}

// Readiness runs inside the same middleware instance that screens visitors.
// A temporary boot snapshot alone cannot qualify a new deployment for traffic.
export async function refreshedScreeningReady(event?: Background) {
  const task = refreshIfDue(event);
  if (!current || current.until <= Date.now()) await task;
  return !!current && current.until > Date.now();
}

// Separate opt-in provider. Existing temporary mode and its hard cutoff are unchanged.
export async function screenRefreshedNetwork(ip: string, event?: Background) {
  if (!isPublicClientIp(ip)) return null;
  const task = refreshIfDue(event);
  if (!current || current.until <= Date.now()) {
    const bundled = await screenTemporaryNetwork(ip, fallbackExpiry(process.env.ALPHA_TEMPORARY_SCREENING_EXPIRES_AT));
    if (bundled) return bundled;
    if (task) await task;
  }
  const active = current;
  if (!active || active.until <= Date.now()) return null;
  return { tor: active.tor.has(ip), vpn: inVpnRanges(ip.includes(":") ? active.vpn6 : active.vpn4, ip) };
}
