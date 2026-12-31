import { NextResponse } from "next/server";
import { FX_UNAVAILABLE_MESSAGE, isFxReferenceUsable } from "@/lib/fx-reference-policy";
import { getMarketSnapshot } from "@/lib/market-service";

const headers = { "Cache-Control": "no-store, max-age=0" };

export async function GET() {
  const snapshot = await getMarketSnapshot();
  if (!isFxReferenceUsable(snapshot)) {
    return NextResponse.json({
      rate: null, market: snapshot, code: "MARKET_REFERENCE_UNAVAILABLE", error: FX_UNAVAILABLE_MESSAGE,
    }, { status: 503, headers: { ...headers, "Retry-After": "5" } });
  }
  return NextResponse.json({ rate: snapshot.pairs.usdtIls.price, market: snapshot }, { headers });
}
