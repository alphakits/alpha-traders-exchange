import "server-only";
import { needsAdultConfirmation } from "@/lib/age-eligibility";
import { isMarketplaceWhatsAppVerificationRequired } from "@/lib/phone-verification";
import type { AlphaExchangeUser, PurchaseRequestStatus } from "@/types/alpha-exchange";

type TradeParticipant = Pick<AlphaExchangeUser, "id" | "role" | "emailVerified" | "disabled" | "ageEligibility">;
const fundedStages = new Set<PurchaseRequestStatus>(["payment_sent", "funds_received", "usdt_release_pending", "usdt_sent"]);

/** A participant can finish a funded trade while verifying a changed number. */
export async function getFundedTradeForParticipant(user: TradeParticipant, requestId: string) {
  if (!isMarketplaceWhatsAppVerificationRequired() || user.disabled || !user.emailVerified || needsAdultConfirmation(user)
    || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(requestId)) return null;
  try {
    const { getTradeRoomRequestForUserById } = await import("@/lib/alpha-exchange-store");
    const trade = await getTradeRoomRequestForUserById({ userId: user.id, role: user.role, requestId });
    return trade && trade.id === requestId && (trade.buyerId === user.id || trade.sellerId === user.id)
      && fundedStages.has(trade.status) && !trade.closedAt && !trade.timedOutAt && !trade.completedAt ? trade : null;
  } catch {
    return null;
  }
}

export async function canContinueFundedTrade(user: TradeParticipant, requestId: string): Promise<boolean> {
  return Boolean(await getFundedTradeForParticipant(user, requestId));
}
