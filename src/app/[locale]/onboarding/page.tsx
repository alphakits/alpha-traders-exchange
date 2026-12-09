import { buyerListingId, buyerMarketPath, buyerSetupPath } from "@/lib/buyer-setup";
import { needsAdultConfirmation } from "@/lib/age-eligibility";
import { getSignedOutPageDestination } from "@/lib/protected-page";
import { redirect } from "next/navigation";
import { GuestOnboarding } from "@/components/auth/guest-onboarding";
import { getPhoneVerificationChannels } from "@/lib/phone-verification-delivery";
import { getCurrentSessionUser } from "@/lib/auth";
import { needsMarketplacePhoneVerification, hasMarketplaceWhatsAppProof, isMarketplacePhoneVerificationRequired, isMarketplaceWhatsAppVerificationRequired } from "@/lib/phone-verification";
import { buildPageMetadata } from "@/lib/seo";
import { getInterfaceAccess } from "@alpha-traders/contracts";
import { isOwnerApprovedSeller } from "@/lib/seller-approval";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  return buildPageMetadata({
    locale: locale as "ar" | "en",
    title: locale === "ar" ? "البدء في Alpha Traders" : "Get Started on Alpha Traders",
    description: locale === "ar" ? "اختر طريقة استخدام حسابك في Alpha Traders." : "Choose how you want to use your Alpha Traders account.",
    path: "/onboarding",
  });
}

export default async function OnboardingPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ mode?: string | string[]; listing?: string | string[] }>;
}) {
  const { locale } = await params;
  const { mode, listing } = await searchParams;
  const buyerSetup = mode === "buyer" ? { listingId: buyerListingId(listing) } : undefined;
  const setupPath = buyerSetup ? `/${locale}${buyerSetupPath(buyerSetup.listingId)}` : null;
  const manageMode = Array.isArray(mode) ? mode.includes("manage") : mode === "manage";
  const user = await getCurrentSessionUser();
  if (!user) {
    if (setupPath) redirect(getSignedOutPageDestination(setupPath));
    redirect(`/${locale}/login?redirectTo=/${locale}/onboarding`);
  }
  const hasSelectedRole = Boolean(user.onboardingSelection || user.onboardingCompletedAt);
  const access = getInterfaceAccess(user);
  const whatsappRequired = isMarketplaceWhatsAppVerificationRequired();
  const whatsappVerified = hasMarketplaceWhatsAppProof(user);
  if (buyerSetup && setupPath) {
    if (!user.emailVerified || needsAdultConfirmation(user) || needsMarketplacePhoneVerification(user)
      || (whatsappRequired && !whatsappVerified)) {
      redirect(`/${locale}/verify-account?redirectTo=${encodeURIComponent(setupPath)}`);
    }
    // A cached marketplace tab may still say "Set Up" after activation elsewhere.
    if (access.trading) redirect(`/${locale}${buyerMarketPath(buyerSetup.listingId)}`);
  }
  const existingBuyerNeedsVerification = access.buyer && whatsappRequired && !whatsappVerified;
  const shouldShowOnboarding = existingBuyerNeedsVerification || (!hasSelectedRole && !access.trading && !access.student);
  if (access.administration || (!shouldShowOnboarding && !manageMode && !buyerSetup)) {
    redirect(`/${locale}${access.dashboardHref}`);
  }

  const channels = getPhoneVerificationChannels();
  return (
    <GuestOnboarding
      locale={locale as "ar" | "en"}
      buyerSetup={buyerSetup}
      isBuyer={access.buyer}
      isStudent={access.student}
      sellerStatus={user.sellerStatus}
      sellerApprovalVerified={isOwnerApprovedSeller(user)}
      phoneVerificationEnabled={isMarketplacePhoneVerificationRequired() || whatsappRequired}
      whatsappVerificationRequired={whatsappRequired}
      initialWhatsAppVerified={whatsappVerified}
      phoneVerificationChannels={channels}
    />
  );
}
