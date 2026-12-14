import { getLocale } from "next-intl/server";
import { HomePage } from "@/components/sections/home/home-page";
import { buildPageMetadata } from "@/lib/seo";
import { getCurrentSessionUser } from "@/lib/auth";
import { BRAND_PRIMARY_NAME } from "@/lib/brand";

export async function generateMetadata() {
  const locale = await getLocale();
  const title = locale === "ar"
    ? `${BRAND_PRIMARY_NAME} | دورة تداول مجانية وسوق USDT في إسرائيل`
    : `${BRAND_PRIMARY_NAME} | Free Trading Course & USDT in Israel`;
  const base = buildPageMetadata({
    locale: locale as "ar" | "en",
    title,
    description: locale === "ar"
      ? "استكشف دورة أكاديمية Alpha Traders المجانية، وجرّب قراءة الشموع، وحمّل نموذج سجل التداول وقارن أمثلة لأسعار شراء وبيع USDT بالشيكل في إسرائيل."
      : "Explore the free Alpha Traders Academy course, read a candlestick, download a trading journal and compare sample prices for buying and selling USDT in shekels.",
    path: "",
  });
  // Use absolute title so it doesn't get the root layout template applied twice
  return { ...base, title: { absolute: title } };
}

export default async function LocalizedHomePage() {
  const [user, locale] = await Promise.all([
    getCurrentSessionUser(),
    getLocale(),
  ]);

  return <HomePage isAuthenticated={Boolean(user)} locale={locale as "ar" | "en"} />;
}
