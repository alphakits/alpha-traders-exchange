import { NextResponse } from "next/server";
import { checkRuntimeDatabaseHealth } from "@/lib/database-health";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const startTime = Date.now();
let probe: ReturnType<typeof checkRuntimeDatabaseHealth> | undefined;

export async function GET() {
  const routeStartedAt = Date.now();
  // A wave of reconnecting browsers must not consume all available pool slots.
  // Share only work in progress, never a stale readiness decision.
  probe ??= checkRuntimeDatabaseHealth().finally(() => { probe = undefined; });
  const database = await probe;
  const uptimeSeconds = Math.floor((Date.now() - startTime) / 1000);
  const status = database.status === "ok" ? 200 : 503;
  const routeDurationMs = Date.now() - routeStartedAt;

  return NextResponse.json(
    {
      status: database.status === "ok" ? "ok" : "degraded",
      uptime: uptimeSeconds,
      checks: {
        database: database.status,
      },
      responseTimeMs: database.durationMs,
      timestamp: new Date().toISOString(),
    },
    {
      status,
      headers: {
        "Cache-Control": "no-store, max-age=0",
        ...(status === 503 ? { "Retry-After": "10" } : {}),
        "Server-Timing": `health;dur=${routeDurationMs}, db;dur=${database.durationMs}`,
        "X-Health-Route-Ms": String(routeDurationMs),
      },
    },
  );
}
