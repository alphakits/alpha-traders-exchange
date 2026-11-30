import Image from "next/image";
import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import type { AppLocale } from "@/i18n/routing";
import { Link } from "@/i18n/navigation";
import { getOwnerActiveTradeHeaderState, getSellerActiveTradeHeaderState, getTradeHeaderStateForUser } from "@/lib/alpha-exchange-store";
import { hasRole } from "@/lib/roles";
import { HeaderNav } from "@/components/layout/header-nav";
import { HeaderAuthArea } from "@/components/layout/header-auth-area";
import type { AlphaExchangeUser } from "@/types/alpha-exchange";
import { BRAND_DESCRIPTOR, BRAND_DESCRIPTOR_AR, BRAND_NAME, BRAND_PRIMARY_NAME } from "@/lib/brand";
import { toTradeHeaderActivity } from "@/lib/trade-header-activity";
import { TradeHeaderNotice } from "./trade-header-notice";
import { OwnerActiveTradeNotices } from "./owner-active-trade-notices";
import { SellerActiveTradeNotices } from "./seller-active-trade-notices";
import { usesSellerActiveTradeHeader } from "@/lib/seller-active-trades";
import { journalEnabled } from "@/lib/journal/feature";
import { demandEnabled } from "@/lib/usdt-demand-policy";
import { MentorshipAnnouncement } from "./mentorship-announcement";
import { mentorshipPhase } from "@/lib/ict-mentorship-offer";
import { SiteHeaderFrame } from "./site-header-frame";

async function getNonBlockingTradeHeaderState(sessionUser: AlphaExchangeUser | null) {
  if (!sessionUser) {
    return { activeTrade: null, tradeReminder: null };
  }

  try {
    return await getTradeHeaderStateForUser(sessionUser.id, sessionUser.role);
  } catch {
    // Trade reminders are helpful navigation hints, but a temporary database
    // read failure must never take every authenticated page offline.
    console.error("[site-header] Noncritical trade state could not be loaded.");
    return { activeTrade: null, tradeReminder: null };
  }
}

async function TradeHeaderStatus({
  locale,
  sessionUser,
}: {
  locale: AppLocale;
  sessionUser: AlphaExchangeUser | null;
}) {
  if (!sessionUser) return null;
  if (hasRole(sessionUser, "owner")) {
    const trades = await getOwnerActiveTradeHeaderState(sessionUser.id, "owner").catch(() => []);
    return <OwnerActiveTradeNotices key={sessionUser.id} locale={locale} actorId={sessionUser.id} initialTrades={trades} />;
  }
  if (usesSellerActiveTradeHeader(sessionUser)) {
    const trades = await getSellerActiveTradeHeaderState(sessionUser.id).catch(() => []);
    return <SellerActiveTradeNotices key={sessionUser.id} locale={locale} actorId={sessionUser.id} initialTrades={trades} />;
  }
  const { activeTrade } = await getNonBlockingTradeHeaderState(sessionUser);
  const activeTradeCounterparty = activeTrade
    ? (activeTrade.sellerId === sessionUser.id ? activeTrade.buyerName : (locale === "ar" ? "البائع" : "seller"))
    : null;
  return <TradeHeaderNotice locale={locale} actorId={sessionUser.id}
    initialTrade={activeTrade ? toTradeHeaderActivity(activeTrade) : null}
    counterpartyName={activeTradeCounterparty} />;
}

export async function SiteHeader({
  locale,
  sessionUser,
}: {
  locale: AppLocale;
  /**
   * The locale layout already resolved the authoritative server session for
   * this render. Reusing that snapshot avoids two independent auth reads
   * producing a header/UI mismatch during navigation or session expiry.
   */
  sessionUser: AlphaExchangeUser | null;
}) {
  const [t, rootTranslations] = await Promise.all([
    getTranslations({ locale, namespace: "nav" }),
    getTranslations({ locale }),
  ]);
  const brand = rootTranslations("brand");

  const nav = [
    { href: "/", label: t("home") },
    { href: "/academy", label: t("academy") },
    ...(sessionUser && journalEnabled() ? [{ href: "/journal", label: locale === "ar" ? "سجل التداول" : "Trading Journal" }] : []),
    { href: "/prop-firm-offers", label: locale === "ar" ? "الشركات المموّلة" : "Prop Firms" },
    { href: "/community", label: t("community") },
    { href: "/news", label: locale === "ar" ? "الأخبار" : "News" },
    { href: "/contact", label: t("contact") },
    { href: "/usdt-exchange", label: t("alphaExchange"), cta: true },
    ...(sessionUser && hasRole(sessionUser, "admin")
      ? [{ href: "/admin/discord", label: locale === "ar" ? "إدارة ديسكورد" : "Discord Management" }]
      : []),
  ];

  return (
    <SiteHeaderFrame locale={locale}
      brand={
        <Link href="/" locale={locale} className="alpha-brand-link inline-flex shrink-0 items-center gap-1.5 text-lg font-semibold tracking-wide text-white min-[390px]:gap-2 sm:gap-3">
          <Image
            src="/images/brand/alpha-traders-logo.webp"
            alt={locale === "ar" ? `شعار ${BRAND_PRIMARY_NAME}` : `${BRAND_NAME} logo`}
            width={48}
            height={48}
            priority
            className="h-10 w-10 rounded-xl border border-[#C9A227]/45 bg-black/35 object-cover shadow-[0_4px_16px_rgba(0,0,0,0.45)] min-[390px]:h-11 min-[390px]:w-11 sm:h-12 sm:w-12"
          />
          <span className="flex shrink-0 flex-col" aria-label={brand}>
            <span className="brand-alpha-traders gold-gradient whitespace-nowrap bg-clip-text pb-px text-[0.78rem] leading-[1.15] text-transparent min-[390px]:text-[0.86rem] sm:text-[1.02rem]">{BRAND_PRIMARY_NAME}</span>
            <span className="whitespace-nowrap text-[0.42rem] font-semibold uppercase leading-tight tracking-[0.09em] text-[#D4AF37] min-[390px]:text-[0.48rem] sm:text-[0.55rem] sm:tracking-[0.16em]">{locale === "ar" ? BRAND_DESCRIPTOR_AR : BRAND_DESCRIPTOR}</span>
          </span>
        </Link>
      }
      accountControls={
        <HeaderAuthArea
          locale={locale}
          navItems={nav}
          buyRequestsEnabled={demandEnabled()}
          initialSessionUser={sessionUser ? { id: sessionUser.id, fullName: sessionUser.fullName, role: sessionUser.role, roles: sessionUser.roles ?? [sessionUser.role], sellerStatus: sessionUser.sellerStatus } : null}
          labels={{
            signIn: t("signIn"),
            profile: t("profile"),
            signOut: t("signOut"),
            notifications: t("notifications"),
            createListing: locale === "ar" ? "إنشاء عرض" : "Create Listing",
            adminDashboard: locale === "ar" ? "لوحة الإدارة" : "Admin Dashboard",
            openMenu: locale === "ar" ? "فتح القائمة" : "Open menu",
          }}
        />
      }
      navigation={<HeaderNav items={nav} locale={locale} />}
      tradeStatus={<Suspense fallback={null}>
        <TradeHeaderStatus locale={locale} sessionUser={sessionUser} />
      </Suspense>}
      announcement={<MentorshipAnnouncement locale={locale} initialPhase={mentorshipPhase()} />}
    />
  );
}
