import { isCompactListingDevice } from "@/lib/compact-listing-device";
import { demandEnabled } from "@/lib/usdt-demand-policy";
import { buildPageMetadata } from "@/lib/seo";
import { UsdtExchangePage } from "@/components/sections/usdt-exchange/usdt-exchange-page";
import { toClientSessionUser } from "@/lib/client-session-user";
import { getCurrentSessionUser } from "@/lib/auth";
import { getSignedOutPageDestination } from "@/lib/protected-page";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const isAr = locale === "ar";
  return buildPageMetadata({
    locale: locale as "ar" | "en",
    title: isAr ? "Alpha Exchange" : "Alpha Exchange",
    description: isAr
      ? "سوق Alpha Exchange يربط بين البائعين والمشترين لتبادل USDT. رسوم الصفقات الجديدة 1% على المشتري و1% على البائع، بإجمالي 2%."
      : "Alpha Exchange connects USDT buyers and sellers. New trades carry a 1% buyer fee and a 1% seller fee, totaling 2%.",
    path: "/usdt-exchange",
  });
}

export default async function UsdtExchangeRoute({ params, searchParams }: {
  params: Promise<{ locale: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ locale }, user] = await Promise.all([
    params,
    getCurrentSessionUser(),
  ]);
  // Middleware only knows whether a cookie exists. Resolve it on the server
  // before rendering anything from the exchange, including on native resume.
  if (!user) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(await searchParams ?? {})) {
      for (const entry of Array.isArray(value) ? value : value === undefined ? [] : [value]) {
        query.append(key, entry);
      }
    }
    const search = query.toString();
    redirect(getSignedOutPageDestination(`/${locale}/usdt-exchange${search ? `?${search}` : ""}`));
  }
  return <UsdtExchangePage compactListingDevice={await isCompactListingDevice()} locale={locale as "ar" | "en"} usdtRequestsEnabled={demandEnabled()} initialSessionUser={toClientSessionUser(user)} />;
}
