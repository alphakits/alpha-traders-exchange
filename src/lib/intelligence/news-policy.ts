import type { BriefItem } from "./brief";
import type { Quote } from "./types";

// Match the worker's alert horizon and fail closed on missing source time.
export const BREAKING_WINDOW = 15 * 60_000;
// The UN feed used a fixed noon placeholder for stories throughout the day.
// Keep the original day, but never represent that clock as a known release time.
export function hasPlaceholderTime(source:string,published:string|null) {
  return source==="UN peace and security" && !!published?.endsWith("T12:00:00.000Z");
}
export function isCurrentAlert(item: BriefItem, now: number) {
  const age = now - Date.parse(item.publishedAt);
  return !hasPlaceholderTime(item.source,item.publishedAt) && age >= 0 && age < BREAKING_WINDOW && item.status === "confirmed" &&
    item.confidence === "high" && (item.score ?? 0) >= 70 &&
    (item.severity === "high" || item.severity === "critical") &&
    item.topic !== "social" && item.topic !== "flows" &&
    !/\b(?:rumou?rs?|unverified|unconfirmed|reportedly|allegedly|scheduled|calendar|invites?|seeks? comment|public meeting|agenda|proposed|preview)\b|\?/i.test(item.title);
}

// Daily observations have a date, not an intraday timestamp. Allow weekends.
export function staleQuote(q: Quote, now: number) {
  if (q.sourceDelayed) return true;
  const age = now - Date.parse(q.at);
  if (!Number.isFinite(age) || age < -10_000) return true;
  if (/^\d{4}-\d{2}-\d{2}$/.test(q.at)) return age >= 4 * 86_400_000;
  const minutes = q.symbol === "Fear & Greed" ? 36 * 60 : q.symbol === "XAU" ? 5 : q.source === "Kraken" ? 10 : 2;
  return age > minutes * 60_000;
}

export function localDay(now: number) {
  const d = new Date(now);
  const midnight = (offset: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + offset).getTime();
  return [midnight(0), midnight(1)] as const;
}
