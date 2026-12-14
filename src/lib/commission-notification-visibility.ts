import type { AlphaExchangeNotification, CommissionRecord } from "@/types/alpha-exchange";
import { adminCommissionDestination } from "./action-destinations";
import { commissionIsResolved } from "./commission-owner-resolution";
import { COMMISSION_PAYMENT_DUE_NOTIFICATION_REASON, commissionPaymentDestination } from "./commission-payment-destination";

const overdueTitles = new Set(["Commission overdue", "Commission verification pending"]);
const reminderTitles = new Set([...overdueTitles, "Commission payment required", "Commission payment needs attention"]);
const completionTitles = new Set([
  "Trade completed", "Trade completed by admin", "Face-to-Face trade completed", "Cardless ATM trade completed",
]);

/** Project the current inbox without changing persisted history or redirecting a notice to another fee. */
export function commissionNoticeProjector(records: readonly CommissionRecord[], userId: string) {
  // Match only the exact destinations issued by the server, never a trade ID alone.
  // A corrected trade can have both a settled fee and another fee still due.
  const resolved = new Map<string, CommissionRecord>();
  for (const record of records) {
    if (!commissionIsResolved(record) || !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,191}$/.test(record.id)) continue;
    const href = record.sellerId === userId ? commissionPaymentDestination(record.id) : adminCommissionDestination(record.id);
    resolved.set(href, record);
  }

  return (notice: AlphaExchangeNotification): AlphaExchangeNotification | null => {
    if (notice.userId !== userId || notice.category !== "trade" || notice.state === "archived") return notice;
    const href = notice.actionHref ?? notice.relatedHref;
    if (!href || (notice.relatedHref !== undefined && notice.relatedHref !== href)) return notice;
    const record = resolved.get(href);
    if (!record || (notice.relatedRequestId && notice.relatedRequestId !== record.purchaseRequestId)
      || (notice.relatedTradeId && notice.relatedTradeId !== (record.tradeId ?? record.purchaseRequestId))) return notice;

    if (record.sellerId !== userId) {
      // Only the owner's exact overdue alerts, never the creation event or a receipt.
      return !notice.reason && overdueTitles.has(notice.title) && notice.actionLabel === "Review Commission"
        && notice.actionHref === notice.relatedHref ? null : notice;
    }
    if (notice.reason !== COMMISSION_PAYMENT_DUE_NOTIFICATION_REASON) return notice;
    // A verification receipt can carry the same reason when a different fee remains unpaid.
    if (reminderTitles.has(notice.title)) return null;
    if (!completionTitles.has(notice.title) || !record.purchaseRequestId) return notice;
    const tradeHref = `/trade-room/${encodeURIComponent(record.purchaseRequestId)}`;
    const message = "This trade was completed.";
    return {
      ...notice,
      message,
      messageEn: message,
      messageAr: "اكتملت هذه الصفقة.",
      reason: undefined,
      actionHref: tradeHref,
      relatedHref: tradeHref,
      actionLabel: "Open Trade Room",
    };
  };
}
