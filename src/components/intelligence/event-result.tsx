import { ArrowDownRight, ArrowUpRight, ArrowLeftRight, CircleHelp, Minus } from "lucide-react";
import type { BriefItem } from "@/lib/intelligence/brief";
import type { IntelEvent } from "@/lib/intelligence/types";
import { canBenchmark } from "../../lib/intelligence/observed";
import s from "./event-result.module.css";

type Measured = {asset:string; percent:number; seconds?:number; daily?:boolean};
function measured(item:BriefItem | IntelEvent):Measured|undefined {
  if(item.status!=="confirmed")return;
  if("topic" in item){
    const venue=item.source==="Binance spot"||(item.source==="Gold API"&&item.symbol==="XAU");
    if(venue&&item.topic==="price"&&item.symbol&&item.value!=null&&Number.isFinite(item.value))
      return {asset:item.symbol,percent:item.value,seconds:item.seconds};
    return;
  }
  // These are exact templates produced by our market adapters. Never interpret
  // a quote embedded in a publisher's headline as an observed price change.
  if(item.kind!=="measurement"||item.category!=="price")return;
  const move=item.headline.match(/^([A-Z0-9]+)\/(?:USDT|USD) price (up|down) (\d+(?:\.\d+)?)% in (\d+)s$/);
  const daily=item.headline.match(/^(.{1,20}) daily reference (up|down) (\d+(?:\.\d+)?)% on \d{4}-\d\d-\d\d$/);
  if(move&&!((item.source==="Binance spot"&&item.headline.includes("/USDT "))||
      (item.source==="Gold API"&&item.headline.startsWith("XAU/USD "))))return;
  if(daily&&!((item.source==="FRED daily"&&/^(?:S&P 500|WTI|Nasdaq)$/.test(daily[1]))||
      (item.source==="Frankfurter daily"&&/^(?:DXY proxy|USD\/(?:EUR|GBP|SEK|JPY|CAD|CHF|CNY|ILS|RON|AUD))$/.test(daily[1]))))return;
  const match=move||daily;
  if(!match||item.assets[0]!==match[1]||!Number.isFinite(+match[3]))return;
  return {asset:match[1],percent:(match[2]==="up"?1:-1)*Number(match[3]),seconds:move?Number(move[4]):undefined,daily:!!daily};
}

function signed(value:number){
  if(value!==0&&Math.abs(value)<.001)return value<0?"−<0.001%":"+<0.001%";
  return value.toLocaleString("en-US",{signDisplay:"exceptZero",maximumFractionDigits:3})+"%";
}
function span(seconds:number,ar:boolean){
  const min=Math.floor(seconds/60),sec=seconds%60;
  if(ar)return [min&&min+" د",sec&&sec+" ث"].filter(Boolean).join(" ");
  return [min&&min+"m",sec&&sec+"s"].filter(Boolean).join(" ");
}
export function EventResult({item,ar=false,he=false}:{item:BriefItem|IntelEvent;ar?:boolean;he?:boolean}) {
  const change=measured(item);
  const btc="topic" in item?item.reaction:item.observation;
  // The benchmark is a separate observation. It can never confirm a rumor
  // or stand in for the affected asset's own price.
  const unconfirmed=item.status==="unconfirmed";
  const eligible="topic" in item?!unconfirmed&&item.topic!=="social":canBenchmark(item);
  const benchmark=eligible&&btc&&Number.isFinite(btc.percent)&&btc.seconds>=300&&btc.seconds<=330 ? btc : undefined;
  const point=change??(benchmark?{...benchmark,asset:"BTC"}:undefined);
  const mixed=!unconfirmed&&item.direction==="mixed";
  const positive=point&&point.percent>0, negative=point&&point.percent<0;
  const tone=positive?"positive":negative?"negative":point?"flat":mixed?"mixed":"unknown";
  const Icon=positive?ArrowUpRight:negative?ArrowDownRight:point?Minus:mixed?ArrowLeftRight:CircleHelp;
  const label=he?(unconfirmed?"לא מאומת":positive?"עלייה":negative?"ירידה":point?"ללא שינוי":mixed?"השפעה מעורבת אפשרית":"ההשפעה אינה ברורה"):unconfirmed?(ar?"غير مؤكد":"Unconfirmed"):
    positive?(ar?"ارتفاع":"Up"):negative?(ar?"انخفاض":"Down"):point?(ar?"دون تغيير":"Unchanged"):
    mixed?(ar?"تأثير محتمل متباين":"Mixed implications"):(ar?"الأثر غير واضح":"Effect unclear");
  return <span className={s.result} data-outcome={tone}>
    <span className={s.key}>{he?"תוצאה":ar?"النتيجة":"Result"}</span>
    <strong><Icon size={15} aria-hidden/>{label}{point&&<> <bdi dir="ltr">{point.asset} {signed(point.percent)}</bdi></>}</strong>
    <span className={s.note}>{point?
      <>{change?.daily?(he?"נתון יומי":ar?"قراءة يومية":"Daily reference"):point.seconds?(he?point.seconds+" שניות":span(point.seconds,ar)):""}
        {!change&&(he?" לאחר הזיהוי · להשוואה בלבד":ar?" بعد الرصد · للمقارنة فقط":" after detection · benchmark")}</>:
      (he?"אין תנועת מחיר מאומתת":ar?"لا توجد حركة سعر موثقة":"No verified price move")}</span>
  </span>;
}
