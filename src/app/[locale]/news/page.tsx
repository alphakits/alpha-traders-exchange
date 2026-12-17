import { NewsPage } from "@/components/news/news-page";
import { NewsHub } from "@/components/news/market-news";
import { intelligenceOwner } from "@/lib/intelligence/access";
import { readNewsFeed } from "@/lib/economic-news/repository";
import { buildPageMetadata } from "@/lib/seo";
import { getCurrentSessionUser } from "@/lib/auth";
import { getSignedOutPageDestination } from "@/lib/protected-page";
import { redirect } from "next/navigation";
import { newsEventId } from "@/lib/economic-news/model";

export const dynamic = "force-dynamic";

function memberNewsEnabled() {
  return process.env.ALPHA_INTELLIGENCE_ENABLED === "true" && process.env.ALPHA_INTELLIGENCE_MEMBER_NEWS === "true";
}

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const enabled = memberNewsEnabled();
  return buildPageMetadata({ locale: locale === "ar" ? "ar" : "en", path: "/news",
    title: enabled ? (locale === "ar" ? "أخبار الأسواق" : "Market news") : (locale === "ar" ? "أخبار الدولار" : "USD News"),
    description: enabled ? (locale === "ar" ? "أخبار الأسبوع والأسواق والتقويم الاقتصادي العالمي." : "Weekly market news, prices and the global economic calendar.") : locale === "ar" ? "الأحداث الاقتصادية ذات التأثير المرتفع للدولار الأمريكي ونتائجها." : "High-impact USD economic events and released results.",
  });
}

export default async function NewsRoute({ params, searchParams }: {
  params: Promise<{ locale: string }>; searchParams: Promise<{ event?: string }>;
}) {
  const [{ locale }, search] = await Promise.all([params, searchParams]);
  const now = Date.now();
  const eventId = newsEventId(search.event);
  const language = locale === "ar" ? "ar" : "en";
  // Resolve the actual session before reading or serializing any feed data.
  // A fabricated/expired cookie must not bypass the middleware guest check.
  const user = await getCurrentSessionUser();
  if (!user || user.disabled) {
    const destination = `/${language}/news${eventId ? `?event=${encodeURIComponent(eventId)}` : ""}`;
    redirect(getSignedOutPageDestination(destination));
  }
  // The default Today tab does not need the independent USD calendar.
  // Linked events and the standalone calendar still render on the server.
  const enabled = memberNewsEnabled();
  const loadOnMount = enabled && !eventId;
  const feed = loadOnMount
    ? { status: "unavailable" as const, updatedAt: null, provider: null, events: [] }
    : await readNewsFeed(now, eventId);
  if (enabled) {
    return <NewsHub showTicker staging={process.env.ALPHA_INTELLIGENCE_STAGING === "true"} key={eventId ?? "news"} locale={language} calendarFirst={!!eventId}
      ownerHref={intelligenceOwner(user) ? `/${language}/admin/intelligence` : undefined}>
      <NewsPage embedded loadOnMount={loadOnMount} locale={language} initialFeed={feed} initialNow={now} eventId={eventId} />
    </NewsHub>;
  }
  return <NewsPage key={eventId ?? "news"} locale={language} initialFeed={feed} initialNow={now} eventId={eventId} />;
}
