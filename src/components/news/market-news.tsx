"use client";

import { Fragment, useEffect, useState, type ReactNode } from "react";
import {
  Activity, ArrowDown, ArrowUp, ArrowUpRight, BarChart3, CalendarDays, ChevronDown, Clock3, Globe2, Landmark,
  ChevronLeft, ChevronRight, CircleCheck, Flame, MessageCircle, Search, X, TrendingDown, TrendingUp,
  LockKeyhole, Newspaper, RefreshCw, ShieldCheck, Waves, Zap,
} from "lucide-react";
import type { BriefItem, BriefTopic } from "@/lib/intelligence/brief";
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
const cryptoTopics=new Set<BriefTopic>(["price","volume","derivatives","liquidation","peg","crypto","supply","whale","flows"]);
const impact={critical:["Critical","عاجل"],high:["High","مرتفع"],moderate:["Moderate","متوسط"],"early-signal":["Early signal","إشارة مبكرة"]};
const outlook={bullish:["Potentially bullish","صعود محتمل"],bearish:["Potentially bearish","هبوط محتمل"],
  mixed:["Mixed outlook","توقعات متباينة"],neutral:["Neutral outlook","توقعات محايدة"]};
const trust={high:["High","عالية"],medium:["Medium","متوسطة"],low:["Low","منخفضة"]};
const times=(ar:boolean,long=false)=>new Intl.DateTimeFormat(ar?"ar":"en-GB",{
  day:"numeric",month:"short",hour:"2-digit",minute:"2-digit",...(long?{year:"numeric",timeZoneName:"short"}:{}),
});
function plainHeadline(item:BriefItem,ar:boolean){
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

function Story({item,ar,lead,expanded}:{item:BriefItem;ar:boolean;lead:boolean;expanded?:boolean}){
  const words=labels[item.topic];
  const title=plainHeadline(item,ar);
  const n=ar?1:0;
  const movement=item.topic==="price"?item.value:undefined;
  const tone=movement?movement>0?"bullish":"bearish":undefined;
  const Icon=tone==="bullish"?TrendingUp:tone==="bearish"?TrendingDown:item.topic==="social"?MessageCircle:item.topic==="liquidation"?Zap:item.topic==="volume"?BarChart3:
    cryptoTopics.has(item.topic)?Waves:(item.topic==="politics"||item.topic==="world")?Globe2:item.topic==="security"?ShieldCheck:Landmark;
  return <article className={s.story} data-lead={lead} data-impact={item.severity}>
    <details open={expanded}>
      <summary>
        <span className={s.meta}>
          <span className={s.topic} data-tone={tone}><Icon size={16} aria-hidden/>{words[ar?1:0]}</span>
          <span className={s.urgent}>{["critical","high"].includes(item.severity)&&<Flame size={13} aria-hidden/>}{impact[item.severity][n]}</span>
          <time dateTime={item.publishedAt}>{new Date(item.publishedAt).toLocaleTimeString(ar?"ar":"en-GB",{hour:"2-digit",minute:"2-digit"})}</time>
        </span>
        <span className={s.headline} data-tone={tone} dir="auto">{title}</span>
        <span className={s.evidence}>
          {item.status==="developing"?<span className={s.pending}>{ar?"قيد المتابعة":"Developing"}</span>:
           item.status==="confirmed"?<span><CircleCheck size={13} aria-hidden/>{ar?"مؤكد":"Confirmed"}</span>:null}
          {item.direction&&item.direction!=="neutral"&&<span data-tone={item.direction}>
            {item.direction==="bullish"?<ArrowUp size={14} aria-hidden/>:item.direction==="bearish"?<ArrowDown size={14} aria-hidden/>:<Activity size={14} aria-hidden/>}
            {outlook[item.direction][n]}</span>}
        </span>
        {lead&&<span className={s.context}>{item.topic==="volume"?
          (ar?"المقارنة بين دقيقة واحدة ومتوسط الدقائق الخمس السابقة على منصة باينانس.":"One minute on Binance compared with the average of the previous five minutes."):
          words[ar?3:2]}</span>}
        <EventResult item={item} ar={ar}/>
        <span className={s.credit}><bdi>{item.source}</bdi>
          <span><span className={s.open}>{ar?"التفاصيل":"Details"}</span><span className={s.close}>{ar?"إغلاق":"Close"}</span><ChevronDown size={16} aria-hidden/></span>
        </span>
      </summary>
      <div className={s.more}>
        {(!lead||item.topic==="volume")&&<><h3>{ar?"لماذا يهم؟":"Why it matters"}</h3><p>{words[ar?3:2]}</p></>}
        {item.score!=null&&<p className={s.score}>{ar?"التأثير المتوقع":"Estimated impact"} <bdi>{item.score}/100</bdi>
          {item.confidence&&<> · {ar?"الثقة":"Confidence"} {trust[item.confidence][n]}</>}</p>}
        {item.direction==="neutral"&&<p>{outlook.neutral[n]}</p>}
        {item.status!=="unconfirmed"&&item.reaction&&<p>
          <strong data-tone={item.reaction.percent>0?"bullish":item.reaction.percent<0?"bearish":undefined}>
            <bdi>BTC/USDT {item.reaction.percent>0?"+":""}{item.reaction.percent}%</bdi>
          </strong> {ar?`على باينانس خلال ${item.reaction.seconds} ثانية بعد الرصد. التوقيت وحده لا يثبت السبب.`:
            `on Binance over ${item.reaction.seconds}s after detection. Timing alone does not establish cause.`}</p>}
        {title!==item.title&&<p dir="auto">{item.title}</p>}
        <p><Clock3 size={14} aria-hidden/> {times(ar,true).format(Date.parse(item.publishedAt))}</p>
        <a href={item.url} target="_blank" rel="noopener noreferrer">{ar?"فتح المصدر":"Open source"} <ArrowUpRight size={16} aria-hidden/></a>
      </div>
    </details>
  </article>;
}

function useBoard(url:string,revision:number,deny:(locked:boolean)=>void) {
  const [snapshot,setSnapshot]=useState<{url:string;data:Board;at:number;changes:Map<string,number>}>();
  const [status,setStatus]=useState<"loading"|"ok"|"offline"|"locked">("loading");
  const [busy,setBusy]=useState(false);
  const lockedOut=status==="locked";
  useEffect(()=>{
    if(lockedOut)return;
    let timer:ReturnType<typeof setTimeout>;
    let active:AbortController|undefined;
    let locked=false;
    const cancel=()=>{clearTimeout(timer);active?.abort();active=undefined;};
    const lock=()=>{locked=true;deny(true);cancel();setSnapshot(undefined);setStatus("locked");setBusy(false);};
    async function read(){
      if(locked||document.hidden||active||!url)return;
      const request=new AbortController();
      active=request;
      setBusy(true);
      let wait=url.includes("view=ticker")?30_000:url.includes("view=calendar")?60_000:url.includes("view=markets")?15_000:20_000;
      const timeout=setTimeout(()=>request.abort(),12_000);
      try{
        const res=await fetch(url,{cache:"no-store",credentials:"same-origin",signal:request.signal});
        if(active!==request)return;
        if(res.status===401||res.status===403||res.status===404){lock();return;}
        if(!res.ok){
          wait=Math.max(30_000,Math.min(600_000,Number(res.headers.get("retry-after"))*1000||0));
          throw Error();
        }
        const data:Board=await res.json();
        if(active!==request)return;
        if(typeof data?.delayed!=="boolean"||!(url.includes("view=ticker")?"highlights" in data&&Array.isArray(data.highlights):
          url.includes("view=markets")?"quotes" in data&&Array.isArray(data.quotes):
          url.includes("view=calendar")?"calendar" in data&&Array.isArray(data.calendar):"stories" in data&&Array.isArray(data.stories)))throw Error();
        const at=Date.now();
        setSnapshot(prev=>{
          const changes=new Map<string,number>();
          if(prev?.url===url&&"stories" in prev.data&&"stories" in data){
            const known=new Map(prev.data.stories.map(item=>[item.id,item]));
            for(const item of data.stories){
              const old=known.get(item.id);
              if(!old||item.status!==old.status||item.score!==old.score||item.title!==old.title||
                item.reaction?.percent!==old.reaction?.percent)changes.set(item.id,at);
              else if(at-(prev.changes.get(item.id)??0)<60_000&&prev.changes.has(item.id))
                changes.set(item.id,prev.changes.get(item.id)!);
            }
          }
          return {data,url,at,changes};
        });setStatus("ok");
      }catch{if(active===request){setStatus("offline");wait=Math.max(wait,30_000);}}
      finally{
        clearTimeout(timeout);
        if(active===request){
          active=undefined;setBusy(false);
          timer=setTimeout(read,wait);
        }
      }
    }
    const resume=()=>{cancel();if(!document.hidden)void read();};
    const hide=()=>{cancel();setSnapshot(undefined);setStatus("loading");};
    window.addEventListener("alpha-auth-signed-out",lock);
    window.addEventListener("online",resume);
    window.addEventListener("pagehide",hide);
    window.addEventListener("pageshow",resume);
    document.addEventListener("visibilitychange",resume);
    void read();
    return ()=>{
      cancel();
      window.removeEventListener("alpha-auth-signed-out",lock);
      window.removeEventListener("online",resume);
      window.removeEventListener("pagehide",hide);
      window.removeEventListener("pageshow",resume);
      document.removeEventListener("visibilitychange",resume);
    };
  },[url,revision,lockedOut,deny]);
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
  const ar=locale==="ar";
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
  const [now,setNow]=useState<number>();
  useEffect(()=>{
    const update=()=>setNow(Date.now());
    update();
    const timer=setInterval(update,30_000);
    document.addEventListener("visibilitychange",update);
    return ()=>{clearInterval(timer);document.removeEventListener("visibilitychange",update)};
  },[]);
  const days=now?newsWeek(now,previous):[];
  const selected=day!==undefined&&days.slice(0,7).includes(day)?day:undefined;
  const start=selected??days[0],end=days[selected===undefined?7:days.indexOf(selected)+1];
  const params=new URLSearchParams({view});
  if(view==="week"){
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
  const ticker=useBoard(showTicker&&!revoked?"/api/news/market?view=ticker":"",revision,setRevoked);
  const tickerData=ticker.snapshot?.data;
  const {status,busy,snapshot}=useBoard(revoked?"":url,revision,setRevoked);
  const data=snapshot?.data;
  const week=data&&"stories" in data?data:undefined;
  const items=week?.stories.slice(0,maximum)??[];
  const fmt=(stamp:number,options:Intl.DateTimeFormatOptions)=>new Date(stamp).toLocaleDateString(ar?"ar":"en-GB",options);
  const short=(stamp:number)=>fmt(stamp,{month:"short",day:"numeric"});
  const full=(stamp:number)=>fmt(stamp,{weekday:"long",month:"short",day:"numeric"});
  const filters={all:ar?"الكل":"All",crypto:ar?"العملات الرقمية":"Crypto",world:ar?"العالم":"Global",
    social:ar?"التواصل":"Social",chain:ar?"على الشبكة":"On-chain",liquidation:ar?"التصفيات":"Liquidations"};
  const changePage=(next:string)=>{
    setPaging({key,cursor:next,maximum:8});
    document.querySelector("main h1")?.scrollIntoView?.({block:"start"});
  };
  if(revoked||status==="locked"||ticker.status==="locked")return <p role="alert" className={s.notice}>{ar?"تعذّر فتح الأخبار. تحقّق من تسجيل الدخول.":"News access is unavailable. Check your sign-in."}</p>;
  return <div dir={ar?"rtl":"ltr"} lang={locale} className={s.hub}>
    <div className={s.heading}>
      <div><small dir="ltr">ALPHA INTELLIGENCE PRO</small>{staging&&<span className={s.demo}>{ar?"معاينة العضو الخاصة":"Private member preview"}</span>}<h1>{ar?"الأخبار":"News"}</h1></div>
      <div className={s.actions}>
        {ownerHref&&<a href={ownerHref} aria-label={ar?"لوحة المالك":"Owner dashboard"}><LockKeyhole size={17} aria-hidden/><span>{ar?"لوحة المالك":"Owner dashboard"}</span></a>}
        {view==="week"&&<button type="button" aria-pressed={searching} aria-label={ar?"بحث":"Search"}
          onClick={()=>{setSearching(!searching);setQuery("");setDraft("")}}>{searching?<X size={19}/>:<Search size={19}/>}</button>}
        {view!=="usd"&&<button type="button" disabled={busy} onClick={()=>setRevision(n=>n+1)}
          aria-label={ar?"تحديث الأخبار":"Refresh market updates"}><RefreshCw size={17} aria-hidden/></button>}
      </div>
    </div>
    {showTicker&&<HighImpactTicker ar={ar} items={tickerData&&"highlights" in tickerData?tickerData.highlights:[]}
      delayed={tickerData?.delayed===true||ticker.status==="offline"} headline={plainHeadline}
      render={entry=><Story item={entry} lead={false} ar={ar} expanded/>}/>}
    <div role="group" aria-label={ar?"أقسام الأخبار":"News sections"} className={s.sections}>
      <button type="button" aria-pressed={view==="week"} onClick={()=>setView("week")}><Newspaper size={16} aria-hidden/>{ar?"الأخبار":"Feed"}</button>
      <button type="button" aria-pressed={view==="markets"} onClick={()=>setView("markets")}><BarChart3 size={16} aria-hidden/>{ar?"الأسواق":"Markets"}</button>
      <button type="button" aria-pressed={view==="calendar"||view==="usd"} onClick={()=>setView(usd?"usd":"calendar")}><CalendarDays size={16} aria-hidden/>{ar?"التقويم":"Calendar"}</button>
    </div>
    {(view==="calendar"||view==="usd")&&<div className={s.switcher} role="group" aria-label={ar?"نوع التقويم":"Calendar type"}>
      <button type="button" aria-pressed={view==="calendar"} onClick={()=>{setView("calendar");setUsd(false)}}>{ar?"التقويم العالمي":"Global calendar"}</button>
      <button type="button" aria-pressed={view==="usd"} onClick={()=>{setView("usd");setUsd(true)}}>{ar?"تقويم الدولار":"USD calendar"}</button>
    </div>}
    {view==="week"&&days.length>0&&<div className={s.content}>
      {searching&&<div className={s.search} role="search">
        <input type="search" value={draft} maxLength={64} aria-label={ar?"ابحث في الأخبار":"Search stories"}
          placeholder={ar?"العنوان أو المصدر":"Headline or source"} onChange={e=>{setDraft(e.target.value);if(!e.target.value)setQuery("")}}
          onKeyDown={e=>{if(e.key==="Enter")setQuery(draft.trim())}}/>
        <button type="button" onClick={()=>setQuery(draft.trim())}>{ar?"عرض النتائج":"Find"}</button>
      </div>}
      <div className={s.period}>
        <button type="button" disabled={previous} aria-label={ar?"الأسبوع السابق":"Previous week"} onClick={()=>{setPrevious(true);setDay(undefined)}}><ChevronLeft size={18}/></button>
        <button type="button" aria-pressed={selected===undefined} onClick={()=>setDay(undefined)}>
          {previous?(ar?"الأسبوع الماضي":"Last week"):(ar?"هذا الأسبوع":"This week")}<span>{short(days[0])} – {short(days[6])}</span>
        </button>
        <button type="button" disabled={!previous} aria-label={ar?"الأسبوع الحالي":"Current week"} onClick={()=>{setPrevious(false);setDay(undefined)}}><ChevronRight size={18}/></button>
      </div>
      <div className={s.days} role="group" aria-label={ar?"اختيار اليوم":"Select a day"}>
        {days.slice(0,7).map((stamp,i)=><button type="button" key={stamp} aria-label={full(stamp)}
          aria-current={stamp<=now!&&now!<days[i+1]?"date":undefined} aria-pressed={selected===stamp}
          onClick={()=>setDay(selected===stamp?undefined:stamp)} disabled={stamp>now!}>
          <span>{fmt(stamp,{weekday:ar?"narrow":"short"})}</span>{fmt(stamp,{day:"numeric"})}
        </button>)}
      </div>
      <div className={s.filters} role="group" aria-label={ar?"الموضوع":"Topic"}>
        <button type="button" className={s.high} aria-pressed={high} onClick={()=>setHigh(!high)}><Flame size={15}/>{ar?"تأثير مرتفع":"High impact"}</button>
        {(Object.keys(filters) as Section[]).map(k=><button type="button" key={k} aria-pressed={section===k}
          onClick={()=>setSection(k)}>{filters[k]}</button>)}
      </div>
      {cursor&&<button type="button" className={s.older} onClick={()=>changePage("")}>{ar?"العودة للأحدث":"Back to newest"}</button>}
    </div>}
    {view==="usd"?children:<>
      {!data&&status!=="offline"&&<p role="status" className={s.notice}>{ar?"جارٍ تحميل الأخبار…":"Loading market updates…"}</p>}
      {((!data&&status==="offline")||(view==="week"&&(status==="offline"||data?.delayed)))&&<p className={s.notice} role="status">
        {ar?"التحديثات متأخرة. قد تكون الأخبار المعروضة قديمة.":"Updates are delayed. Displayed stories may be out of date."}</p>}
      {data&&"quotes" in data&&<MemberMarkets ar={ar} quotes={data.quotes} delayed={data.delayed||status==="offline"}/>}
      {data&&"calendar" in data&&<MemberCalendar ar={ar} events={data.calendar} delayed={data.delayed||status==="offline"}/>}
      {week&&<section aria-label={ar?"أخبار الأسواق":"Market updates"} className={s.content}>
        {items.length===0&&<p className={s.notice}>{ar?"لا توجد أخبار مطابقة خلال هذه الفترة.":"No matching updates for this period."}</p>}
        {items.map((item,i)=>{
          const date=full(Date.parse(item.publishedAt));
          const newDay=i===0||date!==full(Date.parse(items[i-1].publishedAt));
          return <Fragment key={item.id}>
            {newDay&&<h2 className={s.date}>{date}{i===0&&snapshot&&<span className={s.checked} data-current={status==="ok"&&!week.delayed&&!cursor&&!previous&&(!selected||end>snapshot.at)}>
              {ar?"آخر فحص":"Checked"} {new Date(snapshot.at).toLocaleTimeString(ar?"ar":"en-GB",{hour:"2-digit",minute:"2-digit",second:"2-digit"})}</span>}</h2>}
            {snapshot?.changes.has(item.id)&&<div className={s.updated}>{ar?"تحديث جديد":"Just updated"}</div>}
            <Story ar={ar} item={item} lead={i===0}/>
          </Fragment>;
        })}
        {maximum<week.stories.length?<button type="button" className={s.older} onClick={()=>setPaging({key,cursor,maximum:maximum+8})}>{ar?"عرض المزيد":"Show more"}</button>:
          week.next&&<button type="button" className={s.older} onClick={()=>changePage(week.next!)}>{ar?"أخبار أقدم":"Older updates"}</button>}
        <p className={s.foot}>{ar?"الأوقات حسب جهازك. نعرض أخباراً من مصادر مختارة وتصفية المراكز من مليون USDT. التأثير والاتجاه تقديريان.":"Times are local to your device. Selected sources. Individual liquidations start at 1 million USDT. Impact and outlook are estimates."}</p>
      </section>}
    </>}
  </div>;
}
