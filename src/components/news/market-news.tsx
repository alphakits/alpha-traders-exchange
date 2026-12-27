"use client";

import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import {
  Activity, ArrowDown, ArrowUp, ArrowUpRight, BarChart3, CalendarDays, ChevronDown, Clock3, Globe2, Landmark,
  ChevronLeft, ChevronRight, CircleCheck, Flame, MessageCircle, Search, X, TrendingDown, TrendingUp,
  LockKeyhole, Newspaper, RefreshCw, ShieldCheck, Waves, Zap,
} from "lucide-react";
import type { BriefItem, BriefTopic } from "@/lib/intelligence/brief";
import { newsClockOffset } from "@/lib/intelligence/news-clock";
import { hebrew, hebrewHeadline, marketLabel, pegHeadline, type Language } from "./story-language";
import { BREAKING_WINDOW, isCurrentAlert, localDay, hasPlaceholderTime } from "@/lib/intelligence/news-policy";
import type { Board } from "@/lib/intelligence/member-board";
import { EventResult } from "../intelligence/event-result";
import { HighImpactTicker } from "./high-impact-ticker";
import { MemberMarkets } from "./member-markets";
import { MemberCalendar } from "./member-calendar";
import s from "./market-news.module.css";

type Locale="en"|"ar";
type Section="all"|"crypto"|"world"|"chain"|"liquidation"|"social";
type View="week"|"markets"|"calendar"|"usd";
const labels:Record<BriefTopic,[string,string,string,string]>={
  social:["Social","منصات التواصل","A public post can move expectations quickly. Check the original post and wait for independent confirmation.","قد يغيّر المنشور التوقعات بسرعة. راجع المنشور الأصلي وانتظر تأكيداً مستقلاً."],
  world:["World","العالم","Global developments can affect trade, energy prices and demand for safer assets.","قد تؤثر التطورات العالمية على التجارة وأسعار الطاقة والطلب على الأصول الآمنة."],
  crypto:["Crypto","العملات الرقمية","Crypto developments can affect liquidity, adoption and demand across exchanges.","قد تتغيّر السيولة وحجم الطلب على العملات الرقمية بين المنصات."],
  whale:["Large transfer","تحويل كبير","A large transfer can shift liquidity. Its destination alone does not establish a purchase or sale.","قد تتغيّر السيولة بعد تحويل كبير. الوجهة وحدها لا تؤكد حدوث شراء أو بيع."],
  flows:["Exchange flow","تدفقات المنصات","An address label suggests a link to an exchange. An internal transfer is also possible.","يرجح أن يكون العنوان مرتبطاً بمنصة. وقد تكون الحركة تحويلاً داخلياً."],
  supply:["Token supply","معروض العملات","Minting or burning changes a token’s supply on this chain. Issuers can also move supply between networks.","يغيّر السك أو الحرق المعروض على هذه الشبكة. وقد ينقل المصدر عملات بين الشبكات."],
  volume:["Trading activity","حجم التداول","A jump in trading can make prices move faster. Volume alone does not tell us which way.","قد تتسارع حركة السعر عند زيادة التداول. حجم التداول وحده لا يحدد الاتجاه."],
  price:["Price move","حركة السعر","A sharp move on one exchange can be temporary. Other exchanges may show different prices.","قد تكون الحركة السريعة مؤقتة وقد تختلف الأسعار بين المنصات."],
  derivatives:["Futures","العقود الآجلة","Changes in the cost or size of leveraged positions can amplify price swings.","تغيّر تكلفة المراكز ذات الرافعة المالية أو حجمها قد يزيد تقلب الأسعار."],
  peg:["Stablecoins","العملات المستقرة","A price away from one dollar can affect the value of collateral. This observation covers one exchange.","قد يؤثر الابتعاد عن الدولار في قيمة الضمانات. هذه القراءة من منصة واحدة."],
  liquidation:["Liquidation","تصفية","The exchange closed a leveraged position. Its estimated value is different from the trader’s loss. Forced orders can amplify price swings.","أغلقت المنصة مركزاً برافعة مالية. المبلغ تقدير لقيمة المركز وقد يختلف عن الخسارة. يمكن أن تزيد التصفية تقلب السعر."],
  rates:["Interest rates","أسعار الفائدة","Expectations for borrowing costs can move currencies, stocks and crypto.","قد تؤثر توقعات تكلفة الاقتراض في العملات والأسهم والعملات الرقمية."],
  economy:["Economy","الاقتصاد","New data can change expectations for growth and the next interest rate decision.","قد تغيّر البيانات الجديدة توقعات النمو وقرار الفائدة المقبل."],
  politics:["World","العالم","Policy changes can affect trade costs, energy prices and demand for safer assets.","قد تؤثر تغيّرات السياسة في تكلفة التجارة وأسعار الطاقة والطلب على الأصول الآمنة."],
  regulation:["Regulation","التنظيم","A rule or enforcement decision can change which services investors can use.","قد يغيّر القرار التنظيمي الخدمات المتاحة للمستثمرين."],
  security:["Security","الأمان","An interruption can limit access to funds or make trading harder.","قد يصعّب التوقف الوصول إلى الأموال أو التداول."],
};
const publisherTopics=new Set<BriefTopic>(["rates","economy","politics","regulation","security","world","crypto"]);
const cryptoTopics=new Set<BriefTopic>(["price","volume","derivatives","liquidation","peg","crypto","supply","whale","flows"]);
const impact={critical:["Critical","حرج"],high:["High","مرتفع"],moderate:["Moderate","متوسط"],"early-signal":["Early signal","إشارة مبكرة"]};
const outlook={bullish:["Potentially bullish","صعود محتمل"],bearish:["Potentially bearish","هبوط محتمل"],
  mixed:["Mixed outlook","توقعات متباينة"],neutral:["Neutral outlook","توقعات محايدة"]};
