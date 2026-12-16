import { hasRole } from "@/lib/roles";
import { isAlphaExchangeOwnerEmail } from "@/lib/alpha-exchange-identity";
import type { AlphaExchangeUser } from "@/types/alpha-exchange";

export function intelligenceOwner(user: Pick<AlphaExchangeUser, "role"|"roles"|"email"|"disabled"|"sellerStatus"|"emailVerified"|"id"> | null) {
  return process.env.ALPHA_INTELLIGENCE_ENABLED === "true" && !!user && !user.disabled &&
    !!user.id && user.emailVerified === true && hasRole(user, "owner") && isAlphaExchangeOwnerEmail(user.email);
}
