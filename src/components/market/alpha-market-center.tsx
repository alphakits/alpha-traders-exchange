"use client";

import { hasDisplayableMarketPrice } from "@alpha-traders/contracts";
import { marketFeedStatus } from "@/lib/market-feed-status";
import { currencyText, moneyText } from "@/components/ui/currency-text";
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { AlertTriangle, ArrowUpRight, CheckCircle2 } from "lucide-react";
import type { MarketSnapshot } from "@/types/market";
import { Link } from "@/i18n/navigation";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useMarketFeed } from "@/components/market/use-market-feed";

const MarketPriceCharts = dynamic(
  () => import("@/components/market/market-price-charts").then((module) => module.MarketPriceCharts),
  {
    ssr: false,
    loading: () => <div className="h-[320px] animate-pulse rounded-2xl border border-white/10 bg-white/5" />,
  }
);

type Locale = "ar" | "en";

function formatPrice(value: number, key: "ethUsdt" | "btcUsdt" | "usdtIls") {
  if (key === "btcUsdt" || key === "ethUsdt") return `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return value > 0 ? `₪${value.toFixed(5)}` : "—";
}

function formatChange(changePercent: number | null) {
  if (changePercent === null) return "—";
  const direction = changePercent >= 0 ? "▲" : "▼";
  return `${direction}${Math.abs(changePercent).toFixed(2)}%`;
}

function ageLabel(updatedAt: string, now: number, isAr: boolean) {
  const updatedMs = new Date(updatedAt).getTime();
  if (!updatedMs) return isAr ? "بانتظار سعر محدّث" : "Waiting for a fresh quote";
  const seconds = Math.max(0, Math.floor((now - updatedMs) / 1000));
  return isAr ? `تم التحديث قبل ${seconds} ثانية` : `Updated ${seconds} sec ago`;
}

function marketSourceLabel(value: string, isAr: boolean) {
  if (value.startsWith("env:")) return isAr ? "مرجع ثابت" : "Configured reference";
  if (value === "unavailable") return isAr ? "السعر غير متاح" : "Price unavailable";
  if (!isAr) return value;
  const normalized = value.trim().toLowerCase();
  if (normalized === "marketplace reference") return "مرجع السوق";
  if (normalized === "coinbase-spot") return "سوق Coinbase الفوري";
  if (normalized === "alpha-reference") return "مرجع Alpha Traders";
  return "مصدر سوق موثوق";
}

export function AlphaMarketCenter({ locale, showCta = false }: { locale: Locale; showCta?: boolean }) {
  const { snapshot, isLoading, error } = useMarketFeed();

  return (
    <AlphaMarketCenterView
      locale={locale}
      showCta={showCta}
      snapshot={snapshot}
      isLoading={isLoading}
      error={error}
    />
  );
}

export function AlphaMarketCenterView({
  locale,
  showCta = false,
  snapshot,
  isLoading,
  error,
}: {
  locale: Locale;
  showCta?: boolean;
  snapshot: MarketSnapshot | null;
  isLoading: boolean;
  error: string | null;
}) {
  const [now, setNow] = useState(() => Date.now());
  const isAr = locale === "ar";

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  if (isLoading && !snapshot) {
    return (
      <Card className="border-white/10 bg-[#0B0B0B]/90">
        <CardContent className="space-y-4 p-6">
          <div className="h-5 w-52 animate-pulse rounded bg-white/10" />
          <div className="grid gap-3 md:grid-cols-3">
            {Array.from({ length: 3 }).map((_, index) => (
              <div key={`market-skeleton-${index}`} className="h-28 animate-pulse rounded-2xl border border-white/10 bg-white/[0.03]" />
            ))}
          </div>
        </CardContent>
      </Card>
    );
  }

  if (!snapshot) return <p role="status" className="text-sm text-amber-200">{isAr ? "السوق غير متاح مؤقتًا" : "Market temporarily unavailable."}</p>;
  const feedStatus = marketFeedStatus(snapshot, error, now);
  const isLive = feedStatus === "live";
  const isClosed = feedStatus === "closed";
  const statusLabel = isClosed ? (isAr ? "آخر إغلاق" : "LAST CLOSE") : isLive ? (isAr ? "مباشر" : "LIVE") : (isAr ? "تحديث متأخر" : "Delayed update");
  const statusClass = isLive ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300" : "border-amber-500/30 bg-amber-500/10 text-amber-200";
  const heroPair = snapshot.pairs.usdtIls;
  const supportingPairs = [snapshot.pairs.btcUsdt, snapshot.pairs.ethUsdt];

  return (
    <Card className="border-white/10 bg-[#0B0B0B]/90">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle className="text-2xl">{isAr ? "مركز ألفا للسوق" : "Alpha Market Center"}</CardTitle>
            <CardDescription className="mt-1">
              {isAr ? "الأسعار المرجعية لسوق Alpha Exchange." : "Market references for Alpha Exchange."}
            </CardDescription>
          </div>
          <div className={cn("inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium", statusClass)}>
            <span className={cn("inline-flex h-2 w-2 rounded-full", isLive ? "bg-emerald-400" : "bg-amber-400")} />
            {statusLabel}
          </div>
        </div>
        <p className="text-xs text-[#9CA3AF]"><bdi dir="auto">{currencyText(ageLabel(snapshot.pairs.usdtIls.quotedAt ?? "", now, isAr))}</bdi></p>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,0.9fr)]">
          <div className="overflow-hidden rounded-[1.75rem] border border-[#C9A227]/20 bg-[radial-gradient(circle_at_top_right,rgba(201,162,39,0.16),transparent_34%),linear-gradient(145deg,rgba(201,162,39,0.12),rgba(0,0,0,0.32)_45%,rgba(0,0,0,0.55))] p-5 md:p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] uppercase tracking-[0.18em] text-[#D4AF37]">{currencyText(isAr ? "مرساة التسعير" : "Pricing Anchor")}</p>
                <p className="mt-2 text-sm text-[#CFCFCF]"><bdi dir="ltr">{currencyText(heroPair.label)}</bdi></p>
              </div>
              <span className={cn("inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-medium", statusClass)}>
                <span className={cn("inline-flex h-1.5 w-1.5 rounded-full", isLive ? "bg-emerald-400" : "bg-amber-400")} />
                {statusLabel}
              </span>
            </div>
            <div className="mt-6 flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="text-xs uppercase tracking-[0.14em] text-[#9CA3AF]">{currencyText("USD / ILS")}</p>
                <p className="mt-2 text-4xl font-semibold tracking-tight text-white md:text-5xl"><bdi dir="ltr">{moneyText(formatPrice(heroPair.price, heroPair.key), { preserveMoneyPrecision: true })}</bdi></p>
                <div className={`mt-3 inline-flex items-center gap-1.5 text-sm ${heroPair.changePercent !== null && heroPair.changePercent >= 0 ? "text-emerald-300" : "text-rose-300"}`}>
                  <ArrowUpRight className={`h-4 w-4 ${heroPair.changePercent !== null && heroPair.changePercent >= 0 ? "" : "rotate-90"}`} />
                  <bdi dir="ltr">{currencyText(formatChange(heroPair.changePercent))}</bdi>
                </div>
              </div>
              <div className="rounded-2xl border border-white/10 bg-black/30 px-4 py-3 text-right text-xs text-[#9CA3AF]">
                <p className="uppercase tracking-[0.14em]">{isLive ? (isAr ? "مصدر حي" : "Live Reference") : (isAr ? "آخر مرجع" : "Last Reference")}</p>
                <p className="mt-1 text-sm text-white"><bdi dir="auto">{currencyText(marketSourceLabel(heroPair.reference ?? heroPair.source, isAr))}</bdi></p>
              </div>
            </div>
          </div>

          <div className="grid gap-3">
            {supportingPairs.map((pair) => {
              if (!hasDisplayableMarketPrice(pair)) return (
                <div key={pair.key} className="rounded-[1.5rem] border border-white/10 bg-black/25 p-4 md:p-5">
                  <p className="text-xs text-[#9CA3AF]"><bdi dir="ltr">{currencyText(pair.label)}</bdi></p>
                  <p className="mt-3 text-sm text-amber-200">{isAr ? "السعر غير متاح" : "Price unavailable"}</p>
                </div>
              );
              const positive = pair.changePercent !== null && pair.changePercent >= 0;
              return (
                <div key={pair.key} className="rounded-[1.5rem] border border-white/10 bg-black/25 p-4 md:p-5">
                  <p className="text-xs uppercase tracking-[0.14em] text-[#9CA3AF]"><bdi dir="ltr">{currencyText(pair.label)}</bdi></p>
                  <div className="mt-3 flex items-end justify-between gap-3">
                    <p className="text-2xl font-semibold text-white"><bdi dir="ltr">{moneyText(formatPrice(pair.price, pair.key), { preserveMoneyPrecision: true })}</bdi></p>
                    <div className={`inline-flex items-center gap-1 text-xs ${positive ? "text-emerald-300" : "text-rose-300"}`}>
                      <ArrowUpRight className={`h-3.5 w-3.5 ${positive ? "" : "rotate-90"}`} />
                      <bdi dir="ltr">{currencyText(formatChange(pair.changePercent))}</bdi>
                    </div>
                  </div>
                  <p className="mt-2 text-xs text-[#9CA3AF]"><bdi dir="auto">{currencyText(marketSourceLabel(pair.reference ?? pair.source, isAr))}</bdi></p>
                </div>
              );
            })}
          </div>
        </div>

        <MarketPriceCharts locale={locale} />

        <div className="rounded-2xl border border-[#C9A227]/25 bg-[#C9A227]/10 p-4 text-sm text-[#E5E7EB]">
          <p className="text-xs uppercase tracking-[0.14em] text-[#D4AF37]">{currencyText(isAr ? "كيف يعمل التسعير" : "How pricing works")}</p>
          <p className="mt-2 leading-6">
            {currencyText(isAr
              ? "يتم تقييد أسعار البائعين مقارنةً بمرجع USD/ILS المباشر لضمان تسعير عادل. كل بائع معتمد يلتزم بنفس سياسة التسعير."
              : "Seller prices are capped relative to the live USD/ILS reference to protect buyers from unreasonable pricing. Every approved seller follows the same pricing policy.")}
          </p>
        </div>

        {isClosed ? (
          <p className="text-xs text-amber-200">
            {currencyText(isAr
              ? "سوق USD/ILS مغلق. يظهر آخر سعر إغلاق صالح؛ وتستمر تحديثات BTC وETH."
              : "USD/ILS market closed. Showing the valid last close; BTC and ETH continue updating.")}
          </p>
        ) : !isLive ? (
          <div className="rounded-2xl border border-amber-500/35 bg-amber-500/10 p-3 text-sm text-amber-200">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <p className="font-medium">{isAr ? "السوق غير متاح مؤقتًا" : "Market temporarily unavailable."}</p>
                <p className="text-xs text-amber-100/90">{currencyText(isAr ? "قد تتأخر بعض الأسعار أو لا تتوفر." : "Some prices may be delayed or unavailable.")}</p>
              </div>
            </div>
          </div>
        ) : (
          <div className="inline-flex items-center gap-2 text-xs text-emerald-300">
            <CheckCircle2 className="h-4 w-4" />
            {isAr ? "تحديث السوق نشط." : "Market feed is healthy."}
          </div>
        )}

        {showCta ? (
          <Link
            href="/usdt-exchange"
            className={cn(buttonVariants(), "w-full sm:w-auto")}
          >
            {isAr ? "استكشف Alpha Exchange" : "Explore Alpha Exchange"}
          </Link>
        ) : null}
      </CardContent>
    </Card>
  );
}
