import "server-only";
import { requireMarketplaceVerificationForTrading } from "@/lib/api-auth";
import { canContinueFundedTrade } from "@/lib/funded-trade-access";
import { isMarketplaceWhatsAppVerificationRequired, needsMarketplacePhoneVerification } from "@/lib/phone-verification";

type TradeRoomUser = Parameters<typeof canContinueFundedTrade>[0] & Parameters<typeof requireMarketplaceVerificationForTrading>[0];

export async function requireTradeRoomVerification(user: TradeRoomUser, requestId: string) {
  if (isMarketplaceWhatsAppVerificationRequired() && needsMarketplacePhoneVerification(user) && await canContinueFundedTrade(user, requestId)) return null;
  return requireMarketplaceVerificationForTrading(user);
}
