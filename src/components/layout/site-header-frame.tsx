"use client";

import Image from "next/image";
import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";
import { Link, usePathname } from "@/i18n/navigation";
import type { AppLocale } from "@/i18n/routing";
import { BRAND_NAME } from "@/lib/brand";
import { isFocusedTradeRoomPath } from "@/lib/focused-trade-room-path";
import { CryptoMarketTicker } from "./crypto-market-ticker";
import "./crypto-market-ticker.css";

export function SiteHeaderFrame({
  locale, brand, accountControls, navigation, tradeStatus, announcement,
}: {
  locale: AppLocale;
  brand: ReactNode;
  accountControls: ReactNode;
  navigation: ReactNode;
  tradeStatus: ReactNode;
  announcement: ReactNode;
}) {
  // Layouts persist across client navigation. Read the current pathname here,
  // rather than freezing the room shell to the first server request's path.
  const focused = isFocusedTradeRoomPath(usePathname());
  return (
    <header
      data-focused-trade-room={focused ? "true" : undefined}
      className={focused
        ? "alpha-site-header sticky top-0 z-40 border-b border-white/10 bg-[#070707]/95 backdrop-blur-xl"
        : "alpha-site-header sticky top-0 z-40 border-b border-white/10 bg-gradient-to-b from-[#070707]/95 to-[#050505]/85 shadow-[0_14px_40px_rgba(0,0,0,0.35)] backdrop-blur-xl"}
    >
      {!focused ? <CryptoMarketTicker locale={locale} /> : null}
      <div className={focused
        ? "relative mx-auto flex min-h-14 max-w-[1180px] items-center justify-between gap-2 px-3 py-1 sm:px-4"
        : "section-container relative flex min-h-16 flex-wrap items-center justify-between gap-x-1.5 gap-y-2 py-2 sm:gap-x-3"}>
        {focused ? (
          <Link href="/usdt-exchange" locale={locale}
            aria-label={locale === "ar" ? "العودة إلى السوق" : "Back to Exchange"}
            className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-lg text-sm font-semibold text-[#E5E7EB] transition-colors hover:text-[#F5D77B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C9A227]">
            <ArrowLeft className="h-4 w-4 shrink-0 rtl:rotate-180" aria-hidden="true" />
            <Image src="/images/brand/alpha-traders-logo.webp" alt={`${BRAND_NAME} logo`} width={32} height={32} priority className="h-8 w-8 rounded-lg border border-[#C9A227]/30 object-cover" />
            <span>{locale === "ar" ? "السوق" : "Exchange"}</span>
          </Link>
        ) : <>
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-gradient-to-r from-transparent via-[#C9A227]/45 to-transparent" />
          {brand}
        </>}
        {accountControls}
      </div>
      {!focused ? <>{navigation}{tradeStatus}{announcement}</> : null}
    </header>
  );
}
