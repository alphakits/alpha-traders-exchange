"use client";

import type { ContextBoard } from "@/lib/intelligence/member-board";
import { MarketOutlook } from "./market-outlook";
import { staleQuote } from "@/lib/intelligence/news-policy";

import { useEffect, useState } from "react";
import { ArrowDownRight, ArrowUpRight, ChevronDown, Clock3, Gauge, Minus } from "lucide-react";
import { MARKET_ASSETS } from "../../lib/crypto-market-data";
import type { Quote } from "../../lib/intelligence/types";
import s from "./member-markets.module.css";

type Props = { offset?: number; context?: ContextBoard; ar: boolean; he?: boolean; quotes: Quote[]; delayed: boolean };
const sections = ["crypto", "futures", "global", "fx"] as const;
type Section = typeof sections[number];
const names: Record<Section, [string, string]> = {
  crypto: ["Crypto", "رقمية"], futures: ["Futures", "عقود"],
  global: ["Global", "عالمية"], fx: ["FX", "عملات"],
};
const order: string[] = [...MARKET_ASSETS.map(asset => asset.ticker), "USDT", "USDC", "BTC-PERP", "ETH-PERP", "SOL-PERP", "S&P 500", "Nasdaq", "DXY proxy", "XAU", "WTI"];
const rank = (symbol: string) => order.includes(symbol) ? order.indexOf(symbol) : order.length;
const daily = (q: Quote) => /^\d{4}-\d{2}-\d{2}$/.test(q.at);
const valid = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

function sectionOf(q: Quote): Section {
  if (q.symbol.endsWith("-PERP")) return "futures";
  if (q.symbol.startsWith("USD/")) return "fx";
  if (daily(q) || q.symbol === "XAU") return "global";
  return "crypto";
}

function description(q: Quote, ar: boolean, he: boolean) {
  switch(q.symbol) {
    case "XAU": return he ? "זהב לאונקיה" : ar ? "ذهب للأونصة" : "Gold / oz";
    case "WTI": return he ? "נפט לחבית" : ar ? "نفط للبرميل" : "Oil / barrel";
    case "DXY proxy": return he ? "אומדן דולר" : ar ? "تقدير للدولار" : "USD estimate";
    case "Nasdaq": return he ? "מדד משולב" : ar ? "المؤشر المركب" : "Composite";
    case "S&P 500": return he ? "מניות ארה״ב" : ar ? "أسهم أمريكية" : "US equities";
  }
  if (q.symbol.endsWith("-PERP")) return he ? "חוזה תמידי" : ar ? "عقد دائم" : "Perpetual";
  return MARKET_ASSETS.find(asset => asset.ticker === q.symbol)?.name;
}

function numeric(value: number, precision: number, minDigits = 0) {
  // A tiny measured move must not be rounded to a flat price or zero change.
  return Math.abs(value).toLocaleString("en-US", value !== 0 && Math.abs(value) < 10 ** -precision
    ? { maximumSignificantDigits: 3 }
    : { minimumFractionDigits: minDigits, maximumFractionDigits: precision });
}

function percentage(value: number, precision: number, signed = true) {
  const sign = value < 0 ? "−" : value > 0 && signed ? "+" : "";
  return sign + numeric(value, precision, Math.min(precision, 2)) + "%";
}

function timestamp(q: Quote, ar: boolean, full: boolean, he: boolean) {
  const date = Date.parse(q.at);
  if (!Number.isFinite(date)) return he ? "אין זמן זמין" : ar ? "الوقت غير متاح" : "Time unavailable";
  // A date-only reference must stay on the publisher's date in every time zone.
  const day = daily(q);
  const local = new Intl.DateTimeFormat(he ? "he" : ar ? "ar" : "en-GB", {
    ...(day ? { timeZone: "UTC" } : { timeStyle: full ? "medium" : "short" }),
    ...(day || full || q.symbol === "Fear & Greed" ? { dateStyle: full ? "medium" : "short" } : {}),
  });
  return local.format(date);
}

function warning(q: Quote, now: number, ar: boolean, he: boolean) {
  if (!now) return null;
  const age = now - Date.parse(q.at);
  if (!Number.isFinite(age)) return he ? "אין זמן זמין" : ar ? "الوقت غير متاح" : "Time unavailable";
  if (age < -10_000) return he ? "בדקו את השעון" : ar ? "تحقق من الساعة" : "Check clock";
  return staleQuote(q, now) ? (he ? "בעיכוב" : ar ? "متأخر" : "Delayed") : null;
}

