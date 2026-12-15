"use client";

import { Globe } from "lucide-react";
import { useLocale } from "next-intl";
import { usePathname, useRouter } from "@/i18n/navigation";
import { PUBLIC_GUIDE_SLUGS } from "@/lib/israel-guides";
import type { AppLocale } from "@/i18n/routing";
import { LOCALE_CHOICE_COOKIE, LOCALE_CHOICE_MAX_AGE } from "@/i18n/locale-preference";

export function LocaleSwitcher() {
  const locale = useLocale() as AppLocale;
  const pathname = usePathname();
  const router = useRouter();

  const nextLocale = locale === "ar" ? "en" : "ar";

  function switchLocale() {
    try {
      document.cookie = `${LOCALE_CHOICE_COOKIE}=${nextLocale}; Path=/; Max-Age=${LOCALE_CHOICE_MAX_AGE}; SameSite=Lax${window.location.protocol === "https:" ? "; Secure" : ""}`;
    } catch {
      // Switching still works when the browser disallows preference storage.
    }
    const query = new URLSearchParams(window.location.search);
    const redirectTo = query.get("redirectTo");
    if (redirectTo && /^\/(ar|en)(?=\/|[?#]|$)/.test(redirectTo)) {
      query.set("redirectTo", redirectTo.replace(/^\/(ar|en)(?=\/|[?#]|$)/, `/${nextLocale}`));
    }
    const search = query.toString();
    router.replace(`${pathname}${search ? `?${search}` : ""}${window.location.hash}`, { locale: nextLocale });
  }

  const label = locale === "ar" ? "التبديل إلى الإنجليزية" : "Switch to Arabic";
  const className = "inline-flex h-11 min-w-11 items-center gap-1 rounded-full border border-white/20 px-2 text-xs text-[#9CA3AF] hover:border-[#C9A227] hover:text-[#C9A227] sm:gap-2 sm:px-3 sm:text-sm";
  const content = <>
    <Globe aria-hidden className="h-3.5 w-3.5" />
    <span lang={nextLocale}>{locale === "ar" ? "English" : "العربية"}</span>
  </>;

  // These public routes have stable counterparts. The plain href works before
  // hydration and excludes session-specific queries and return destinations.
  if (pathname === "/" || PUBLIC_GUIDE_SLUGS.some(slug => pathname === `/${slug}`)) {
    const href = `/${nextLocale}${pathname === "/" ? "" : pathname}`;
    return <a href={href} hrefLang={nextLocale} aria-label={label} className={className}
      onClick={event => {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
        event.preventDefault();
        switchLocale();
      }}>
      {content}
    </a>;
  }

  return <button type="button" onClick={switchLocale} aria-label={label} className={className}>{content}</button>;
}
