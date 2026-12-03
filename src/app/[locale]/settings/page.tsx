import { redirect } from "next/navigation";
import { getCurrentSessionUser } from "@/lib/auth";
import { isMarketplacePhoneVerificationRequired, isMarketplaceWhatsAppVerificationRequired } from "@/lib/phone-verification";
import { isTwilioSendEnabled } from "@/lib/notification-platform";
import { buildPageMetadata } from "@/lib/seo";
import { AccountSettingsPanel } from "@/components/settings/account-settings-panel";
import { hasSellerOperationalAccess } from "@/lib/seller-approval-verification";
import { getPhoneVerificationChannels } from "@/lib/phone-verification-delivery";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  return buildPageMetadata({
    locale: locale as "ar" | "en",
    title: locale === "ar" ? "الإعدادات" : "Settings",
    description:
      locale === "ar"
        ? "إعدادات الحساب في Alpha Traders."
        : "Account settings for Alpha Traders.",
    path: "/settings",
  });
}

export default async function SettingsPage({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ tab?: string }> }) {
  const { locale } = await params;
  const query = await searchParams;
  const user = await getCurrentSessionUser();
  if (!user) redirect(`/${locale}/login?redirectTo=/${locale}/settings`);
  const sellerBankAccess = hasSellerOperationalAccess(user);
  const channels = getPhoneVerificationChannels();
  return (
    <AccountSettingsPanel
      locale={locale === "ar" ? "ar" : "en"}
      phoneVerificationEnabled={isMarketplacePhoneVerificationRequired() || isMarketplaceWhatsAppVerificationRequired() || channels.whatsapp}
      phoneVerificationChannels={channels}
      smsDeliveryEnabled={isTwilioSendEnabled()}
      initialTab={query.tab === "security" ? "security" : query.tab === "profile"
        ? "profile"
        : query.tab === "account"
        || user.sellerStatus === "approved_seller"
        || user.role === "approved_seller"
        || user.role === "admin"
        || user.role === "owner"
          ? "account"
          : undefined}
      initialSellerBankAccess={sellerBankAccess}
    />
  );
}