function Sentiment({q, now, ar, he}: {q: Quote; he: boolean; now: number; ar: boolean}) {
  const title = he ? "מדד הפחד והחמדנות בקריפטו" : ar ? "الخوف والطمع في العملات الرقمية" : "Crypto Fear & Greed";
  const alert = warning(q, now, ar, he);
  return <section className={s.sentiment} aria-label={title}>
    <div className={s.summary}>
      <strong><Gauge size={17} aria-hidden />{title}</strong>
      <bdi dir="ltr">{q.price} <small>/ 100</small></bdi>
    </div>
    <div className={s.scale}>
      <span>{he ? "פחד" : ar ? "خوف" : "Fear"}</span>
      <div role="meter" aria-label={title} aria-valuemin={0} aria-valuemax={100} aria-valuenow={q.price}
        className={s.meter}><span style={{ insetInlineStart: q.price+"%" }}/></div>
      <span>{he ? "חמדנות" : ar ? "طمع" : "Greed"}</span>
    </div>
    <div className={s.attribution}>
      <bdi>{q.source}</bdi>
      {alert && <span className={s.warning}>{alert}</span>}
      <span>{he ? "יומי" : ar ? "يومي" : "Daily"} · <time dateTime={q.at}>{timestamp(q, ar, false, he)}</time></span>
    </div>
  </section>;
}

function Change({value, ar, he}: {value?: number; he: boolean; ar: boolean}) {
  if (!valid(value)) return <span className={s.missing} aria-label={he ? "אין נתוני שינוי" : ar ? "التغير غير متاح" : "Change unavailable"}>—</span>;
  const Icon = value > 0 ? ArrowUpRight : value < 0 ? ArrowDownRight : Minus;
  const text = percentage(value, 2);
  return <bdi dir="ltr" className={s.change} data-trend={value > 0 ? "up" : value < 0 ? "down" : "flat"}>
    {text.length <= 8 && <Icon size={14} strokeWidth={2.25} aria-hidden />}{text}
  </bdi>;
}

function Instrument({q, ar, he, now, context, delayed}: {context?: ContextBoard; delayed:boolean; q: Quote; he: boolean; ar: boolean; now: number}) {
  const alert = warning(q, now, ar, he);
  const base = q.symbol.replace(/-PERP$/, "");
  const label = description(q, ar, he);
  const digits = q.price < 1 ? 8 : q.price < 100 || q.symbol.startsWith("USD/") ? 5 : 2;
  const isDaily = daily(q);
  const currency = q.currency === "pts" && ar ? "نقطة" : q.currency;
  return <details className={s.instrument}>
    <summary className={s.grid}>
      <span className={s.asset}>
        <strong><bdi dir="ltr">{base}</bdi></strong>
        {alert ? <small className={s.warning}><Clock3 size={12} aria-hidden />{alert}</small>
          : isDaily ? <small><time dateTime={q.at}>{timestamp(q, ar, false, he)}</time></small>
          : label && <small><bdi>{label}</bdi></small>}
      </span>
      <span className={s.price}>
        <bdi dir="ltr">{numeric(q.price, digits, 2)}</bdi>
        <small><bdi>{currency}</bdi></small>
      </span>
      <Change value={q.changePct} ar={ar} he={he}/>
      <ChevronDown size={15} className={s.chevron} aria-hidden/>
    </summary>
    <div className={s.expanded}>
      <dl>
        <div><dt>{he ? "מקור" : ar ? "المصدر" : "Source"}</dt><dd><bdi>{q.source}</bdi></dd></div>
        <div><dt>{isDaily ? (he ? "תאריך ייחוס" : ar ? "تاريخ المرجع" : "Reference date") : (he ? "שעת התצפית המקומית" : ar ? "وقت الرصد المحلي" : "Observed locally")}</dt>
          <dd><time dateTime={q.at}>{timestamp(q, ar, true, he)}</time></dd></div>
        {valid(q.volatilityPct) && q.volatilityPct >= 0 && <div>
          <dt>{q.symbol === "XAU" ? (he ? "תנודתיות עד חמש דקות" : ar ? "التقلب خلال ٥ دقائق كحد أقصى" : "Volatility · up to 5 min")
            : (he ? "תנודתיות עד דקה" : ar ? "التقلب خلال ٦٠ ثانية كحد أقصى" : "Volatility · up to 60s")}</dt>
          <dd><bdi dir="ltr">{percentage(q.volatilityPct, 4, false)}</bdi></dd>
        </div>}
        {valid(q.fundingPct) && <div><dt>{he ? "שיעור מימון משוער לתקופה" : ar ? "التمويل التقديري لكل فترة" : "Est. funding per interval"}</dt>
          <dd><bdi dir="ltr">{percentage(q.fundingPct, 4)}</bdi></dd></div>}
        {valid(q.openInterest) && q.openInterest >= 0 && <div><dt>{he ? "חוזים פתוחים" : ar ? "العقود المفتوحة" : "Open interest"}</dt>
          <dd><bdi dir="ltr">{numeric(q.openInterest, 8)} {base}</bdi></dd></div>}
      </dl>
      {isDaily && label && <p>{label}</p>}
      <MarketOutlook q={q} now={now} ar={ar} he={he} context={context} delayed={delayed}/>
      {q.symbol === "DXY proxy" && <p>{he ? "אומדן לפי סל מטבעות ושערי ייחוס יומיים." : ar ? "تقدير من سلة عملات بأسعار مرجعية يومية." : "An estimate from a currency basket using daily reference rates."}</p>}
    </div>
  </details>;
}

