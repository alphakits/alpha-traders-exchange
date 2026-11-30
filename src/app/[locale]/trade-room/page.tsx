import { redirect } from "next/navigation";
import { buildPageMetadata } from "@/lib/seo";
import { getCurrentSessionUser } from "@/lib/auth";
import { getFirstActiveTradeForUser, getFirstActionableTradeForUser, resolveTradeRoomRequestForNotification } from "@/lib/alpha-exchange-store";
import { hasRole } from "@/lib/roles";
import { buildTradeRoomDestination } from "@/lib/trade-room-destination";
import { isOwnerApprovedSeller } from "@/lib/seller-approval";
import { getInterfacePageDestination } from "@alpha-traders/contracts";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  return buildPageMetadata({
    locale: locale as "ar" | "en",
    title: locale === "ar" ? "غرفة التداول" : "Trade Room",
    description: locale === "ar" ? "متابعة صفقاتك النشطة في غرفة التداول." : "Access your active trade room.",
    path: "/trade-room",
  });
}

export default async function TradeRoomLandingPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ notificationId?: string | string[]; includePending?: string | string[] }>;
}) {
  const locale = (await params).locale === "ar" ? "ar" : "en";
  const { notificationId, includePending } = await searchParams;
  const user = await getCurrentSessionUser();
  if (!user) {
    redirect(`/${locale}/login?redirectTo=/${locale}/trade-room`);
  }
  const requestedNotificationId = typeof notificationId === "string" ? notificationId.trim() : "";
  const includePendingFallback = includePending === "1" || includePending === "true";
  if (requestedNotificationId) {
    const resolved = await resolveTradeRoomRequestForNotification({
      notificationId: requestedNotificationId,
      userId: user.id,
      role: user.role,
      includePendingFallback,
    });
    if (resolved.request) {
      redirect(`/${locale}${buildTradeRoomDestination(resolved.request, user.id)}`);
    }
  }


  if (includePendingFallback) {
    const actionableTrade = await getFirstActionableTradeForUser(user.id, user.role);
    if (actionableTrade) {
      redirect(`/${locale}${buildTradeRoomDestination(actionableTrade, user.id)}`);
    }
  } else {
    const activeTrade = await getFirstActiveTradeForUser(user.id, user.role);
    if (activeTrade) {
      redirect(`/${locale}/trade-room/${activeTrade.id}`);
    }
  }

  // Existing participant trades take precedence over profile-role navigation.
  // Guests without a matching trade retain the ordinary profile destination.
  const destination = getInterfacePageDestination(user, "/trade-room", locale);
  if (destination) redirect(destination);

  // Redirect directly to the final role destination when no active trade exists.
  // This avoids a visible route bounce (trade-room -> dashboard -> role page).
  if (hasRole(user, "owner") || hasRole(user, "admin")) {
    redirect(`/${locale}/admin/alpha-exchange?section=purchase-requests`);
  }
  if (user.sellerStatus === "approved_seller" && isOwnerApprovedSeller(user)) {
    redirect(`/${locale}/dashboard/seller`);
  }
  redirect(`/${locale}/usdt-exchange?section=trade-history#my-trade-requests-section`);
}