const trust={high:["High","عالية"],medium:["Medium","متوسطة"],low:["Low","منخفضة"]};
function plainHeadline(item:BriefItem,ar:boolean){
  if(item.topic==="peg")return pegHeadline(item,ar?"ar":"en");
  const symbol=item.symbol;
  if(item.topic==="volume")return ar?`بلغ حجم تداول ${symbol} في دقيقة ${item.value} ضعف المتوسط`:
    `${symbol} trading volume reached ${item.value}× its recent average`;
  if(item.topic==="price"&&item.value!=null){
    const percent=Math.abs(item.value)+"%";
    return ar?`${item.value>0?"ارتفع":"انخفض"} ${symbol} بنسبة ${percent} خلال ${item.seconds} ثانية`:
      `${symbol} ${item.value>0?"rose":"fell"} ${percent} in ${item.seconds} seconds`;
  }
  if(item.topic==="liquidation"&&item.value!=null){
    const amount=item.value.toLocaleString("en-US",{maximumFractionDigits:0});
    return ar?`تصفية مركز ${item.side==="long"?"شراء":"بيع"} على ${symbol} بنحو ${amount} USDT`:
      `Bybit closed a ${item.side} position in ${symbol} worth about ${amount} USDT`;
  }
  return item.title;
}

function Story({item,ar,he=false,lead,expanded}:{item:BriefItem;ar:boolean;he?:boolean;lead:boolean;expanded?:boolean}){
  const lang = he ? "he" : ar ? "ar" : "en";
  const dayOnly=hasPlaceholderTime(item.source,item.publishedAt);
  const dayLabel=he?"תאריך בלבד":ar?"التاريخ فقط":"Date only";
  const why=item.source==="Gold API"&&item.symbol==="XAU"?
    (he?"זהו שינוי במחיר הזהב בדולרים לאונקיה. המחיר בפועל עשוי להשתנות בין ספקים.":
      ar?"هذه حركة سعر أونصة الذهب بالدولار. قد تختلف الأسعار بين مزوّدي البيانات.":
      "This move measures gold in US dollars per ounce. Other providers may quote different prices."):
    he?hebrew[item.topic][1]:labels[item.topic][ar?3:2];
  const words=labels[item.topic];
  const title=he?hebrewHeadline(item):plainHeadline(item,ar);
  const n=ar?1:0;
  const movement=item.topic==="price"?item.value:undefined;
  const tone=movement?movement>0?"bullish":"bearish":undefined;
  const Icon=tone==="bullish"?TrendingUp:tone==="bearish"?TrendingDown:item.topic==="social"?MessageCircle:item.topic==="liquidation"?Zap:item.topic==="volume"?BarChart3:
    cryptoTopics.has(item.topic)&&item.source!=="Gold API"?Waves:(item.topic==="politics"||item.topic==="world")?Globe2:item.topic==="security"?ShieldCheck:Landmark;
  return <article className={s.story} data-lead={lead} data-impact={item.severity}>
    <details open={expanded}>
      <summary>
        <span className={s.meta}>
          <span className={s.topic} data-tone={tone}><Icon size={16} aria-hidden/>{he?hebrew[item.topic][0]:words[n]}</span>
          <span className={s.urgent}>{["critical","high"].includes(item.severity)&&<Flame size={13} aria-hidden/>}{he?{critical:"קריטי",high:"גבוה",moderate:"בינוני","early-signal":"איתות מוקדם"}[item.severity]:impact[item.severity][n]}</span>
          <time dateTime={dayOnly?item.publishedAt.slice(0,10):item.publishedAt}>{dayOnly?dayLabel:new Date(item.publishedAt).toLocaleTimeString(he?"he":ar?"ar":"en-GB",{hour:"2-digit",minute:"2-digit",second:"2-digit"})}</time>
        </span>
        <span className={s.headline} data-tone={tone} dir="auto">{title}</span>
        <span className={s.evidence}>
          {item.status==="developing"?<span className={s.pending}>{he?"מתפתח":ar?"قيد المتابعة":"Developing"}</span>:
           item.status==="confirmed"?<span><CircleCheck size={13} aria-hidden/>{he?"מאומת":ar?"مؤكد":"Confirmed"}</span>:<span className={s.pending}>{he?"לא מאומת":ar?"غير مؤكد":"Unconfirmed"}</span>}
          <bdi>{marketLabel(item,lang)}</bdi>
          {item.direction&&item.direction!=="neutral"&&<span data-tone={item.direction}>
            {item.direction==="bullish"?<ArrowUp size={14} aria-hidden/>:item.direction==="bearish"?<ArrowDown size={14} aria-hidden/>:<Activity size={14} aria-hidden/>}
            {he?{bullish:"נטייה לעלייה",bearish:"נטייה לירידה",mixed:"מגמה מעורבת"}[item.direction]:outlook[item.direction][n]}</span>}
        </span>
        {lead&&<span className={s.context}>{item.topic==="volume"?
          (he?"ההשוואה היא לממוצע חמש הדקות הקודמות ב־Binance.":ar?"المقارنة بين دقيقة واحدة ومتوسط الدقائق الخمس السابقة على منصة باينانس.":"One minute on Binance compared with the average of the previous five minutes."):
          why}</span>}
        {item.status!=="unconfirmed"&&(item.reaction||item.topic==="price")&&<EventResult item={item} ar={ar} he={he}/>}
        <span className={s.credit}><bdi>{item.source}</bdi>
          <span><span className={s.open}>{he?"פרטים":ar?"التفاصيل":"Details"}</span><span className={s.close}>{he?"סגירה":ar?"إغلاق":"Close"}</span><ChevronDown size={16} aria-hidden/></span>
        </span>
      </summary>
      <div className={s.more}>
        {(!lead||item.topic==="volume")&&<><h3>{he?"למה זה חשוב?":ar?"لماذا يهم؟":"Why it matters"}</h3><p>{why}</p></>}
        {item.score!=null&&<p className={s.score}>{he?"הערכת השפעה אוטומטית":ar?"تقدير آلي للتأثير":"Model estimate of impact"} <bdi>{item.score}/100</bdi>
          {item.confidence&&<> · {he?"רמת ביטחון":ar?"الثقة":"Confidence"} {he?{high:"גבוהה",medium:"בינונית",low:"נמוכה"}[item.confidence]:trust[item.confidence][n]}</>}</p>}
        {item.direction==="neutral"&&<p>{he?"תחזית ניטרלית":outlook.neutral[n]}</p>}
        {item.status!=="unconfirmed"&&item.reaction&&<p>
          <strong data-tone={item.reaction.percent>0?"bullish":item.reaction.percent<0?"bearish":undefined}>
            <bdi>BTC/USDT {item.reaction.percent>0?"+":""}{item.reaction.percent}%</bdi>
          </strong> {he?`ב־Binance בתוך ${item.reaction.seconds} שניות מהזיהוי. התזמון לבדו אינו מוכיח קשר סיבתי.`:ar?`على باينانس خلال ${item.reaction.seconds} ثانية بعد الرصد. التوقيت وحده لا يثبت السبب.`:
            `on Binance over ${item.reaction.seconds}s after detection. Timing alone does not establish cause.`}</p>}
        {title!==item.title&&<p dir="auto">{item.title}</p>}
        <p><Clock3 size={14} aria-hidden/> {dayOnly?item.publishedAt.slice(0,10)+" · "+dayLabel:new Date(item.publishedAt).toLocaleString(lang,{dateStyle:"medium",timeStyle:"long"})}</p>
        <a href={item.url} target="_blank" rel="noopener noreferrer">{he?"למקור":ar?"فتح المصدر":"Open source"} <ArrowUpRight size={16} aria-hidden/></a>
      </div>
    </details>
  </article>;
}

