import type { AlphaExchangeDb } from "@/types/alpha-exchange";

export const TRADE_CORRECTION_CREDIT = "trade_correction_credit_v1";

/** The credit is denominated in USDT and belongs to the seller who remitted both fees. */
export function tradeCorrectionCreditMicros(db: Pick<AlphaExchangeDb, "auditLogs">, sellerId: string, requestId?: string) {
  let total = 0;
  const seen = new Set<string>();
  for (const entry of db.auditLogs) {
    if (entry.targetUserId !== sellerId || (requestId && entry.purchaseRequestId !== requestId)) continue;
    const value = entry.newValue as { kind?: string; deltaMicros?: number } | undefined;
    if (value?.kind !== TRADE_CORRECTION_CREDIT) continue;
    if (seen.has(entry.id) || !entry.purchaseRequestId || !Number.isSafeInteger(value.deltaMicros)) throw new Error("Invalid trade correction credit ledger.");
    seen.add(entry.id);
    total += value.deltaMicros!;
    if (!Number.isSafeInteger(total)) throw new Error("Trade correction credit exceeds supported precision.");
  }
  if (total < 0) throw new Error("Trade correction credit could not be reconciled.");
  return total;
}
