"use client";

import { canShowInterfaceLink, getInterfaceAccess } from "@alpha-traders/contracts";
import { Bell, BookOpen, Building2, ChartNoAxesCombined, ChevronRight, ClipboardList, GraduationCap, Handshake, House, Mail, Newspaper, ShieldCheck, Store, Users, type LucideIcon } from "lucide-react";
import type { CSSProperties } from "react";
import type { AppLocale } from "@/i18n/routing";
import type { HeaderNavItem } from "@/components/layout/header-nav";
import { Link, usePathname } from "@/i18n/navigation";
import type { ClientSessionUser } from "@/lib/client-session-user";
import { cn } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { AccountRankCard } from "@/components/ui/account-rank-card";
import { NotificationBell } from "@/components/notifications/notification-bell";
import { LogoutButton } from "@/components/auth/logout-button";
import { CreateListingQuickLink } from "@/components/layout/create-listing-quick-link";
import { MobileNavigationMenu } from "@/components/layout/mobile-navigation-menu";
import { LocaleSwitcher } from "@/components/layout/locale-switcher";
import { useCanonicalSession } from "@/components/auth/canonical-session-provider";
import { buyRequestsDestination } from "@/lib/usdt-demand-navigation";
import { isFocusedTradeRoomPath } from "@/lib/focused-trade-room-path";

type SessionUserSummary = Pick<ClientSessionUser, "id" | "fullName" | "role" | "roles" | "sellerStatus" | "sellerApprovalVerified">;
type HeaderAuthLabels = {
  signIn: string; profile: string; signOut: string; notifications: string;
  createListing: string; adminDashboard: string; openMenu: string;
};
const destinations: Record<string, { icon: LucideIcon; color: string }> = {
  "/": { icon: House, color: "#a8b8d9" },
  "/academy": { icon: GraduationCap, color: "#c1a2f0" },
  "/learn-trading-free": { icon: GraduationCap, color: "#c1a2f0" },
  "/journal": { icon: BookOpen, color: "#87cbd3" },
  "/prop-firms": { icon: Building2, color: "#e8c17e" },
  "/prop-firm-offers": { icon: Building2, color: "#e8c17e" },
  "/community": { icon: Users, color: "#e7a4bd" },
  "/news": { icon: Newspaper, color: "#92bdec" },
  "/contact": { icon: Mail, color: "#9cd0b8" },
  "/usdt-exchange": { icon: Store, color: "#9ccdf0" },
};

