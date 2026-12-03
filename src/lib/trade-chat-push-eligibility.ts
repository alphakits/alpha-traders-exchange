/** Legacy notices without a message identity keep their normal inbox rules.
 * Current chat pushes must still refer to an unread message for this participant. */
export function unreadTradeChatPushSql(notice: "n" | "notification") {
  return `(
    ${notice}.payload->>'reason' is distinct from 'trade_room_message'
    or coalesce(${notice}.payload->>'eventKey', '') not like 'trade-message:%'
    or exists (
      select 1 from alpha_exchange.purchase_requests trade
      cross join lateral jsonb_array_elements(
        case when jsonb_typeof(trade.payload->'messages') = 'array'
             then trade.payload->'messages' else '[]'::jsonb end) as msg
      where trade.id = ${notice}.payload->>'relatedRequestId'
        and ${notice}.user_id in (trade.buyer_id, trade.seller_id)
        and msg->>'senderUserId' <> ${notice}.user_id
        and ${notice}.payload->>'eventKey' in ('trade-message:' || (msg->>'id'), 'trade-message:' || (msg->>'id') || ':owner')
        and not (coalesce(msg->'readByUserIds', '[]'::jsonb) ? ${notice}.user_id)
    )
  )`;
}
