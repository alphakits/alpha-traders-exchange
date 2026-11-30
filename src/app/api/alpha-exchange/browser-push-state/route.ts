import { NextRequest, NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-auth";
import { getCurrentSessionToken } from "@/lib/auth";
import { getBrowserPushNotificationStates } from "@/lib/browser-push-state";
import { checkSharedRateLimit, createRateLimitResponse } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store", Vary: "Cookie" };

/** POST carries a bounded ID list; this endpoint only reads committed state. */
export async function POST(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (request.headers.get("sec-fetch-site") === "cross-site" || (origin && origin !== request.nextUrl.origin)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403, headers });
  }
  const { user, unauthorized } = await requireApiUser();
  if (!user) return unauthorized;
  const body = await request.json().catch(() => null);
  if (body?.expectedUserId !== undefined && body.expectedUserId !== user.id) {
    return NextResponse.json({ error: "Account changed." }, { status: 409, headers });
  }
  if (!Array.isArray(body?.notificationIds) || body.notificationIds.length < 1 || body.notificationIds.length > 200
    || body.notificationIds.some((id: unknown) => typeof id !== "string" || !id || id.length > 512)) {
    return NextResponse.json({ error: "Invalid notification IDs." }, { status: 400, headers });
  }
  const rate = await checkSharedRateLimit({ headers: request.headers, key: "browser-push-state", identifier: user.id, maxRequests: 120, windowMs: 60_000 });
  if (!rate.allowed) return createRateLimitResponse(rate.retryAfterSeconds);
  const sessionToken = await getCurrentSessionToken();
  if (!sessionToken) return NextResponse.json({ error: "Unauthorized." }, { status: 401, headers });
  try {
    const result = await getBrowserPushNotificationStates({ userId: user.id, sessionToken,
      notificationIds: [...new Set<string>(body.notificationIds)] });
    return result ? NextResponse.json(result, { headers })
      : NextResponse.json({ error: "Session ended." }, { status: 401, headers });
  } catch {
    return NextResponse.json({ error: "Notification state unavailable." }, { status: 503, headers });
  }
}
