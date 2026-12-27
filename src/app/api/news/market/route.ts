import { NextResponse } from "next/server";
import type { Pool } from "pg";
import { requireApiUser } from "@/lib/api-auth";
import { readBulletins } from "@/lib/intelligence/bulletin-store";
import { bulletinHeadlines, type Headline } from "@/lib/intelligence/bulletin";
import { readMarketBrief } from "@/lib/intelligence/brief";
import { readBoard, selection, type WeekPage } from "@/lib/intelligence/member-board";
import { isCurrentAlert } from "@/lib/intelligence/news-policy";
import { getRuntimePostgresPool } from "@/lib/postgres-runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "private, no-store", Vary: "Cookie" };
const reject = (status: number) => NextResponse.json({ ok: false }, {
  status, headers: status === 503 ? { ...headers, "Retry-After": "10" } : headers,
});

type Slice = ReturnType<typeof selection>;
type Entry = { result: Promise<string | WeekPage>; expires: number };
type State = { entries: Map<string, Entry>; readers: number; waiting: number; wake: Set<() => void> };
const caches = new WeakMap<Pool, State>();

// Keep only normalized, shareable selections. Never retain URLs, search terms,
// personalized responses, request headers or session information.
function cacheKey(slice?: Slice) {
  if (!slice) return "brief";
  if (slice.view !== "week") return slice.view;
  if (slice.search) return null;
  return JSON.stringify([slice.view, slice.start, slice.end, slice.topic, slice.high, slice.cursor, !!slice.today]);
}

async function project(pool: Pool, slice?: Slice) {
  if (!slice) {
    const { stories, delayed } = await readMarketBrief(pool);
    if (!Array.isArray(stories) || typeof delayed !== "boolean") throw new Error("Invalid market brief");
    return JSON.stringify({ stories, delayed });
  }
  const data = await readBoard(pool, slice);
  if (typeof data.delayed === "boolean") {
    const { delayed } = data;
    if (slice.view === "context" && "releases" in data && Array.isArray(data.releases) && Array.isArray(data.agenda)) {
      return JSON.stringify({ releases: data.releases, agenda: data.agenda, delayed });
    }
    if (slice.view === "ticker" && "highlights" in data && Array.isArray(data.highlights) && data.highlights.length <= 6) {
      return JSON.stringify({ highlights: data.highlights, delayed });
    }
    if (slice.view === "markets" && "quotes" in data && Array.isArray(data.quotes)) {
      return JSON.stringify({ quotes: data.quotes, delayed });
    }
    if (slice.view === "calendar" && "calendar" in data && Array.isArray(data.calendar)) {
      return JSON.stringify({ calendar: data.calendar, delayed });
    }
    if ((slice.view === "week" || slice.view === "breaking") && "stories" in data && Array.isArray(data.stories)
      && (data.next === null || typeof data.next === "string")) {
      const arrivals = slice.view === "week" && slice.today && !slice.cursor && !delayed &&
        Array.isArray(data.arrivals) && data.arrivals.length ? data.arrivals.slice(0, 2) : undefined;
      const reports = slice.view === "week" && slice.today && !slice.cursor && !delayed &&
        slice.topic === "all" && !slice.high && !slice.search &&
        Array.isArray(data.reports) && data.reports.length ? data.reports.slice(0, 2) : undefined;
      // Reuse the authenticated feed's bounded reader and refresh cadence.
      // An unavailable editorial store must not interrupt worker updates.
      let bulletins: Headline[] = [];
      if (slice.view === "week" && !slice.cursor && slice.topic === "all" && !poolBusy(pool)) {
        try {
          bulletins = bulletinHeadlines(await readBulletins(undefined, pool), slice.start, slice.end, slice.search);
        } catch {
          console.warn("alpha_intelligence_bulletins_unavailable");
        }
      }
      const page = { stories: data.stories, next: data.next, delayed,
        ...(bulletins.length ? { bulletins } : {}),
        ...(arrivals ? { arrivals } : {}), ...(reports ? { reports } : {}) };
      return slice.view === "breaking" ? page : JSON.stringify(page);
    }
  }
  throw new Error("Invalid member projection");
}

