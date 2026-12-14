import { NextResponse } from "next/server";
import { getCryptoMarketSnapshot } from "@/lib/crypto-market-snapshot";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const snapshot = await getCryptoMarketSnapshot();
    // Freshness is checked by the service on every read. Do not let a CDN
    // present an old successful response as a newly confirmed market price.
    return NextResponse.json(snapshot, {
      headers: { "Cache-Control": "no-store, max-age=0" },
    });
  } catch {
    return NextResponse.json({ error: "Market prices temporarily unavailable" }, {
      status: 503,
      headers: { "Cache-Control": "no-store, max-age=0", "Retry-After": "15" },
    });
  }
}
