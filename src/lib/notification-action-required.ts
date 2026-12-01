import type { AlphaExchangeNotification } from "@/types/alpha-exchange";
import { getTradeRoomSnapshotAction } from "@/lib/trade-room-destination";
import { isTradeRoomConversationNotification } from "@/lib/trade-room-notification-destination";

const OWNER_ACTION_CATEGORIES = new Set<AlphaExchangeNotification["category"]>([
  "application",
  "listing",
  "dispute",
  "report",
  "system",
]);

/**
 * Keeps mobile notification surfaces consistent about what still needs a tap.
 * Priority alone is not enough because ordinary trade updates are intentionally
 * high priority; owner review categories must also carry an explicit action.
 */
export function isNotificationActionRequired(notification: AlphaExchangeNotification) {
  if (notification.state === "archived") return false;
  // Conversation copy can contain words such as "action required". A chat
  // message is still separate from the trade's current lifecycle action.
  if (isTradeRoomConversationNotification(notification)) return false;
  // A read follow-up is acknowledged. The underlying record stays actionable
  // in the owner's dashboard without nagging again in notification queues.
  if (notification.reason?.startsWith("owner_follow_up_v1:")
    && (notification.isRead || notification.state === "read")) return false;

  const snapshot = notification.tradeSnapshot;
  if (notification.category === "trade" && snapshot
    && (notification.userId === snapshot.buyerId || notification.userId === snapshot.sellerId)) {
    // A counteroffer/amount correction leaves the trade in pending/accepted,
    // but hands the next action to the buyer until the proposal is resolved.
    // Use canonical proposal state rather than trying to infer it from copy.
    if (snapshot.termsProposalPending === true
      && (snapshot.currentStage === "pending" || snapshot.currentStage === "accepted")) {
      return notification.userId === snapshot.buyerId;
    }
    const action = getTradeRoomSnapshotAction(snapshot, notification.userId);
    if (action) return action !== "open-trade";
  }

  const text = `${notification.title} ${notification.message} ${notification.actionLabel ?? ""}`.toLowerCase();
  if (
    text.includes("action required")
    || text.includes("feedback required")
    || text.includes("confirm usdt receipt")
  ) {
    return true;
  }

  const urgent = notification.priority === "critical" || notification.priority === "high";
  const actionable = Boolean(notification.actionHref || notification.relatedHref);
  return urgent && actionable && OWNER_ACTION_CATEGORIES.has(notification.category);
}