// Distinct views can overlap on tab changes. Wait for one local read only.
// Never queue in Postgres or keep a timed-out listener.
function nextReader(state: State, signal: AbortSignal) {
  return new Promise<boolean>((resolve) => {
    const finish = (ready: boolean) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      state.wake.delete(wake);
      resolve(ready);
    };
    const wake = () => finish(true);
    const cancel = () => finish(false);
    const timer = setTimeout(cancel, 250);
    state.wake.add(wake);
    signal.addEventListener("abort", cancel, { once: true });
  });
}

function poolBusy(pool: Pool) {
  return pool.waitingCount > 0 ||
    pool.totalCount - pool.idleCount >= Math.max(1, (pool.options?.max ?? 5) - 1);
}

async function memberBrief(pool: Pool, signal: AbortSignal, slice?: Slice) {
  let state = caches.get(pool);
  if (!state) {
    state = { entries: new Map(), readers: 0, waiting: 0, wake: new Set() };
    caches.set(pool, state);
  }
  if (signal.aborted || state.waiting >= 64) return null;
  state.waiting++;
  try {
    const { entries } = state;
    const key = cacheKey(slice);
    const now = Date.now();
    for (const [k, entry] of entries) if (entry.expires <= now) entries.delete(k);
    const hit = key === null ? undefined : entries.get(key);
    if (hit) return await hit.result;

    // At most two member queries can use the platform's five connections.
    // Yield to queued operations and leave a spare slot for account traffic.
    if (state.readers >= 2 && key !== null && !poolBusy(pool)) {
      if (!(await nextReader(state, signal)) || signal.aborted) return null;
      // The first waiter may already have started this exact projection.
      const joined = entries.get(key);
      if (joined && joined.expires > Date.now()) return await joined.result;
    }
    if (state.readers >= 2 || poolBusy(pool)) return null;
    state.readers++;
    try {
      if (key === null) return await project(pool, slice);
      if (entries.size >= 24) {
        // Never evict an in-flight read. Other callers can still join it.
        for (const [k, entry] of entries) {
          if (entry.expires !== Infinity) { entries.delete(k); break; }
        }
      }
      const entry = { result: project(pool, slice), expires: Infinity };
      entries.set(key, entry);
      const result = await entry.result;
      entry.expires = Date.now() + (slice?.view === "context" ? 60_000 : 10_000);
      return result;
    } catch (error) {
      if (key !== null) entries.delete(key);
      throw error;
    } finally {
      state.readers--;
      for (const wake of state.wake) wake();
    }
  } finally {
    state.waiting--;
  }
}

export async function GET(request: Request) {
  if (process.env.ALPHA_INTELLIGENCE_ENABLED !== "true" || process.env.ALPHA_INTELLIGENCE_MEMBER_NEWS !== "true") {
    return reject(404);
  }
  if (request.method !== "GET") return reject(405);
  try {
    const { user, unauthorized } = await requireApiUser();
    if (unauthorized) {
      unauthorized.headers.set("Cache-Control", headers["Cache-Control"]);
      unauthorized.headers.set("Vary", headers.Vary);
      return unauthorized;
    }
    if (!user?.id) return reject(401);
    if (user.disabled) return reject(403);
    const params = new URL(request.url).searchParams;
    let slice: Slice | undefined;
    if (params.has("view")) {
      try {
        slice = selection(params);
      } catch (error) {
        if (error instanceof RangeError) return reject(400);
        throw error;
      }
    }
    const pool = getRuntimePostgresPool();
    if (!pool) return reject(503);
    const result = await memberBrief(pool, request.signal, slice);
    if (result === null) return reject(503);
    // The publication window can end during a shared read or while cached.
    // Recheck each delivery without modifying the shared projection.
    // Stamp the delivery after the shared read, including cache hits.
    // The device clock may differ from the clock that admitted a story.
    const now = Date.now();
    const deliveryHeaders = { ...headers, "X-Alpha-News-Time": String(now) };
    if (typeof result !== "string") {
      return NextResponse.json({ ...result, stories: result.stories.filter(item => isCurrentAlert(item, now)) }, { headers: deliveryHeaders });
    }
    return new NextResponse(result, { headers: { ...deliveryHeaders, "Content-Type": "application/json" } });
  } catch {
    return reject(503);
  }
}