function useBoard(url:string,revision:number,deny:(locked:boolean)=>void,sync?:(offset:number)=>void) {
  const [snapshot,setSnapshot]=useState<{url:string;data:Board;at:number;changes:Map<string,number>}>();
  const [status,setStatus]=useState<"loading"|"ok"|"offline"|"locked">("loading");
  const [busy,setBusy]=useState(false);
  const lockedOut=status==="locked";
  // Manual refresh rebuilds the effect. Keep its outstanding server deadline.
  const cooldowns=useRef(new Map<string,number>());
  useEffect(()=>{
    if(lockedOut)return;
    let timer:ReturnType<typeof setTimeout>;
    let active:AbortController|undefined;
    let locked=false;
    let nextAt=0;
    // Different views can be throttled simultaneously. Group private searches
    // for the same selection without retaining their text in the retry map.
    const params=new URLSearchParams(url.split("?")[1]);
    if(params.has("q"))params.set("q","");
    const key=params.toString();
    const deadlines=cooldowns.current;
    for(const [k,until] of deadlines)if(until<=Date.now())deadlines.delete(k);
    let retryAt=deadlines.get(key)??0;
    if(retryAt)setStatus("offline");
    let lastStarted=-Infinity, consecutiveTimeouts=0;
    const stories=url.includes("view=week")||url.includes("view=breaking");
    const cancel=()=>{clearTimeout(timer);active?.abort();active=undefined;};
    const lock=()=>{locked=true;deny(true);cancel();setSnapshot(undefined);setStatus("locked");setBusy(false);};
    async function read(){
      if(locked||document.hidden||active||!url)return;
      clearTimeout(timer);
      lastStarted=Date.now();
      const request=new AbortController();
      active=request;
      setBusy(true);
      let wait=url.includes("view=context")?90_000:url.includes("view=ticker")?30_000:url.includes("view=calendar")?60_000:url.includes("view=markets")?15_000:20_000;
      const timeout=setTimeout(()=>request.abort(),12_000);
      try{
        const res=await fetch(url,{cache:"no-store",credentials:"same-origin",signal:request.signal});
        if(active!==request)return;
        if(res.status===401||res.status===403||res.status===404){lock();return;}
        if(!res.ok){
          consecutiveTimeouts=0;
          const header=res.headers.get("retry-after")?.trim()??"";
          const at=Date.now();
          const delay=/^[0-9]+$/.test(header)?Number(header)*1000:
            /^[A-Za-z]{3}, /.test(header)?Date.parse(header)-at:NaN;
          wait=Number.isFinite(delay)&&delay>0?Math.max(1000,Math.min(86_400_000,delay)):30_000;
          retryAt=at+wait;
          deadlines.delete(key);
          if(deadlines.size>=24)deadlines.delete(deadlines.keys().next().value!);
          deadlines.set(key,retryAt);
          setStatus("offline");
          return;
        }
        // Keep retry and snapshot deadlines on the device clock. Convert
        // publisher instants using this response's own delivery time.
        const delivered=res.headers?.get("X-Alpha-News-Time")??"";
        const offset=newsClockOffset(delivered,Date.now());
        const data:Board=await res.json();
        if(active!==request)return;
        if(typeof data?.delayed!=="boolean"||!(url.includes("view=context")?"releases" in data&&Array.isArray(data.releases)&&Array.isArray(data.agenda):
          url.includes("view=ticker")?"highlights" in data&&Array.isArray(data.highlights):
          url.includes("view=markets")?"quotes" in data&&Array.isArray(data.quotes):
          url.includes("view=calendar")?"calendar" in data&&Array.isArray(data.calendar):"stories" in data&&Array.isArray(data.stories)))throw Error();
        // Headers alone do not mean the body arrived before the deadline.
        consecutiveTimeouts=0;
        const at=Date.now();
        if(delivered){sync?.(offset);}
        deadlines.delete(key);
        // Keep visible stories on a 20s cadence without overlapping slow reads.
        if(stories)wait=Math.max(8_000,20_000-Math.max(0,at-lastStarted));
        setSnapshot(prev=>{
          const changes=new Map<string,number>();
          if(prev?.url===url&&"stories" in prev.data&&"stories" in data&&!data.delayed&&!prev.data.delayed&&
              !params.has("cursor")&&at-prev.at<60_000){
            const known=new Map(prev.data.stories.map(item=>[item.id,item]));
            for(const item of data.stories){
              if(hasPlaceholderTime(item.source,item.publishedAt))continue;
              const old=known.get(item.id);
              const published=Date.parse(item.publishedAt)-offset;
              if(!old){
                // First appearance may be an old article, an import or a page shift.
                if(!item.lateArrival&&published>=prev.at-10_000&&published<=at&&at-published<60_000)
                  changes.set(item.id,published);
              }else if(item.status!==old.status||item.score!==old.score||item.title!==old.title||
                item.reaction?.percent!==old.reaction?.percent)changes.set(item.id,at);
              else if(at-(prev.changes.get(item.id)??0)<60_000&&prev.changes.has(item.id))
                changes.set(item.id,prev.changes.get(item.id)!);
            }
          }
          return {data,url,at,changes};
        });setStatus("ok");
      }catch{
        if(active===request){
          setStatus("offline");
          // Keep the first timed-out feed on cadence, then back off.
          wait=stories&&request.signal.aborted&&++consecutiveTimeouts===1?
            Math.max(8000,20000-Math.max(0,Date.now()-lastStarted)):Math.max(wait,30_000);
        }
      }
      finally{
        clearTimeout(timeout);
        if(active===request){
          active=undefined;setBusy(false);
          nextAt=Date.now()+wait;
          timer=setTimeout(read,wait);
        }
      }
    }
    // A restore can fire visibility, pageshow, online and focus in one burst.
    // Keep an active request and respect the server's retry window.
    const resume=()=>{
      if(document.hidden){cancel();setBusy(false);return;}
      if(!url||locked||active)return;
      clearTimeout(timer);
      const delay=Math.max(retryAt,lastStarted+2_000)-Date.now();
      if(delay>0)timer=setTimeout(read,delay);
      else void read();
    };
    const focus=()=>{if(!document.hidden&&Date.now()>=nextAt)resume();};
    const restore=(event:PageTransitionEvent)=>{if(event.persisted)resume();};
    const hide=()=>{cancel();setSnapshot(undefined);setStatus("loading");};
    window.addEventListener("alpha-auth-signed-out",lock);
    window.addEventListener("online",resume);
    window.addEventListener("pagehide",hide);
    window.addEventListener("pageshow",restore);
    window.addEventListener("focus",focus);
    document.addEventListener("visibilitychange",resume);
    resume();
    return ()=>{
      cancel();
      window.removeEventListener("alpha-auth-signed-out",lock);
      window.removeEventListener("online",resume);
      window.removeEventListener("pagehide",hide);
      window.removeEventListener("pageshow",restore);
      window.removeEventListener("focus",focus);
      document.removeEventListener("visibilitychange",resume);
    };
  },[url,revision,lockedOut,deny,sync]);
  return {status,busy,snapshot:snapshot?.url===url?snapshot:undefined};
}

