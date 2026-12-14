/** Read an API body once: gateways can return HTML, plain text or an empty body. */
export async function readPurchaseResponse(response: Response): Promise<Record<string, unknown>> {
  const body = await response.text();
  try {
    const payload: unknown = JSON.parse(body);
    return payload !== null && typeof payload === "object" && !Array.isArray(payload)
      ? payload as Record<string, unknown>
      : {};
  } catch {
    return {};
  }
}

export const BUYER_TRADES_HREF = "/trades?side=buyer";
export type BuyerRequestBlock = { reason: "same_seller" | "limit"; href: string };

export function purchaseBlockDestination(code: string, details: Record<string, unknown>): string | null {
  // A full buyer queue does not belong to one room, even on a stale API response.
  if (code === "ACTIVE_TRADE_EXISTS") return BUYER_TRADES_HREF;
  const id = details.purchaseRequestId;
  if (typeof id !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,191}$/.test(id)) return null;
  if (code === "PENDING_BUYER_FEEDBACK") return `/trade-room/${id}?action=review-trade#status-banner`;
  if (["PURCHASE_REQUEST_ALREADY_SUBMITTED", "AWAITING_BUYER_CONFIRMATION"].includes(code)) {
    return `/trade-room/${id}`;
  }
  return null;
}

export function buyerRequestBlock(code: string, details: Record<string, unknown>): BuyerRequestBlock | null {
  if (code !== "ACTIVE_TRADE_EXISTS" && code !== "PURCHASE_REQUEST_ALREADY_SUBMITTED") return null;
  return {
    reason: code === "ACTIVE_TRADE_EXISTS" ? "limit" : "same_seller",
    href: purchaseBlockDestination(code, details) ?? BUYER_TRADES_HREF,
  };
}
