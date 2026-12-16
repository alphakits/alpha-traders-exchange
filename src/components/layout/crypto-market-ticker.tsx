"use client";

import Image from "next/image";
import { Pause, Play } from "lucide-react";
import { memo, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { AppLocale } from "@/i18n/routing";
import { cryptoMarketStore } from "@/lib/crypto-market-client";
import { type MarketQuote, MARKET_ASSETS, formatMarketChange, formatMarketPrice } from "@/lib/crypto-market-data";
import { marketTickerTimeAfterResize, type MarketTickerLayout } from "@/lib/crypto-market-motion";

// Speed is a distance per second: adding more currencies must not accelerate it.
export const MARKET_TICKER_SPEED = 32;
const JPEG_ASSETS = new Set(["HYPE", "XLM", "NEAR"]);

// The store preserves unchanged quote objects. Only format the coin that moved.
const TickerQuote = memo(function TickerQuote({ asset, quote, duplicate }: {
  asset: (typeof MARKET_ASSETS)[number];
  quote?: MarketQuote;
  duplicate: boolean;
}) {
  const price = quote && formatMarketPrice(quote.price);
  const change = quote && formatMarketChange(quote.changePercent);
  return (
    <li className="alpha-market-ticker__quote" data-symbol={duplicate ? undefined : asset.symbol}>
      <Image src={`/images/market/${asset.ticker.toLowerCase()}.${JPEG_ASSETS.has(asset.ticker) ? "jpg" : "png"}`} alt="" width={16} height={16}
        unoptimized className="alpha-market-ticker__coin" />
      <span className="alpha-market-ticker__symbol" title={asset.name}>{asset.ticker}</span>
      {asset.name !== asset.ticker && <span className="sr-only"> {asset.name}</span>}
      <span className="alpha-market-ticker__price" title={price}>{price ?? "—"}</span>
      <span className="alpha-market-ticker__change" title={change} data-direction={quote ? (quote.changePercent > 0 ? "up" : quote.changePercent < 0 ? "down" : "flat") : "flat"}>
        {change ?? "—"}
      </span>
    </li>
  );
});

export function CryptoMarketTicker({ locale }: { locale: AppLocale }) {
  const { quotes, status, updatedAt } = useSyncExternalStore(
    cryptoMarketStore.subscribe, cryptoMarketStore.getSnapshot, cryptoMarketStore.getServerSnapshot,
  );
  const [paused, setPaused] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const group = useRef<HTMLUListElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const isAr = locale === "ar";
  const statusLabel = status === "live"
    ? (isAr ? "أسعار السوق مباشرة" : "Live market prices")
    : status === "loading"
      ? (isAr ? "جارٍ تحديث الأسعار" : "Updating prices")
      : status === "delayed"
        ? (isAr ? "بعض الأسعار متأخرة أو غير متاحة" : "Some prices are delayed or unavailable")
        : (isAr ? "الأسعار غير متاحة مؤقتًا" : "Prices temporarily unavailable");
  const updatedLabel = updatedAt === null ? "" : new Date(updatedAt).toLocaleTimeString(
    "en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" },
  );
  const description = `${statusLabel}. ${isAr ? "المصدر: Binance. الأسعار بـ USDT والتغير خلال 24 ساعة" : "Source: Binance. Prices in USDT; 24-hour change"}${updatedLabel ? `. ${isAr ? "أقدم سعر معروض" : "Oldest displayed quote"}: ${updatedLabel}` : ""}`;

  useEffect(() => {
    const element = group.current;
    const host = root.current;
    const moving = track.current;
    if (!element || !host || !moving) return;
    let previous: MarketTickerLayout | undefined;
    let previousViewportWidth = moving.parentElement?.clientWidth ?? 0;
    const measure = () => {
      const bounds = element.getBoundingClientRect();
      if (bounds.width <= 0) return;
      const next: MarketTickerLayout = {
        width: bounds.width,
        quotes: Array.from(element.children, (quote) => {
          const box = quote.getBoundingClientRect();
          return { left: box.left - bounds.left, width: box.width };
        }),
      };
      const before = previous;
      const viewportWidth = previousViewportWidth;
      previousViewportWidth = moving.parentElement?.clientWidth ?? 0;
      if (before && Math.abs(before.width - next.width) < 0.01 && before.quotes.length === next.quotes.length
        && next.quotes.every((quote, index) => Math.abs(quote.left - before.quotes[index].left) < 0.01
          && Math.abs(quote.width - before.quotes[index].width) < 0.01)) return;

      const animation = moving.getAnimations?.().find((item) =>
        (item as CSSAnimation).animationName === "alpha-market-ticker-scroll");
      const currentTime = animation?.currentTime;
      const duration = animation?.effect?.getComputedTiming().duration;
      const nextDuration = next.width / MARKET_TICKER_SPEED * 1_000;
      const correctedTime = previous && typeof currentTime === "number" && typeof duration === "number"
        ? marketTickerTimeAfterResize({
          previous, next, currentTime, duration, nextDuration,
          viewportWidth,
        }) : null;
      host.style.setProperty("--market-ticker-duration", `${nextDuration}ms`);
      if (animation && correctedTime !== null) animation.currentTime = correctedTime;
      previous = next;
    };
    measure();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    // On wide screens the group can stay the same width while its coin boxes resize.
    for (const quote of element.children) observer.observe(quote);
    return () => observer.disconnect();
  }, []);

  const items = (duplicate = false) => MARKET_ASSETS.map((asset) => (
    <TickerQuote key={asset.symbol} asset={asset} quote={quotes[asset.symbol]} duplicate={duplicate} />
  ));

  return (
    <div ref={root} className="alpha-market-ticker" data-market-ticker data-paused={paused ? "true" : undefined}
      data-status={status} role="region" aria-label={isAr ? "أسعار العملات الرقمية" : "Cryptocurrency prices"} dir="ltr">
      <span className="alpha-market-ticker__unit" title={description}>
        <span className="alpha-market-ticker__status" aria-hidden="true" />USDT
      </span>
      <div className="alpha-market-ticker__viewport" tabIndex={0}
        aria-label={isAr ? "الأسعار بـ USDT والتغير خلال 24 ساعة. أوقف الحركة لقراءة الأسعار" : "Prices in USDT and 24-hour changes. Pause movement to read prices"}>
        <div ref={track} className="alpha-market-ticker__track">
          <ul ref={group} className="alpha-market-ticker__group" aria-live="off">{items()}</ul>
          <ul className="alpha-market-ticker__group" aria-hidden="true">{items(true)}</ul>
        </div>
      </div>
      <button type="button" className="alpha-market-ticker__pause" onClick={() => setPaused((value) => !value)}
        aria-pressed={paused} aria-label={paused ? (isAr ? "تشغيل شريط الأسعار" : "Resume price ticker") : (isAr ? "إيقاف حركة شريط الأسعار" : "Pause price ticker")}
        title={`${paused ? (isAr ? "تشغيل الحركة" : "Resume movement") : (isAr ? "إيقاف الحركة" : "Pause movement")} · ${description}`}>
        {paused ? <Play size={12} aria-hidden="true" /> : <Pause size={12} aria-hidden="true" />}
      </button>
      <span className="sr-only" role="status" aria-live="polite">{statusLabel}</span>
      {status === "delayed" || status === "unavailable" ? <span className="alpha-market-ticker__notice" dir={isAr ? "rtl" : "ltr"}>
        {status === "delayed" ? (isAr ? "متأخر" : "Delayed") : (isAr ? "غير متاح" : "Unavailable")}
        {status === "delayed" && updatedAt !== null ? <time dateTime={new Date(updatedAt).toISOString()} dir="ltr">{updatedLabel}</time> : null}
      </span> : null}
    </div>
  );
}
