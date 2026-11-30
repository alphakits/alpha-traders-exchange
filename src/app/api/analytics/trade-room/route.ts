import { NextRequest, NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-auth";
import { checkRateLimit } from "@/lib/rate-limit";
import { logEvent } from "@/lib/structured-logging";
import { tradeRoomUxSchema } from "@/lib/trade-room-analytics";
import { readLimitedRequestText, RequestBodyTooLargeError } from "@/lib/request-body";

const headers = { "Cache-Control": "private, no-store, max-age=0" };

export async function POST(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (request.headers.get("sec-fetch-site") === "cross-site" || (origin && origin !== request.nextUrl.origin)) {
    return NextResponse.json({ error: "Invalid origin." }, { status: 403, headers });
  }
  const { user, unauthorized } = await requireApiUser();
  if (!user) return unauthorized;
  if (Number(request.headers.get("content-length")) > 1024) {
    return NextResponse.json({ error: "Event too large." }, { status: 413, headers });
  }
  const limit = checkRateLimit({
    headers: request.headers, key: "trade-room-ux", identifier: user.id, maxRequests: 60, windowMs: 60_000,
  });
  if (!limit.allowed) return NextResponse.json({ error: "Too many events." }, {
    status: 429, headers: { ...headers, "Retry-After": String(limit.retryAfterSeconds) },
  });
  let body: unknown;
  try {
    body = JSON.parse(await readLimitedRequestText(request, 1024));
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) {
      return NextResponse.json({ error: "Event too large." }, { status: 413, headers });
    }
    return NextResponse.json({ error: "Invalid event." }, { status: 400, headers });
  }
  const parsed = tradeRoomUxSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Invalid event." }, { status: 400, headers });
  logEvent("info", { event: "trade_room_ux", outcome: "success", metadata: parsed.data });
  return NextResponse.json({ ok: true }, { headers });
}