export function HeaderAuthArea({ locale, navItems, labels, buyRequestsEnabled = false }: {
  locale: AppLocale; navItems: HeaderNavItem[]; labels: HeaderAuthLabels;
  buyRequestsEnabled?: boolean; initialSessionUser: SessionUserSummary | null;
}) {
  const { user: sessionUser } = useCanonicalSession();
  const rawPathname = usePathname();
  const pathname = rawPathname.replace(/^\/(?:en|ar)(?=\/|$)/, "") || "/";
  const isAr = locale === "ar";
  const focusedRoom = isFocusedTradeRoomPath(pathname);
  const exchangeSurface = focusedRoom || ["/usdt-exchange", "/trades", "/seller", "/dashboard/seller"].some((route) => pathname === route || pathname.startsWith(`${route}/`));
  const dashboardHref = sessionUser ? "/profile" : "/login";
  const dashboardLabel = sessionUser ? labels.profile : labels.signIn;
  const access = getInterfaceAccess(sessionUser);
  const buyRequestsHref = buyRequestsDestination(sessionUser, buyRequestsEnabled);
  const visibleNavItems = navItems
    .map((item) => !sessionUser && item.href === "/academy" ? { ...item, href: "/learn-trading-free" } : item)
    .filter((item) => canShowInterfaceLink(item.href, sessionUser));
  const learningPaths = ["/academy", "/learn-trading-free", "/journal", "/prop-firms", "/prop-firm-offers"];
  const exchangeItem = visibleNavItems.find(item => item.href === "/usdt-exchange");
  const learningItems = visibleNavItems.filter(item => learningPaths.includes(item.href));
  const exploreItems = visibleNavItems.filter(item => !learningPaths.includes(item.href) && item.href !== "/usdt-exchange" && !item.href.startsWith("/admin"));
  const adminItems = visibleNavItems.filter(item => item.href.startsWith("/admin") && item.href !== "/admin/alpha-exchange");
  const tradesHref = access.administration ? "/admin/alpha-exchange?section=purchase-requests" : "/trades";
  const isCurrent = (href: string) => href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);

  const menuLink = (item: HeaderNavItem) => {
    const presentation = destinations[item.href] ?? { icon: ChartNoAxesCombined, color: "#a9bbd8" };
    const Icon = presentation.icon;
    return <Link key={item.href} href={item.href} locale={locale} aria-current={isCurrent(item.href) ? "page" : undefined}
      className={cn("alpha-menu-row", item.href === "/usdt-exchange" && "alpha-menu-exchange", item.href === "/usdt-exchange" && (isCurrent(item.href) ? "exchange-action-primary" : "exchange-action-secondary"))}
      style={{ "--menu-icon-color": presentation.color } as CSSProperties}>
      <span className="alpha-menu-row-icon"><Icon aria-hidden="true" /></span>
      <span className="alpha-menu-label">{item.label}</span>
      <ChevronRight className="alpha-menu-chevron" aria-hidden="true" />
    </Link>;
  };

  return (
    <div data-header-account-controls className="ms-auto flex shrink-0 items-center gap-1 whitespace-nowrap sm:gap-2">
      {!focusedRoom ? <div className="shrink-0 [&>button]:h-11"><LocaleSwitcher /></div> : null}
      {sessionUser ? <div className="hidden lg:block"><AccountRankCard user={sessionUser} locale={locale} compact /></div> : null}
      {!sessionUser ? <Link href={dashboardHref} locale={locale} className={cn(buttonVariants({ size: "sm", variant: exchangeSurface ? "exchange-secondary" : "default" }), "hidden min-[430px]:inline-flex sm:hidden")}>{dashboardLabel}</Link> : null}
      {access.canSell && !focusedRoom ? <CreateListingQuickLink
        className="hidden shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold lg:inline-flex"
        label={labels.createListing} /> : null}
      {sessionUser ? <NotificationBell locale={locale} /> : null}
      {sessionUser ? <LogoutButton key={sessionUser.id} locale={locale} size="sm"
        variant={exchangeSurface ? "exchange-secondary" : "secondary"}
        className="hidden text-[#D1D5DB] hover:bg-white/10 hover:text-white sm:inline-flex" idleLabel={labels.signOut} /> : null}
      <MobileNavigationMenu label={labels.openMenu} title={isAr ? "القائمة" : "Menu"} closeLabel={isAr ? "إغلاق القائمة" : "Close menu"}
        desktopVisible={focusedRoom} navigationKey={`${locale}:${pathname}:${sessionUser?.id ?? "guest"}`}
        headerActions={sessionUser ? <Link href="/notifications" locale={locale} className="alpha-menu-icon-button" aria-label={labels.notifications}>
          <Bell aria-hidden="true" className="h-[18px] w-[18px]" />
        </Link> : null}>
        <nav aria-label={isAr ? "قائمة الهاتف" : "Mobile menu"}>
          {sessionUser ? <AccountRankCard user={sessionUser} locale={locale} className="alpha-menu-account" /> :
            <Link href="/login" locale={locale} className="alpha-menu-row alpha-menu-account"><span className="alpha-menu-label">{labels.signIn}</span><ChevronRight className="alpha-menu-chevron" aria-hidden="true" /></Link>}
          {exchangeItem ? <section className="alpha-menu-section" aria-label={isAr ? "التداول" : "Trade"}>
            <h3 className="alpha-menu-section-title">{isAr ? "التداول" : "Trade"}</h3>
            {menuLink(exchangeItem)}
            {buyRequestsHref || access.trading ? <div className="alpha-menu-quick-links">
              {buyRequestsHref ? <Link href={buyRequestsHref} locale={locale} data-buy-requests-link
                aria-current={isCurrent("/usdt-exchange/requests") ? "page" : undefined} className="alpha-menu-row">
                <span className="alpha-menu-row-icon"><ClipboardList aria-hidden="true" /></span>
                <span className="alpha-menu-label">{isAr ? "طلبات الشراء" : "Buy Requests"}</span>
              </Link> : null}
              {access.trading ? <Link href={tradesHref} locale={locale} aria-current={isCurrent("/trades") || focusedRoom ? "page" : undefined} className="alpha-menu-row">
                <span className="alpha-menu-row-icon"><Handshake aria-hidden="true" /></span>
                <span className="alpha-menu-label">{isAr ? "صفقاتي" : "My Trades"}</span>
              </Link> : null}
            </div> : null}
            {access.canSell ? <div className="alpha-menu-create" data-menu-navigation><CreateListingQuickLink className="flex items-center px-3 py-2 text-sm" label={labels.createListing} /></div> : null}
          </section> : null}
          {learningItems.length ? <section className="alpha-menu-section" aria-label={isAr ? "التعلّم" : "Learn"}>
            <h3 className="alpha-menu-section-title">{isAr ? "التعلّم" : "Learn"}</h3>{learningItems.map(menuLink)}
          </section> : null}
          {exploreItems.length ? <section className="alpha-menu-section" aria-label={isAr ? "استكشف" : "Explore"}>
            <h3 className="alpha-menu-section-title">{isAr ? "استكشف" : "Explore"}</h3>{exploreItems.map(menuLink)}
          </section> : null}
          {access.administration ? <section className="alpha-menu-admin" aria-label={isAr ? "الإدارة" : "Administration"}>
            <Link href="/admin/alpha-exchange" locale={locale} className="alpha-menu-row" aria-current={isCurrent("/admin/alpha-exchange") ? "page" : undefined}>
              <span className="alpha-menu-row-icon" style={{ "--menu-icon-color": "#dfc884" } as CSSProperties}><ShieldCheck aria-hidden="true" /></span>
              <span className="alpha-menu-label">{labels.adminDashboard}</span><ChevronRight className="alpha-menu-chevron" aria-hidden="true" />
            </Link>{adminItems.map(menuLink)}
          </section> : null}
          {sessionUser ? <div className="alpha-menu-sign-out"><LogoutButton key={sessionUser.id} locale={locale} variant="ghost"
            className="w-full justify-start px-3 text-start hover:bg-white/5 hover:text-white" idleLabel={labels.signOut} /></div> : null}
        </nav>
      </MobileNavigationMenu>
      <Link href={dashboardHref} locale={locale} className={cn(buttonVariants({ size: "sm", variant: exchangeSurface ? "exchange-secondary" : "default" }), "hidden sm:inline-flex")}>{dashboardLabel}</Link>
    </div>
  );
}
