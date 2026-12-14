import { getLocale } from "next-intl/server";
import { HomePage } from "@/components/sections/home/home-page";
import { buildPageMetadata } from "@/lib/seo";
import { getCurrentSessionUser } from "@/lib/auth";
import { BRAND_PRIMARY_NAME } from "@/lib/brand";

export async function generateMetadata() {
  const locale = await getLocale();
  const title = locale === "ar"
    ? `${BRAND_PRIMARY_NAME} | تعليم التداول وسوق USDT في إسرائيل`
    : `${BRAND_PRIMARY_NAME} | Trading Lessons & USDT in Israel`;
  const base = buildPageMetadata({
    locale: locale as "ar" | "en",
    title,
    description: locale === "ar"
      ? "جرّب درس تداول مجانيًا، وحمّل نموذج سجل التداول، وقارن أمثلة لأسعار شراء وبيع USDT بالشيكل في إسرائيل. الأدلة متاحة بالعربية والعبرية والإنجليزية."
      : "Try a free trading lesson, download a trading journal template and compare sample USDT prices in shekels. Guides in English, Hebrew and Arabic.",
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
