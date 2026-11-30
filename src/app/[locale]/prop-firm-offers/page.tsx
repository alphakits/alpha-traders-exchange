import { OffersDirectory } from "@/components/prop-firms/offers-directory";
import { buildPageMetadata } from "@/lib/seo";
import type { DirectoryLanguage } from "@/lib/prop-firms/partners";

export const dynamic = "force-dynamic";
type Props = { params: Promise<{ locale: string }>; searchParams?: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata({ params }: Props) {
  const { locale: value } = await params;
  const locale = value === "ar" ? "ar" : "en";
  return buildPageMetadata({
    locale,
    path: "/prop-firm-offers",
    title: locale === "ar" ? "مقارنة الشركات المموّلة وعروض Alpha" : "Prop Firm Comparisons & Alpha Offers",
    description: locale === "ar" ? "قارن شركات العقود المستقبلية وCFD على منصة Alpha Traders. افهم المحاكاة وLive والتكاليف والشروط، وافحص المصادر الرسمية والعروض المعتمدة." : "Compare futures and CFD programmes on the Alpha Traders platform. Understand SIM versus live accounts, full costs, official rules and approved offers.",
  });
}

/** Public directory; the existing member guides retain their separate access rules. */
export default async function PropFirmOffersPage({ params, searchParams }: Props) {
  const [{ locale: value }, search] = await Promise.all([params, searchParams]);
  const locale = value === "ar" ? "ar" : "en";
  const requested = search?.lang;
  const initialLanguage: DirectoryLanguage = requested === "he" || requested === "ar" || requested === "en" ? requested : locale;
  return <OffersDirectory locale={locale} initialLanguage={initialLanguage} initialNow={Date.now()} />;
}
