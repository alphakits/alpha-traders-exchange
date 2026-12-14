import "server-only";
import { getRuntimePostgresPool } from "./postgres-runtime";
import { pushHash } from "./browser-push";
import type { AlphaExchangeNotification } from "@/types/alpha-exchange";

/** Read the committed row directly: a cached inbox is not a push acknowledgement. */
export async function getBrowserPushNotificationStates(input: { userId: string; sessionToken: string; notificationIds: string[] }) {
  const pool = getRuntimePostgresPool();
  if (!pool) throw new Error("Push state unavailable");
  const result = await pool.query<{
    session_started_at: Date | string;
    id: string | null;
    user_id: string | null;
    is_read: boolean | null;
    payload: AlphaExchangeNotification | null;
  }>(`select s.created_at as session_started_at, n.id, n.user_id, n.is_read, n.payload
    from alpha_exchange.sessions s
    left join alpha_exchange.notifications n on n.user_id=s.user_id and n.id=any($3::text[])
    where s.token_hash=$1 and s.user_id=$2 and s.expires_at>now()`,
  [pushHash(input.sessionToken), input.userId, input.notificationIds]);
  if (!result.rows.length) return null;
  const sessionStartedAt = new Date(result.rows[0].session_started_at).toISOString();
  const notifications = result.rows.flatMap(row => {
    if (!row.id || row.user_id !== input.userId || !row.payload || row.payload.deletedAt) return [];
    const revision = row.payload.updatedAt?.trim() || row.payload.createdAt;
    if (!revision || !Number.isFinite(Date.parse(revision))) return [];
    return [{ id: row.id, userId: input.userId, revision,
      isRead: row.is_read === true || row.payload.isRead === true || row.payload.state === "read" || row.payload.state === "archived" }];
  });
  return { userId: input.userId, sessionStartedAt, notifications };
}
