"use client";

import { Link, usePathname } from "@/i18n/navigation";
import type { AppLocale } from "@/i18n/routing";
import { cn } from "@/lib/utils";
import { canShowInterfaceLink } from "@alpha-traders/contracts";
import { useCanonicalSession } from "@/components/auth/canonical-session-provider";

export type HeaderNavItem = { href: string; label: string; cta?: boolean };

/**
 * Premium desktop navigation with active-route highlighting. Uses next-intl's
 * locale-agnostic pathname so the active state is correct in every locale
 * without a flash of unstyled/incorrect state.
 */
export function HeaderNav({ items, locale }: { items: HeaderNavItem[]; locale: AppLocale }) {
  const pathname = usePathname();
  const { user } = useCanonicalSession();
  const visibleItems = items
    .map((item) => !user && item.href === "/academy" ? { ...item, href: "/learn-trading-free" } : item)
    .filter((item) => canShowInterfaceLink(item.href, user));
  const isActive = (href: string) => (href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`));

  return (
    <nav className="alpha-header-nav section-container hidden flex-wrap items-center justify-center gap-1 border-t border-white/5 py-1.5 xl:flex" aria-label={locale === "ar" ? "التنقل الرئيسي" : "Primary navigation"}>
      {visibleItems.map((item) => {
        const active = isActive(item.href);
        if (item.cta) {
          return (
            <Link
              key={item.href}
              href={item.href}
              locale={locale}
              aria-current={active ? "page" : undefined}
              className="alpha-exchange-link exchange-action-primary ms-1 inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-full px-4 py-2 text-sm font-semibold"
            >
              {item.label}
            </Link>
          );
        }
        return (
          <Link
            key={item.href}
            href={item.href}
            locale={locale}
            aria-current={active ? "page" : undefined}
            className={cn(
              "group relative shrink-0 whitespace-nowrap rounded-full px-3.5 py-2 text-sm transition-colors duration-200",
              active ? "text-white" : "text-[#AEB4C0] hover:bg-white/[0.04] hover:text-white",
            )}
          >
            {item.label}
            <span
              className={cn(
                "pointer-events-none absolute inset-x-3 -bottom-[1px] h-px origin-center bg-[#C9A227]/80 transition-transform duration-200",
                active ? "scale-x-100" : "scale-x-0 group-hover:scale-x-100",
              )}
            />
          </Link>
        );
      })}
    </nav>
  );
}
