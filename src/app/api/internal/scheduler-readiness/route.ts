import { createHmac, timingSafeEqual } from "node:crypto";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const privateHost = "web.railway.internal:8080";
const headers = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };

export function GET(request: Request): Response {
  if (request.headers.get("host") !== privateHost
      || process.env.RAILWAY_PROJECT_ID !== "c3c9e98d-d371-40f8-91f0-63c9e7d0a262"
      || process.env.RAILWAY_ENVIRONMENT_ID !== "c8e5aa0e-4dc1-4149-9926-770e502c4f98"
      || process.env.RAILWAY_SERVICE_ID !== "e995e76b-b2fe-48ff-a7c8-a96b49cc6709") {
    return new Response(null, { status: 404, headers });
  }
  const secret = process.env.CRON_SECRET ?? "";
  if (secret.length < 32 || secret.length > 512 || secret.trim() !== secret || /[\r\n]/.test(secret)) {
    return new Response(null, { status: 503, headers });
  }
  const expected = Buffer.from("Bearer " + secret);
  const presented = Buffer.from(request.headers.get("authorization") ?? "");
  if (expected.length !== presented.length || !timingSafeEqual(expected, presented)) {
    return new Response(null, { status: 401, headers });
  }
  const nonce = request.headers.get("x-alpha-scheduler-challenge") ?? "";
  if (!/^[a-f0-9]{64}$/.test(nonce)) return new Response(null, { status: 400, headers });
  const proof = createHmac("sha256", secret).update("alpha-private-scheduler-v1:" + nonce).digest("hex");
  return new Response(null, { status: 204, headers: { ...headers, "X-Alpha-Scheduler-Proof": proof } });
}
