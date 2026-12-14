import { redirect } from "next/navigation";
import { getCurrentSessionUser } from "@/lib/auth";
import { TradesWorkspace } from "@/components/sections/trades-workspace";
import { getInterfacePageDestination } from "@alpha-traders/contracts";

export const metadata = { title: "My trades | Alpha Traders", robots: { index: false, follow: false } };

export default async function TradesPage({ params, searchParams }: {
  params: Promise<{ locale: string }>;
  searchParams?: Promise<{ side?: string | string[] }>;
}) {
  const locale = (await params).locale === "ar" ? "ar" : "en";
  const buyerView = (await searchParams)?.side === "buyer";
  const user = await getCurrentSessionUser();
  if (!user) redirect(`/${locale}/login?redirectTo=/${locale}/trades${buyerView ? "%3Fside%3Dbuyer" : ""}`);
  const destination = getInterfacePageDestination(user, "/trades", locale);
  if (destination) redirect(destination);
  return <TradesWorkspace key={`${user.id}-${buyerView}`} initialBuyerView={buyerView} userId={user.id} sellerAccess={user.sellerStatus === "approved_seller" || user.sellerStatus === "suspended"} locale={locale} />;
}
