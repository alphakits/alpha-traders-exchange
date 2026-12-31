import { weeklyCalendarSchema } from "@/lib/economic-news/weekly-schema";
import snapshot from "./fixtures/official-news-calendar.json";

const claims = (date: string) => snapshot.events.find(event => event.id === `official-dol-initial-claims-${date}`)!;

// Replay the Oct 22 figures with publication held until the recorded verification
// in 9a3cd1998d7. This tests a delay, not a claim that the agency published late.
const publishedAt = "2026-10-22T13:00:03Z";
export const claimsPublication = Date.parse(publishedAt);
export const delayedClaims = weeklyCalendarSchema.parse({
  version: 1,
  verifiedAt: "2026-10-18T16:24:38Z",
  resultsVerifiedAt: publishedAt,
  coverageStart: "2026-10-04T21:00:00Z",
  coverageEnd: "2026-11-15T22:00:00Z",
  weekStart: "2026-10-19",
  weekEnd: "2026-10-26",
  events: [
    claims("20261015"),
    { ...claims("20261022"), publishedAt },
    { ...claims("20261029"), previous: null }, // Pre-release schedule in f5e43eb8257.
  ],
});
