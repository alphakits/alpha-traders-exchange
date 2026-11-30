import { isCompactListingDevice } from "@/lib/compact-listing-device";
import { buildPageMetadata } from "@/lib/seo";
import { redirect } from "next/navigation";
import { getCurrentSessionUser } from "@/lib/auth";
import { hasRole } from "@/lib/roles";
import { UsdtExchangePage } from "@/components/sections/usdt-exchange/usdt-exchange-page";
import { toClientSessionUser } from "@/lib/client-session-user";
import { isOwnerApprovedSeller } from "@/lib/seller-approval";
import { demandEnabled } from "@/lib/usdt-demand-policy";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  return buildPageMetadata({
    locale: locale as "ar" | "en",
    title: locale === "ar" ? "لوحة الحساب" : "Account Dashboard",
    description: locale === "ar" ? "لوحة الحساب الرئيسية لـ Alpha Traders." : "Main Alpha Traders account dashboard.",
    path: "/dashboard",
  });
}

export default async function DashboardPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const user = await getCurrentSessionUser();

  if (!user) {
    redirect(`/${locale}/login?redirectTo=/${locale}/dashboard`);
  }

  if (hasRole(user, "owner") || hasRole(user, "admin")) {
    redirect(`/${locale}/admin/alpha-exchange`);
  }

  if ((user.sellerStatus === "approved_seller" && isOwnerApprovedSeller(user)) || user.sellerStatus === "suspended") {
    redirect(`/${locale}/dashboard/seller`);
  }

  return <UsdtExchangePage compactListingDevice={await isCompactListingDevice()} locale={locale as "ar" | "en"} initialSessionUser={toClientSessionUser(user)} workspaceMode="buyer" usdtRequestsEnabled={demandEnabled()} />;
}
