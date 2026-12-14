import { TradingJournalGuide, journalMeta } from "@/components/trading-journal-guide";
import { buildPageMetadata } from "@/lib/seo";

// Read journal availability at request time, including on an image built without runtime flags.
export const dynamic = "force-dynamic";

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props) {
  const locale = (await params).locale === "ar" ? "ar" : "en";
  return buildPageMetadata({ locale, path: "/trading-journal", ...journalMeta[locale] });
}

export default async function TradingJournalPage({ params }: Props) {
  const { locale } = await params;
  return <TradingJournalGuide locale={locale === "ar" ? "ar" : "en"} />;
}