export function MemberMarkets({offset=0, ar, he=false, quotes, delayed, context}: Props) {
  const [picked, setPicked] = useState<Section>("crypto");
  const [deviceNow, setNow] = useState(0);
  const now = deviceNow ? deviceNow + offset : 0;
  useEffect(() => {
    const update = () => { if (!document.hidden) setNow(Date.now()); };
    update();
    const timer = setInterval(update, 15_000);
    document.addEventListener("visibilitychange",update);
    return () => {clearInterval(timer);document.removeEventListener("visibilitychange",update);};
  }, [quotes]);
  const sentiment = quotes.find(q => q.symbol === "Fear & Greed" && Number.isInteger(q.price) && q.price >= 0 && q.price <= 100);
  const instruments = quotes.filter(q => q.symbol !== "Fear & Greed" && valid(q.price) && q.price > 0);
  const groups = sections.filter(id => instruments.some(q => sectionOf(q) === id));
  const group = groups.includes(picked) ? picked : groups[0];
  const rows = instruments.filter(q => sectionOf(q) === group).sort((a,b) => rank(a.symbol) - rank(b.symbol) || a.symbol.localeCompare(b.symbol));
  const reference = group === "global" || group === "fx";
  return <section className={s.panel} aria-label={he ? "מחירי השוק" : ar ? "أسعار الأسواق" : "Market prices"} dir={ar||he ? "rtl" : "ltr"}>
    {delayed && <p role="status" className={s.notice}>{he ? "העדכון מתעכב. מוצגים המחירים האחרונים הזמינים." : ar ? "تأخر التحديث. نعرض آخر الأسعار المتاحة." : "Updates delayed. Showing last available prices."}</p>}
    {sentiment && <Sentiment q={sentiment} now={now} ar={ar} he={he}/>}
    {groups.length > 1 && <div className={s.filters} role="group" aria-label={he ? "סוג נכס" : ar ? "فئة الأصول" : "Asset class"}>
      {groups.map(key => <button key={key} type="button" aria-pressed={key === group} onClick={() => setPicked(key)}>
        {he?{crypto:"קריפטו",futures:"חוזים",global:"בעולם",fx:"מט״ח"}[key]:names[key][ar ? 1 : 0]}
      </button>)}
    </div>}
    {!rows.length ? <p className={s.note}>{he ? "אין מחירים זמינים." : ar ? "لا توجد أسعار متاحة الآن." : "No prices available yet."}</p> : <>
      <div className={s.grid+" "+s.labels}>
        <span>{he ? "נכס" : ar ? "الأصل" : "Asset"}</span>
        <span>{he ? "מחיר" : ar ? "السعر" : "Price"}</span>
        <span>{reference ? (he ? "יומי" : ar ? "يومي" : "Daily") : (he ? "24 שעות" : ar ? "٢٤ ساعة" : "24h")}</span>
      </div>
      {rows.map(q => <Instrument context={context} delayed={delayed} key={q.source+q.symbol} q={q} now={now} ar={ar} he={he}/>)}
      <p className={s.note}>{reference
        ? (he ? "שינויים יומיים מחושבים ביחס לתצפית הזמינה הקודמת. שערי הייחוס עשויים להתעכב." : ar ? "التغير اليومي مقارنة بآخر قراءة متاحة قبل التاريخ المعروض. قد تتأخر الأسعار المرجعية." : "Daily changes use the previous available observation. Reference prices can lag.")
        : (he ? "השינוי ב־24 שעות מגיע מכל בורסה. מקף מציין שאין נתוני שינוי." : ar ? "التغير خلال ٢٤ ساعة حسب المنصة. تعني الشرطة أن التغير غير متاح." : "24h changes come from each exchange. A dash means no change data is available.")}</p>
    </>}
  </section>;
}
