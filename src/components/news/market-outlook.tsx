import type { ContextBoard } from "@/lib/intelligence/member-board";
import type { Quote } from "@/lib/intelligence/types";
import { staleQuote } from "@/lib/intelligence/news-policy";
import s from "./member-markets.module.css";

// Official headlines have no trusted symbol field in the member projection.
// Prefer an explicit instrument mention to a generic macro announcement.
const assetTerms=new Map<string,RegExp>([
  ["BTC",/\b(?:bitcoin|btc)\b/i],["ETH",/\b(?:ethereum|ether|eth)\b/i],
  ["SOL",/\bsolana\b/i],["XRP",/\bxrp\b/i],["USDC",/\busdc\b/i],["USDT",/\busdt\b/i],
  ["XAU",/\b(?:gold|xau)\b/i],["WTI",/\b(?:crude oil|wti)\b/i],
  ["S&P 500",/\bs&p\s*500\b/i],["Nasdaq",/\bnasdaq composite\b/i],["DXY proxy",/\b(?:us dollar|dollar index)\b/i],
]);
const currencies: Record<string,string> = { US:"USD", GB:"GBP", JP:"JPY", AU:"AUD", "Euro area":"EUR" };

export function MarketOutlook({q, now, ar, he, context, delayed}: {
  q:Quote; now:number; ar:boolean; he:boolean; context?:ContextBoard; delayed:boolean;
}) {
  const t=(en:string,arabic:string,hebrew:string)=>he?hebrew:ar?arabic:en;
  if (!now || delayed || staleQuote(q,now))
    return <p>{t("Analysis paused until prices refresh.","التحليل متوقف حتى تحديث الأسعار.","הניתוח מושהה עד לעדכון המחירים.")}</p>;
  const pct=q.changePct;
  const prior=typeof pct==="number"&&Number.isFinite(pct)&&pct > -100?q.price/(1+pct/100):null;
  const comparison=prior && Number.isFinite(prior) && prior>0 ? prior.toLocaleString("en-US",{maximumSignificantDigits:7}) : null;
  const fx=q.symbol.startsWith("USD/");
  const base=q.symbol.split("-")[0];
  const crypto=q.currency==="USDT" || base==="USDC" || base==="USDT";
  const evidence=context&&!context.delayed?context:undefined;
  const releases=evidence?.releases.filter(i=>i.status==="confirmed"&&i.confidence==="high"&&
    Date.parse(i.publishedAt)<=now&&Date.parse(i.publishedAt)>now-86_400_000);
  const release=releases?.find(i=>i.symbol===base || assetTerms.get(base)?.test(i.title)) ??
    releases?.find(i=>i.topic==="rates" || i.topic==="economy" || (crypto&&i.topic==="crypto"));
  const next=evidence?.agenda.find(e=>e.major&&Date.parse(e.at)>now&&
    (e.country==="US" || (fx&&currencies[e.country]===q.currency)));
  const trend=!comparison?t("No comparison available","المقارنة غير متاحة","אין נתון להשוואה"):
    pct!>0?t("Positive momentum","زخم إيجابي","תנופה חיובית"):
    pct!<0?t("Negative momentum","زخم سلبي","תנופה שלילית"):t("Flat","دون تغيير","ללא שינוי");
  return <section className={s.outlook}>
    <h4>{t("Automated interpretation","قراءة آلية","פרשנות אוטומטית")} · {trend}</h4>
    {comparison && <p>{t("Approximate comparison price","سعر المقارنة التقريبي","מחיר משוער להשוואה")} <bdi dir="ltr">{comparison} {q.currency}</bdi>
      {" · "}{q.at.length===10?t("previous observation","القراءة السابقة","תצפית קודמת"):t("24 hours ago","قبل 24 ساعة","לפני 24 שעות")}</p>}
    {release && <p>{t("Recent release","إعلان حديث","הודעה אחרונה")} · <bdi>{release.source}</bdi>{" "}
      <time dateTime={release.publishedAt}>{new Date(release.publishedAt).toLocaleString(he?"he":ar?"ar":"en-GB",{dateStyle:"short",timeStyle:"short"})}</time>{" "}
      <a dir="auto" href={release.url} target="_blank" rel="noopener noreferrer">{release.title}</a></p>}
    {next && <p>{t("Next major event","الحدث المهم التالي","האירוע המרכזי הבא")} · <time dateTime={next.at}>{new Date(next.at).toLocaleString(he?"he":ar?"ar":"en-GB",{dateStyle:"short",timeStyle:"short"})}</time>{" "}
      <a dir="auto" href={next.url} target="_blank" rel="noopener noreferrer">{next.title}</a></p>}
    {!evidence && <p>{t("News and calendar context unavailable.","سياق الأخبار والتقويم غير متاح.","מידע מהחדשות ומלוח האירועים אינו זמין.")}</p>}
    {comparison&&<>
      <p className={s.up}>{t("Bullish case · Sustained trading above the comparison price would support an upward trend.","سيناريو صاعد · استمرار التداول فوق سعر المقارنة قد يدعم الاتجاه الصاعد.","תרחיש חיובי · מסחר ממושך מעל מחיר ההשוואה עשוי לתמוך במגמת עלייה.")}</p>
      <p className={s.down}>{t("Bearish case · Sustained trading below it would suggest continued selling pressure.","سيناريو هابط · البقاء دون سعر المقارنة قد يشير إلى ضغط بيع.","תרחיש שלילי · מסחר ממושך מתחת למחיר ההשוואה עשוי להעיד על לחץ מכירה.")}</p>
    </>}
    <p>{crypto?t("Thin liquidity or forced selling can amplify a move.","ضعف السيولة أو البيع القسري قد يضخّم الحركة.","נזילות נמוכה או מכירות כפויות עלולות להחריף את התנועה."):
      fx?t("Changes in relative interest rates can reverse currency moves.","تغير فروق الفائدة قد يعكس اتجاه العملات.","שינוי בפערי הריבית עשוי להפוך את כיוון המטבע."):
      t("Changes in yields or inflation expectations can reverse a move.","تغير العوائد أو توقعات التضخم قد يعكس الحركة.","שינוי בתשואות או בציפיות האינפלציה עשוי להפוך את המגמה.")}{" "}
      {t("Timing alone cannot establish cause.","التوقيت وحده لا يثبت السبب.","התזמון לבדו אינו מוכיח קשר סיבתי.")}</p>
  </section>;
}
