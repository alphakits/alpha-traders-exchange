import { NextResponse } from "next/server";
import { unstable_rethrow } from "next/navigation";
import { requireApiUser } from "@/lib/api-auth";
import { getAccountProfileData } from "@/lib/alpha-exchange-store";
import { accountRankAudience, accountRankFromStats, type AccountRankResponse } from "@/lib/account-rank";

const HEADERS = { "Cache-Control": "private, no-store, max-age=0", Vary: "Cookie" };

/** Current-account decoration only. No caller-selected user ID or private totals are accepted/returned. */
export async function GET() {
  const { user, unauthorized } = await requireApiUser();
  if (!user) return unauthorized;
  const audience = accountRankAudience(user);
  if (!audience) return NextResponse.json({ userId: user.id, rank: null } satisfies AccountRankResponse, { headers: HEADERS });
  try {
    const payload = await getAccountProfileData(user.id);
    if (payload.profile.id !== user.id) throw new Error("Rank identity mismatch");
    const rank = accountRankFromStats(audience, payload.stats);
    return NextResponse.json({ userId: user.id, rank } satisfies AccountRankResponse, { headers: HEADERS });
  } catch (error) {
    unstable_rethrow(error);
    return NextResponse.json({ error: "ACCOUNT_RANK_UNAVAILABLE" }, { status: 503, headers: HEADERS });
  }
}