// Device-local boundaries also handle daylight saving transitions.
export function newsWeek(now:number,previous:boolean){
  const local=new Date(now);
  const monday=local.getDate()-(local.getDay()+6)%7-(previous?7:0);
  return Array.from({length:8},(_,i)=>new Date(local.getFullYear(),local.getMonth(),monday+i).getTime());
}

export function NewsHub({locale,calendarFirst=false,ownerHref,children,showTicker=false,staging=false}:{
  locale:Locale;calendarFirst?:boolean;ownerHref?:string;children:ReactNode;showTicker?:boolean;staging?:boolean;
}){
  const [language,setLanguage]=useState<Language>(locale);
  const ar=language==="ar";
  const he=language==="he";
  const [period,setPeriod]=useState<"today"|"breaking"|"archive">("today");
  const [view,setView]=useState<View>(calendarFirst?"usd":"week");
  const [usd,setUsd]=useState(calendarFirst);
  const [section,setSection]=useState<Section>("all");
  const [previous,setPrevious]=useState(false);
  const [day,setDay]=useState<number>();
  const [high,setHigh]=useState(false);
  const [searching,setSearching]=useState(false);
  const [draft,setDraft]=useState("");
  const [query,setQuery]=useState("");
  const [paging,setPaging]=useState({key:"",cursor:"",maximum:8});
  const [revision,setRevision]=useState(0);
  const [deviceNow,setNow]=useState<number>();
  // Keep the last correction when a day or view change replaces the snapshot.
  // Local calendar arithmetic still uses the reader's time zone.
  const [offset,setOffset]=useState(0);
  const now=deviceNow===undefined?undefined:deviceNow+offset;
  useEffect(()=>{
    const update=()=>{if(!document.hidden)setNow(Date.now());};
    update();
    const timer=setInterval(update,30_000);
    document.addEventListener("visibilitychange",update);
    window.addEventListener("focus",update);
    return ()=>{clearInterval(timer);document.removeEventListener("visibilitychange",update);window.removeEventListener("focus",update)};
  },[]);
  const days=now?newsWeek(now,previous):[];
  const selected=day!==undefined&&days.slice(0,7).includes(day)?day:undefined;
  const breaking=view==="week"&&period==="breaking";
  const archive=view==="week"&&period==="archive";
  const [start,end]=archive?[selected??days[0],days[selected===undefined?7:days.indexOf(selected)+1]]:localDay(now??0);
  const params=new URLSearchParams({view:breaking?"breaking":view});
  if(view==="week"&&!breaking){
    if(!archive)params.set("today","1");
    params.set("start",String(start));params.set("end",String(end));
    if(high)params.set("high","1");
    if(section!=="all")params.set("topic",section);
    if(query)params.set("q",query);
  }
  const key=params.toString();
  // Invalidate the history cursor on any filter or week change, even if a
  // reader later comes back to the same selection.
  if(paging.key!==key)setPaging({key,cursor:"",maximum:8});
  const {cursor,maximum}=paging.key===key?paging:{cursor:"",maximum:8};
  if(cursor)params.set("cursor",cursor);
  const url=view==="usd"||!now?"":"/api/news/market?"+params;
  const [revoked,setRevoked]=useState(false);
  const {status,busy,snapshot}=useBoard(revoked?"":url,revision,setRevoked,setOffset);
  // Archive highlights are secondary. Avoid an extra database read on the main feed.
  const ticker=useBoard(showTicker&&archive&&!revoked&&!!snapshot?"/api/news/market?view=ticker":"",0,setRevoked);
  const tickerData=ticker.snapshot?.data;
  const context=useBoard(view==="markets"&&!!snapshot&&!revoked?"/api/news/market?view=context":"",0,setRevoked);
  const evidence=context.status==="ok"?context.snapshot?.data:undefined;
  const data=snapshot?.data;
  const week=data&&"stories" in data?data:undefined;
  const clock=Math.max(deviceNow??0,snapshot?.at??0);
  const fresh=!!snapshot&&!!week&&status==="ok"&&!week.delayed&&clock<snapshot.at+60_000;
  const available=breaking
    ? fresh ? week?.stories.filter(i=>isCurrentAlert(i,clock+offset))??[] : []
    : week?.stories??[];
  // Expire at source time + the policy window, even while the next read is pending.
  let deadline=breaking?Math.min(...available.map(i=>Date.parse(i.publishedAt)+BREAKING_WINDOW-offset))
    :view==="week"&&!archive&&now?end-offset:Infinity;
  if(fresh&&snapshot){
    deadline=Math.min(deadline,snapshot.at+60_000);
    for(const changed of snapshot.changes.values()){
      if(changed+60_000>clock)deadline=Math.min(deadline,changed+60_000);
    }
  }
  useEffect(()=>{
    if(!Number.isFinite(deadline))return;
    const expiry=setTimeout(()=>{if(!document.hidden)setNow(Date.now());},Math.max(0,deadline-Date.now()));
    return ()=>clearTimeout(expiry);
  },[deadline]);
  // Keep the first three current stories in place. Reserve up to two
  // visible slots for late arrivals on the front page of Today only.
  const today=view==="week"&&!archive&&!breaking&&!cursor;
  const arrivals=today&&fresh?week?.arrivals??[]:[];
  const late=today&&fresh?available.slice(3).filter(i=>i.lateArrival).slice(0,2):[];
  // A burst of transfers can fill the first screen before a publisher's
  // report arrives. Count the first three towards two recent publisher slots.
  const candidates=today&&fresh&&section==="all"&&!high&&!query
    ? Array.from(new Map([...(week?.reports??[]),...available].map(item=>[item.id,item])).values()) : [];
  const reports=candidates.filter(item=>{
    // Placement alone gets a minute for the server cache, poll and
    // transfer to cross the five-minute boundary. Badges use source time.
    const age=clock+offset-Date.parse(item.publishedAt);
    return !item.lateArrival&&publisherTopics.has(item.topic)&&
      (item.status==="confirmed"||item.status==="developing")&&
      !hasPlaceholderTime(item.source,item.publishedAt)&&age>=0&&age<=6*60_000;
  }).sort((a,b)=>Date.parse(b.publishedAt)-Date.parse(a.publishedAt))
    .slice(0,2).filter(item=>!available.slice(0,3).includes(item));
  const reserved=[...late,...reports];
  const ordered=reserved.length?[...available.slice(0,3),...reserved,...available.slice(3).filter(i=>!reserved.includes(i))]:available;
  const items=ordered.slice(0,maximum);
  const fmt=(stamp:number,options:Intl.DateTimeFormatOptions)=>new Date(stamp).toLocaleDateString(he?"he":ar?"ar":"en-GB",options);
  const short=(stamp:number)=>fmt(stamp,{month:"short",day:"numeric"});
  const full=(stamp:number)=>fmt(stamp,{weekday:"long",month:"short",day:"numeric"});
  const filters=he?{all:"הכול",crypto:"קריפטו",world:"בעולם",social:"רשתות",chain:"בלוקצ׳יין",liquidation:"חיסולים"}:{all:ar?"الكل":"All",crypto:ar?"العملات الرقمية":"Crypto",world:ar?"العالم":"Global",
    social:ar?"التواصل":"Social",chain:ar?"على الشبكة":"On-chain",liquidation:ar?"التصفيات":"Liquidations"};
  const changePage=(next:string)=>{
    setPaging({key,cursor:next,maximum:8});
    document.querySelector("main h1")?.scrollIntoView?.({block:"start"});
  };
  if(revoked||status==="locked"||ticker.status==="locked")return <p role="alert" className={s.notice}>{he ? "אין גישה לחדשות. בדקו את החיבור לחשבון." : ar?"تعذّر فتح الأخبار. تحقّق من تسجيل الدخول.":"News access is unavailable. Check your sign-in."}</p>;
  return <div dir={ar||he?"rtl":"ltr"} lang={language} className={s.hub}>
    <div className={s.heading}>
      <div><small dir="ltr">ALPHA INTELLIGENCE</small>{staging&&<span className={s.demo}>{he ? "תצוגה מקדימה פרטית" : ar?"معاينة العضو الخاصة":"Private member preview"}</span>}<h1>{he?"חדשות השוק":ar?"أخبار الأسواق":"Market news"}</h1></div>
      <div className={s.actions}>
        <select className={s.language} aria-label={he?"שפה":ar?"اللغة":"Language"} value={language}
          onChange={event=>setLanguage(event.target.value as Language)}>
          <option value="en">EN</option><option value="ar">عربي</option><option value="he">עברית</option>
        </select>
        {ownerHref&&<a href={ownerHref} aria-label={he ? "לוח הבקרה" : ar?"لوحة المالك":"Owner dashboard"}><LockKeyhole size={17} aria-hidden/><span>{he ? "לוח הבקרה" : ar?"لوحة المالك":"Owner dashboard"}</span></a>}
        {view==="week"&&!breaking&&<button type="button" aria-pressed={searching} aria-label={he ? "חיפוש" : ar?"بحث":"Search"}
          onClick={()=>{setSearching(!searching);setQuery("");setDraft("")}}>{searching?<X size={19}/>:<Search size={19}/>}</button>}
        {view!=="usd"&&<button type="button" disabled={busy} onClick={()=>setRevision(n=>n+1)}
          aria-label={he ? "רענון החדשות" : ar?"تحديث الأخبار":"Refresh market updates"}><RefreshCw size={17} aria-hidden/></button>}
      </div>
    </div>
    {showTicker&&archive&&<HighImpactTicker ar={ar} he={he} items={tickerData&&"highlights" in tickerData?tickerData.highlights:[]}
      delayed={tickerData?.delayed===true||ticker.status==="offline"} headline={he?hebrewHeadline:plainHeadline}
      render={entry=><Story item={entry} lead={false} ar={ar} he={he} expanded/>}/>}
    <div role="group" aria-label={he ? "מדורים" : ar?"أقسام الأخبار":"News sections"} className={s.sections}>
      <button type="button" aria-pressed={view==="week"} onClick={()=>setView("week")}><Newspaper size={16} aria-hidden/>{he ? "חדשות" : ar?"الأخبار":"Feed"}</button>
      <button type="button" aria-pressed={view==="markets"} onClick={()=>setView("markets")}><BarChart3 size={16} aria-hidden/>{he ? "שווקים" : ar?"الأسواق":"Markets"}</button>
      <button type="button" aria-pressed={view==="calendar"||view==="usd"} onClick={()=>setView(usd?"usd":"calendar")}><CalendarDays size={16} aria-hidden/>{he ? "לוח אירועים" : ar?"التقويم":"Calendar"}</button>
    </div>
    {(view==="calendar"||view==="usd")&&<div className={s.switcher} role="group" aria-label={he ? "סוג לוח" : ar?"نوع التقويم":"Calendar type"}>
      <button type="button" aria-pressed={view==="calendar"} onClick={()=>{setView("calendar");setUsd(false)}}>{he ? "לוח עולמי" : ar?"التقويم العالمي":"Global calendar"}</button>
      <button type="button" aria-pressed={view==="usd"} onClick={()=>{setView("usd");setUsd(true)}}>{he ? "לוח דולר באנגלית או בערבית" : ar?"تقويم الدولار":"USD calendar"}</button>
    </div>}
    {view==="week"&&days.length>0&&<div className={s.content}>
      <div className={s.periods} role="group" aria-label={he?"תקופה":ar?"الفترة":"News period"}>
        <button type="button" aria-pressed={period==="today"} onClick={()=>setPeriod("today")}>{he?"חדשות היום":ar?"أخبار اليوم":"Today’s news"}</button>
        <button type="button" aria-pressed={breaking} onClick={()=>setPeriod("breaking")}><Zap size={14} aria-hidden/>{he?"מבזקים":ar?"عاجل":"Breaking"}</button>
        <button type="button" aria-pressed={archive} onClick={()=>setPeriod("archive")}>{he?"ארכיון":ar?"الأرشيف":"Archive"}</button>
      </div>
      {!breaking&&searching&&<div className={s.search} role="search">
        <input type="search" value={draft} maxLength={64} aria-label={he ? "חיפוש חדשות" : ar?"ابحث في الأخبار":"Search stories"}
          placeholder={he ? "כותרת או מקור" : ar?"العنوان أو المصدر":"Headline or source"} onChange={e=>{setDraft(e.target.value);if(!e.target.value)setQuery("")}}
          onKeyDown={e=>{if(e.key==="Enter")setQuery(draft.trim())}}/>
        <button type="button" onClick={()=>setQuery(draft.trim())}>{he ? "חיפוש" : ar?"عرض النتائج":"Find"}</button>
      </div>}
      {archive&&<><div className={s.period}>
        <button type="button" disabled={previous} aria-label={he ? "השבוע הקודם" : ar?"الأسبوع السابق":"Previous week"} onClick={()=>{setPrevious(true);setDay(undefined)}}><ChevronLeft size={18}/></button>
        <button type="button" aria-pressed={selected===undefined} onClick={()=>setDay(undefined)}>
          {previous?(he ? "שבוע שעבר" : ar?"الأسبوع الماضي":"Last week"):(he ? "השבוע" : ar?"هذا الأسبوع":"This week")}<span>{short(days[0])} – {short(days[6])}</span>
        </button>
        <button type="button" disabled={!previous} aria-label={he ? "השבוע הנוכחי" : ar?"الأسبوع الحالي":"Current week"} onClick={()=>{setPrevious(false);setDay(undefined)}}><ChevronRight size={18}/></button>
      </div>
      <div className={s.days} role="group" aria-label={he ? "בחירת יום" : ar?"اختيار اليوم":"Select a day"}>
        {days.slice(0,7).map((stamp,i)=><button type="button" key={stamp} aria-label={full(stamp)}
          aria-current={stamp<=now!&&now!<days[i+1]?"date":undefined} aria-pressed={selected===stamp}
          onClick={()=>setDay(selected===stamp?undefined:stamp)} disabled={stamp>now!}>
          <span>{fmt(stamp,{weekday:ar?"narrow":"short"})}</span>{fmt(stamp,{day:"numeric"})}
        </button>)}
      </div>
      </>}
      {!breaking&&<div className={s.filters} role="group" aria-label={he ? "נושא" : ar?"الموضوع":"Topic"}>
        <button type="button" className={s.high} aria-pressed={high} onClick={()=>setHigh(!high)}><Flame size={15}/>{he ? "השפעה גבוהה" : ar?"تأثير مرتفع":"High impact"}</button>
        {(Object.keys(filters) as Section[]).map(k=><button type="button" key={k} aria-pressed={section===k}
          onClick={()=>setSection(k)}>{filters[k]}</button>)}
      </div>}
      {cursor&&<button type="button" className={s.older} onClick={()=>changePage("")}>{he ? "חזרה לעדכונים האחרונים" : ar?"العودة للأحدث":"Back to newest"}</button>}
    </div>}
    {view==="usd"?<div lang={locale} dir={locale==="ar"?"rtl":"ltr"}>{children}</div>:<>
      {!data&&status!=="offline"&&<p role="status" className={s.notice+" "+s.loading}>{he ? "טוען עדכוני שוק…" : ar?"جارٍ تحميل الأخبار…":"Loading market updates…"}</p>}
      {((!data&&status==="offline")||(view==="week"&&(status==="offline"||data?.delayed||!!week&&!fresh)))&&<p className={s.notice} role="status">
        {he ? "העדכונים מתעכבים. ייתכן שהמידע אינו עדכני." : ar?"التحديثات متأخرة. قد تكون الأخبار المعروضة قديمة.":"Updates are delayed. Displayed stories may be out of date."}</p>}
      {data&&"quotes" in data&&<MemberMarkets offset={offset} ar={ar} he={he} context={evidence&&"releases" in evidence?evidence:undefined} quotes={data.quotes} delayed={data.delayed||status==="offline"}/>}
      {data&&"calendar" in data&&<MemberCalendar offset={offset} ar={ar} he={he} events={data.calendar} delayed={data.delayed||status==="offline"}/>}
      {week&&<section aria-label={he ? "עדכוני השוק" : ar?"أخبار الأسواق":"Market updates"} className={s.content}>
        {!breaking&&!cursor&&section==="all"&&<aside className={s.bulletins}>
          <a className={s.bulletinIndex} href={ar?"/ar/intelligence":"/en/intelligence"}>
            {he?"כל העדכונים באנגלית":ar?"نشرات ألفا إنتليجنس":"Alpha Intelligence bulletins"} <ArrowUpRight size={16} aria-hidden/>
          </a>
          {week.bulletins?.map(b=><a key={b.slug} className={s.bulletinLink} href={`/${ar?"ar":"en"}/intelligence/${b.slug}`}>
            <span>
              {b.severity==="critical"?(he?"קריטי":ar?"حرج":"Critical"):(he?"השפעה גבוהה":ar?"تأثير مرتفع":"High impact")}
              {" · "}<time dateTime={b.updatedAt}>{new Date(b.updatedAt).toLocaleString(he?"he":ar?"ar":"en-GB",{month:"short",day:"numeric",hour:"2-digit",minute:"2-digit"})}</time>
            </span>
            <strong>{b[language]}</strong>
          </a>)}
        </aside>}
        {breaking&&<div className={s.breakingNote}><h2>{he?"מבזקי חדשות":ar?"أخبار عاجلة":"Breaking news"}</h2>
          <p>{he?"עדכונים מאומתים בעלי השפעה גבוהה ב־15 הדקות האחרונות.":ar?"أخبار مؤكدة عالية التأثير خلال آخر 15 دقيقة.":"Confirmed, high-impact updates from the past 15 minutes."}</p></div>}
        {breaking&&!items.length&&fresh&&<p className={s.notice}>{he?"אין מבזקים חדשים כרגע.":ar?"لا توجد أخبار عاجلة الآن.":"No breaking news right now."}</p>}
        {arrivals.length>0&&<aside aria-label={he?"דיווחים שהגיעו באיחור":ar?"تقارير وصلت متأخرة":"Reports received late"}>
          {arrivals.map(item=><Fragment key={item.id}>
            <h2 className={s.date}>{full(Date.parse(item.publishedAt))}</h2>
            <div className={s.updated}>{he?"דיווח שהגיע באיחור":ar?"تقرير وصل متأخرًا":"Delayed report"}</div>
            <Story ar={ar} he={he} item={item} lead={false}/>
          </Fragment>)}
        </aside>}
        {!breaking&&fresh&&!arrivals.length&&!week.bulletins?.length&&items.length===0&&<p className={s.notice}>{he ? "לא נמצאו עדכונים מתאימים לתקופה זו." : ar?"لا توجد أخبار مطابقة خلال هذه الفترة.":"No matching updates for this period."}</p>}
        {items.map((item,i)=>{
          const date=full(Date.parse(item.publishedAt));
          const newDay=i===0||date!==full(Date.parse(items[i-1].publishedAt));
          return <Fragment key={item.id}>
            {newDay&&<h2 className={s.date}>{date}{i===0&&snapshot&&<span className={s.checked} data-current={fresh&&!cursor&&(!archive||!previous&&(!selected||end>snapshot.at+offset))}>
              {he ? "נבדק" : ar?"آخر فحص":"Checked"} {new Date(snapshot.at+offset).toLocaleTimeString(he?"he":ar?"ar":"en-GB",{hour:"2-digit",minute:"2-digit",second:"2-digit"})}</span>}</h2>}
            {today&&item.lateArrival?<div className={s.updated}>{he?"דיווח שהגיע באיחור":ar?"تقرير وصل متأخرًا":"Delayed report"}</div>:
             fresh&&!archive&&clock-(snapshot?.changes.get(item.id)??-Infinity)<60_000&&<div className={s.updated}>{he ? "עודכן כעת" : ar?"تحديث جديد":"Just updated"}</div>}
            <Story ar={ar} he={he} item={item} lead={i===0}/>
          </Fragment>;
        })}
        {maximum<ordered.length?<button type="button" className={s.older} onClick={()=>setPaging({key,cursor,maximum:maximum+8})}>{he ? "להציג עוד" : ar?"عرض المزيد":"Show more"}</button>:
          week.next&&<button type="button" className={s.older} onClick={()=>changePage(week.next!)}>{he ? "עדכונים קודמים" : ar?"أخبار أقدم":"Older updates"}</button>}
        <p className={s.foot}>{he?"השעות מוצגות לפי המכשיר. כותרות המקור נשמרות בשפת הפרסום. ההשפעה והכיוון הם הערכות.":ar?"الأوقات حسب جهازك. نعرض أخباراً من مصادر مختارة وتصفية المراكز من مليون USDT. التأثير والاتجاه تقديريان.":"Times are local to your device. Selected sources. Individual liquidations start at 1 million USDT. Impact and outlook are estimates."}</p>
      </section>}
    </>}
  </div>;
}
