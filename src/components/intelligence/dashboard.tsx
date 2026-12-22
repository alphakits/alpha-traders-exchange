"use client";

import { coverage, usageWarnings, sampleAge } from "@/lib/intelligence/operations";
import { staleQuote } from "@/lib/intelligence/news-policy";
import { newsClockOffset } from "@/lib/intelligence/news-clock";

import { memo, useEffect, useRef, useState } from "react";
import {
  Activity, ArrowRightLeft, ArrowUpRight, BadgeCheck, Bell, CalendarDays, ChartNoAxesCombined,
  ChevronDown, ChevronRight, CircleAlert, CircleCheck, CircleQuestionMark, Clock3, ClockAlert,
  Gauge, LockKeyhole, Minus, Radio, Search, Server, SlidersHorizontal, TrendingDown, TrendingUp,
} from "lucide-react";
import { EventResult } from "./event-result";
import { canBenchmark } from "../../lib/intelligence/observed";
import { readNewsResult, releaseVerdict } from "@/lib/economic-news/result-tone";
import type { Category, Health, IntelEvent, Quote, Scheduled, Sensitivity, Snapshot } from "@/lib/intelligence/types";
import { deviceIssue, registerDevice } from "./device";
import s from "./dashboard.module.css";

const endpoint = "/api/admin/intelligence";
const tabs = { Feed: Radio, Markets: ChartNoAxesCombined, Calendar: CalendarDays, Sources: Server, Alerts: Bell };
type Tab = keyof typeof tabs;
const categories: Record<Category, string> = {
  news:"Breaking news", social:"Social", macro:"Economy", politics:"Politics", regulation:"Regulation",
  security:"Security", whale:"Whales", liquidation:"Liquidations", derivatives:"Derivatives", price:"Price",
  stablecoin:"Stablecoins", flows:"Flows", health:"Source health",
};
const levels: Sensitivity[] = ["maximum", "moderate", "high", "critical"];
const outlookIcons = { bullish:TrendingUp, bearish:TrendingDown, mixed:ArrowRightLeft, neutral:Minus };
const statusIcons = { confirmed:BadgeCheck, unconfirmed:CircleQuestionMark, developing:Clock3 };
const dateFormatter = (timeZone:string) => new Intl.DateTimeFormat("en-GB", {
  day:"2-digit", month:"short", year:"numeric", hour:"2-digit", minute:"2-digit", second:"2-digit", timeZone,
});
const utc = dateFormatter("UTC"), ro = dateFormatter("Europe/Bucharest"), il = dateFormatter("Asia/Jerusalem");
const price = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 8 });
const dateOnly = (value:string) => /^\d{4}-\d{2}-\d{2}$/.test(value);
const stamp = (value:string|null, format = utc) => {
  if (!value || !Number.isFinite(Date.parse(value))) return "Unavailable";
  return dateOnly(value) ? value + " (date only)" : format.format(Date.parse(value));
};
function deniedResponse(response:Response) {
  return response.type==="opaqueredirect" || response.redirected || [401,403,404].includes(response.status);
}
// AbortSignal.any is unavailable on some iOS versions that support Web Push.
async function requestJson(path:string, scope:AbortSignal, options:RequestInit={}) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  scope.throwIfAborted();
  scope.addEventListener("abort",cancel,{once:true});
  const timer = setTimeout(cancel,15000);
  try {
    // Never follow a sign-in redirect with an enrollment POST or mistake a login
    // page for a temporary outage while continuing to show a private snapshot.
    const response = await fetch(path,{...options,cache:"no-store",redirect:"manual",signal:controller.signal});
    const headersAt = Date.now();
    return {response, headersAt, body:response.ok && !deniedResponse(response) ? await response.json() : null};
  } finally {
    clearTimeout(timer);
    scope.removeEventListener("abort",cancel);
  }
}
const pct = (n?:number) => n == null ? "—" : n.toLocaleString("en-US", {maximumFractionDigits:5}) + "%";
const duration = (ms:number|null) => {
  if (ms == null || ms < 0) return "—";
  if (ms < 1000) return ms + " ms";
  if (ms < 60000) return (ms/1000).toFixed(1) + " s";
  if (ms < 3_600_000) return Math.floor(ms/60000) + " min";
  if (ms < 86_400_000) return (ms/3_600_000).toFixed(1) + " h";
  return (ms/86_400_000).toFixed(1) + " d";
};
function countdown(ms:number) {
  const sec = Math.ceil(ms/1000);
  const clock = [Math.floor(sec / 3600) % 24, Math.floor(sec / 60) % 60, sec % 60].map(n => String(n).padStart(2,"0")).join(":");
  return (sec >= 86400 ? Math.floor(sec / 86400) + "d " : "") + clock;
}
function Source({url, name}:{url:string;name:string}) {
  return /^https:\/\//i.test(url)
    ? <a href={url} target="_blank" rel="noopener noreferrer"><bdi>{name}</bdi> <ArrowUpRight size={13} aria-hidden="true"/></a>
    : <bdi>{name}</bdi>;
}
function Timestamp({label, value}:{label:string;value:string|null}) {
  return <div><dt>{label}</dt><dd>{stamp(value)}{value && !dateOnly(value) && <> UTC<br/>Bucharest · {stamp(value,ro)}<br/>Israel · {stamp(value,il)}</>}</dd></div>;
}
const EventRow = memo(function EventRow({event:e}:{event:IntelEvent}) {
  const Outlook = outlookIcons[e.direction];
  const Status = statusIcons[e.status];
  const market = e.kind !== "system" && e.category !== "health";
  return <article data-level={e.severity}>
    <details>
      <summary>
        <div className={s.line}>
          <span className={s.severity}>{e.severity.replace("-"," ")}</span>
          <span>{categories[e.category]}</span>
          {e.backfill ? <time title="Initial import, ordered by publication">Archive · {stamp(e.publishedAt)}</time> :
          <time dateTime={e.detectedAt} title={stamp(e.detectedAt)+" UTC"}>{stamp(e.detectedAt).slice(0,6)} · {stamp(e.detectedAt).slice(-8)}</time>}
        </div>
        <div className={s.lead}>
          <div>
            <h3 dir="auto">{e.headline}</h3>
            <div className={s.line}>
              <b dir="auto">{e.source}</b>
              {e.assets.length>0 && <bdi>{e.assets.join(" · ")}</bdi>}
            </div>
          </div>
          <div className={s.score} role="img" aria-label={"Estimated impact "+e.score+" out of 100"}>
            <svg viewBox="0 0 42 42" aria-hidden="true">
              <circle cx="21" cy="21" r="18" stroke="#333338"/>
              <circle cx="21" cy="21" r="18" stroke="currentColor" pathLength="100" strokeDasharray={e.score+" 100"}/>
            </svg>
            {e.score}
          </div>
        </div>
        <div className={s.assessment}>
          {market && <span className={s.mark} data-direction={e.direction}>
            <Outlook size={15} aria-hidden="true"/>{e.direction} outlook
          </span>}
          <span className={s.mark} data-status={e.status}>
            <Status size={14} aria-hidden="true"/>{e.status}
          </span>
          <ChevronDown size={16} className={s.caret} aria-hidden="true"/>
        </div>
        {market&&<EventResult item={e}/>}
      </summary>
      <div className={s.detail}>
        <Source name={e.source} url={e.url}/>
        {e.sources.length>1 && <p>Also detected by <bdi>{e.sources.filter(n=>n!==e.source).join(", ")}</bdi></p>}
        {e.detail && <p dir="auto">{e.detail}</p>}
        <h4>Assessment · {e.confidence} confidence</h4>
        <p dir="auto">{e.explanation}</p><p dir="auto">{e.why}</p>
        {market && (canBenchmark(e) && e.reaction
          ? <><h4>BTC benchmark after detection</h4><p dir="auto">{e.reaction}</p></>
          : <p>No verified reaction available.</p>)}
        <dl className={s.pairs}><Timestamp label="Published" value={e.publishedAt}/><Timestamp label="Detected" value={e.detectedAt}/></dl>
        {e.backfill ? "Age at first import" : "Detection delay"} · {duration(e.latencyMs)}
      </div>
    </details>
  </article>;
});
function marketOrder(quotes:Quote[]) {
  const priority = ["BTC","ETH","SOL","XRP","USDC","S&P 500","Nasdaq","Fear & Greed"];
  const rank = (q:Quote) => priority.includes(q.symbol) ? priority.indexOf(q.symbol) : priority.length;
  return [...quotes].sort((a,b)=>rank(a)-rank(b)||a.symbol.localeCompare(b.symbol));
}
// A successful refresh only establishes when the browser received this row.
// Always use the actual observation time, even while the worker is healthy.
function quoteAge(q:Quote,now:number) {
  const age=now-Date.parse(q.at);
  if (!Number.isFinite(age)) return {warning:true,label:"Time unavailable"};
  if (age<0) return {warning:true,label:"Clock skew"};
  if (dateOnly(q.at)) return {warning:staleQuote(q,now),label:(staleQuote(q,now)?"Delayed · ":"Daily · ")+q.at};
  const daily=q.source==="Alternative.me";
  const limitMinutes=daily ? 36*60 : q.source==="Gold API" ? 5 : q.source==="Kraken" ? 10 : 2;
  const warning=age>limitMinutes*60_000;
  return {warning,label:(warning ? "Delayed · " : daily ? "Daily · " : "")+duration(age)+" ago"};
}
function ObservationAge({quote,now}:{quote:Quote;now:number}) {
  const {warning,label}=quoteAge(quote,now);
  return <small className={warning ? s.gold : undefined}>{warning && <ClockAlert aria-hidden="true" size={13}/>}{label}</small>;
}
function Change({value}:{value?:number}) {
  if (value==null || !Number.isFinite(value)) return <span aria-label="Change unavailable">—</span>;
  const trend = value>0 ? "up" : value<0 ? "down" : "flat";
  const Icon = value>0 ? TrendingUp : value<0 ? TrendingDown : Minus;
  // Don't round a tiny move into a misleading signed zero.
  const precision = Math.abs(value)<0.00001 ? {maximumSignificantDigits:2} : {maximumFractionDigits:5};
  const label = value.toLocaleString("en-US",{signDisplay:"exceptZero",...precision});
  return <bdi className={s.mark} data-move={trend} dir="ltr"><Icon size={14} aria-hidden="true"/>{label}%</bdi>;
}
function Ticker({quotes,now,open}:{quotes:Quote[];now:number;open:()=>void}) {
  if (!quotes.length) return null;
  const ordered = marketOrder(quotes);
  return <div className={s.ticker} role="group" aria-label="Market prices. Scroll for more.">
    {ordered.map(q=><button key={q.symbol+q.source} onClick={open} title={q.source+" · "+stamp(q.at)+(dateOnly(q.at) ? "" : " UTC")}>
      <span>{q.symbol} <small>{q.currency}</small></span>
      <strong>{price.format(q.price)}</strong>
      {q.symbol==="Fear & Greed" ? <small>{q.source}</small> : <Change value={q.changePct}/>}
      <ObservationAge quote={q} now={now}/>
    </button>)}
  </div>;
}
function Markets({quotes,now}:{quotes:Quote[];now:number}) {
  return <section className={s.panel}>
    <h2>Market prices</h2>
    <p>Last observation in UTC. Daily references can lag several days. Delayed prices show the last known value, including during market closures. Spot crypto volatility uses up to 60 seconds of samples and gold uses up to 5 minutes. Funding is per period and open interest is in base units.</p>
    {!quotes.length && <p>No market observations yet.</p>}
    {marketOrder(quotes).map(q=><article key={q.source+q.symbol}>
      <div className={s.line}><h3 dir="auto">{q.symbol}</h3><bdi>{q.source}</bdi><ObservationAge quote={q} now={now}/>
        {!dateOnly(q.at) && <time>{stamp(q.at)}</time>}</div>
      <dl className={s.pairs}>
        <div><dt>Last</dt><dd>{price.format(q.price)} {q.currency}</dd></div>
        <div><dt>Daily change</dt><dd><Change value={q.changePct}/></dd></div>
        <div><dt>Volatility</dt><dd>{pct(q.volatilityPct)}</dd></div>
        {q.fundingPct != null && <div><dt>Funding</dt><dd>{pct(q.fundingPct)}</dd></div>}
        {q.openInterest != null && <div><dt>Open interest</dt><dd>{price.format(q.openInterest)}</dd></div>}
      </dl>
    </article>)}
  </section>;
}
const speech = /speech|speak|press conference|remarks|interview|testimony|discussion|appearance|address|fireside|panel|keynote/i;
function Release({item,now}:{item:Scheduled;now:number}) {
  const actual = Date.parse(item.at)<=now ? item.actual : undefined;
  // The calendar adapter appends attribution or revision notes. Keep the
  // original strings visible and compare only the values behind these notes.
  const previous = item.previous?.replace(/ \(Trading Economics\)$/,"") ?? null;
  const revised = previous?.match(/^(.+) \(revised\)$/)?.[1] ?? null;
  const reading = {
    title:item.title, actual:actual??null, forecast:item.forecast?.replace(/ \(Trading Economics\)$/,"") ?? null,
    previous:revised ? null : previous, revised
  };
  const result=actual?readNewsResult(reading,"en"):null;
  const verdict=actual?releaseVerdict(reading,"en"):null;
  const comparison = result?.comparison;
  const Pointer = comparison && comparison.change>0 ? TrendingUp : comparison && comparison.change<0 ? TrendingDown : Minus;
  return <>
    <dl className={s.pairs}>
      <div><dt>Actual</dt><dd><bdi data-result={result?.meaning.tone}>{actual ?? "—"}</bdi></dd></div>
      <div><dt>Forecast</dt><dd><bdi>{item.forecast ?? "—"}</bdi></dd></div>
      <div><dt>Previous</dt><dd><bdi>{item.previous ?? "—"}</bdi></dd></div>
    </dl>
    <p className={s.verdict}>Result <strong data-result={verdict?.tone??"pending"}>{verdict?.label??(Date.parse(item.at)>now?"Pending":"No verified result")}</strong></p>
    {result && <div className={s.line}>
      {comparison && <span className={s.mark} data-result={comparison.label===result.meaning.label ? result.meaning.tone : undefined}>
        <Pointer size={14} aria-hidden="true"/>{comparison.label}
      </span>}
      {comparison?.label!==result.meaning.label && <span data-result={result.meaning.tone}>{result.meaning.label}</span>}
    </div>}
  </>;
}
function Agenda({calendar,now,open}:{calendar:Scheduled[];now:number;open?:()=>void}) {
  const [filter,setFilter] = useState("All");
  const [limit,setLimit] = useState(30);
  const items = calendar.filter(item=>{
    if (filter==="Major") return item.major;
    if (filter==="Speeches") return speech.test(item.title);
    if (filter==="Results") return Date.parse(item.at)<=now && item.actual != null && !speech.test(item.title);
    return true;
  });
  const upcoming = items.filter(item=>Date.parse(item.at)>now).sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
  const recent = items.filter(item=>Date.parse(item.at)<=now).sort((a,b)=>Date.parse(b.at)-Date.parse(a.at));
  const showMore = <button className={s.link} onClick={()=>setLimit(n=>n+30)}>Show more <ChevronDown size={14}/></button>;
  const card = (item:Scheduled) => <article key={item.source+":"+item.id}>
    <div className={s.line}><b dir="auto">{item.country}</b>{item.major && <span className={s.severity} data-level="high">Major</span>}
      {Date.parse(item.at)>now && <time className={s.gold}><Clock3 size={13} aria-hidden="true"/>{countdown(Date.parse(item.at)-now)}</time>}
    </div>
    <h3 dir="auto">{item.title}</h3>
    <div className={s.line}>{stamp(item.at)} UTC <Source url={item.url} name={item.source}/></div>
    {!open && (speech.test(item.title)
      ? <p className={s.verdict}>Result <strong data-result={Date.parse(item.at)>now?"pending":"neutral"}>{Date.parse(item.at)>now?"Pending":"Check the official statement"}</strong></p>
      : <Release item={item} now={now}/>)}
  </article>;
  return <section className={s.panel}>
    {!open && <div className={s.actions}>{["All","Major","Speeches","Results"].map(option=>
      <button key={option} aria-pressed={option===filter} onClick={()=>{setFilter(option);setLimit(30);}}>{option}</button>)}</div>}
    {filter!=="Results" && <>
      <h2><CalendarDays/> Upcoming {open && <button className={s.link} onClick={open}>Calendar <ChevronRight size={14}/></button>}</h2>
      {!upcoming.length && <p>No scheduled events available.</p>}
      {upcoming.slice(0,open ? 3 : limit).map(card)}
      {!open && upcoming.length>limit && showMore}
    </>}
    {!open && (recent.length>0 || filter==="Results") && <>
      <h2>Recent releases</h2>
      {!recent.length && <p>No published results available.</p>}
      {recent.slice(0,limit).map(card)}
      {recent.length>limit && showMore}
    </>}
  </section>;
}
function Sentiment({events}:{events:IntelEvent[]}) {
  const signals = events.filter(e=>e.category!=="health" && e.kind!=="system");
  const groups = (["bullish","mixed","neutral","bearish"] as const).map(name=>({
    name,count:signals.filter(e=>e.direction===name).length
  }));
  return <section className={s.panel}>
    <h2><Activity/> Signal sentiment</h2>
    {signals.length ? <><div className={s.bar} aria-hidden="true">{groups.map(g=><span key={g.name} data-direction={g.name} style={{flex:g.count}}/>)}</div>
    <div className={s.legend}>{groups.map(g=><span key={g.name} data-direction={g.name}>{g.name} <strong>{g.count}</strong></span>)}</div></> : null}
    <p>Estimated implications across {signals.length} visible market signals.</p>
  </section>;
}
function overdue(h:Health,now:number) {
  // Pollers store the next scheduled check. Streams record a last message
  // instead. Allow enough time for a slow read and a health checkpoint.
  const expected=h.nextAttempt || h.lastSuccess || h.updatedAt;
  const elapsed=now-Date.parse(expected);
  return !Number.isFinite(elapsed) || elapsed>90_000;
}
function SourceStatus({source:h,now}:{source:Health;now:number}) {
  const failed = !!(h.failures || h.error);
  const late = overdue(h,now);
  const Icon = failed ? CircleAlert : late ? ClockAlert : h.lastSuccess ? CircleCheck : Clock3;
  const color = failed ? s.bad : late || !h.lastSuccess ? s.gold : s.good;
  const label = h.failures ? h.failures+(h.failures===1 ? " failure" : " failures") :
    failed ? "Check failed" : late ? "Check overdue" : h.lastSuccess ? "Last check passed" : "Pending";
  return <b className={s.mark+" "+color}><Icon size={14} aria-hidden="true"/>{label}</b>;
}
function ChainReadDetails({read}:{read:Health["chainRead"]}) {
  if(!read || !["PublicNode","dRPC","Blockscout"].includes(read.provider) ||
    !Number.isSafeInteger(read.records) || read.records<0)return null;
  const {provider,records,fromBlock,toBlock,at,fallback}=read;
  const range=fromBlock!==undefined && toBlock!==undefined && Number.isSafeInteger(fromBlock) &&
    Number.isSafeInteger(toBlock) && fromBlock>=0 && toBlock>=fromBlock;
  // Only surface known provider statuses. Never copy a response or request URL.
  const reason=typeof fallback==="string" &&
    /^(?:PublicNode|dRPC|Blockscout) (?:HTTP [45]\d\d|Provider cooldown|Provider queue busy)$/.test(fallback)
    ? fallback : "Primary unavailable";
  return <>
    <div><dt>Last verified provider</dt><dd>{provider}</dd></div>
    {!!fallback && <div><dt className={s.gold}>Backup used</dt><dd>{reason}</dd></div>}
    <div><dt>Logs read</dt><dd>{records.toLocaleString("en-US")}</dd></div>
    {range && <div><dt>{fromBlock===toBlock ? "Block" : "Blocks"}</dt>
      <dd>{fromBlock.toLocaleString("en-US")}{fromBlock!==toBlock && "–"+toBlock.toLocaleString("en-US")}</dd></div>}
    {typeof at==="string" && Number.isFinite(Date.parse(at)) && <div><dt>Chain time · UTC</dt><dd>{stamp(at)}</dd></div>}
  </>;
}
function Diagnostics({data:{stats,health},now,open,preview}:{data:Snapshot;now:number;open?:()=>void;preview?:boolean}) {
  const warnings = usageWarnings(stats);
  return <section className={s.panel}>
    <h2><Gauge/> News detection delay {open && <button className={s.link} onClick={open}>Sources <ChevronRight size={14}/></button>}</h2>
    <dl className={s.pairs}><div><dt>Median</dt><dd>{duration(stats.newsP50??null)}</dd></div>
      <div><dt>95th percentile</dt><dd>{duration(stats.newsP95??null)}</dd></div></dl>
    <p>{stats.newsSamples?.toLocaleString()??'No'} timed news observations in 24h, from the publisher’s timestamp to detection. Some feeds publish updates late. Each stored revision may count separately.</p>
    <h3>News detected within five minutes · 24h</h3>
    <dl className={s.pairs}>
      <div><dt>Official releases</dt><dd>{coverage(stats.officialTimely, stats.officialTimed)}</dd></div>
      <div><dt>News reports</dt><dd>{coverage(stats.reportsTimely, stats.reportsTimed)}</dd></div>
    </dl>
    <p>Excludes imports, market ticks, chain activity and timestamps without reliable precision. Detection happens before notification delivery.</p>
    {warnings.length > 0 && <div role="status" className={s.warning}>
      <CircleAlert size={18}/><span>{warnings.join(" · ")}</span>
    </div>}
    {!open && <>
      <h2>Operations</h2>
      <dl className={s.pairs}>
        <div><dt>Events · 24h</dt><dd>{stats.events.toLocaleString()}</dd></div>
        <div><dt>Queued alerts</dt><dd>{stats.alerts}</dd></div>
        <div><dt>Requests today</dt><dd>{stats.requests.toLocaleString()}</dd></div>
        <div><dt>Ingest today</dt><dd>{(stats.bytes/1e6).toFixed(2)} MB</dd></div>
        <div><dt>Storage</dt><dd>{(stats.dbBytes/1e6).toFixed(2)} MB</dd></div>
        <div><dt>Failed alerts · 24h</dt><dd className={stats.failed ? s.bad : undefined}>{stats.failed ?? 0}</dd></div>
        {!preview && <div><dt>Worker compute estimate · month</dt><dd>{stats.monthlyUsd==null ? "Unknown" : "$"+stats.monthlyUsd.toFixed(2)}</dd></div>}
      </dl>
      {!preview && <p>Estimate uses sampled worker RAM and CPU at Railway container rates. Excludes traffic, storage and plan credits.</p>}
      {stats.limits ? <>
        <h3>Worker limits</h3>
        <dl className={s.pairs}>
          <div><dt>Requests per UTC day</dt><dd>{stats.limits.maxCalls.toLocaleString()}</dd></div>
          <div><dt>Intake per UTC day</dt><dd>{(stats.limits.maxBytes / 1e6).toFixed(2)} MB</dd></div>
          <div><dt>Intelligence storage</dt><dd>{(stats.limits.maxStorage / 1e6).toFixed(2)} MB</dd></div>
        </dl>
        <p>Warnings start at 80% of these worker limits. Provider billing and overall database capacity are tracked separately.</p>
      </> : <p>Worker limits unavailable.</p>}
      <p>Worker heartbeat · {stamp(stats.workerAt)} UTC</p>
      <h2>Source health</h2>
      <p>The check gap is the interval between successful reads. Publication age refers to the newest dated item in the latest feed or index sample. A quiet source may have older headlines.</p>
      {!health.length && <p>No source checks available.</p>}
      {[...health].sort((a,b)=>b.failures-a.failures || Number(overdue(b,now))-Number(overdue(a,now))).map(h=><article key={h.name}>
        <div className={s.line}><h3 dir="auto">{h.name}</h3>
          <SourceStatus source={h} now={now}/>
        </div>
        {h.error && <p dir="auto">{h.error}</p>}
        <dl className={s.pairs}>
          <div><dt>Last success · UTC</dt><dd>{stamp(h.lastSuccess)}</dd></div>
          <div><dt>Time since last success</dt><dd>{duration(sampleAge(h.lastSuccess,now))}</dd></div>
          <div><dt>Next attempt · UTC</dt><dd>{stamp(h.nextAttempt)}</dd></div>
          <ChainReadDetails read={h.chainRead}/>
          {h.refreshFloorSec != null && Number.isFinite(h.refreshFloorSec) && h.refreshFloorSec>0 && <>
            <div><dt>Feed minimum</dt><dd>{h.refreshFloorSec} s</dd></div>
            <div><dt>Last check gap</dt><dd>{h.pollGapSec!=null && Number.isFinite(h.pollGapSec) && h.pollGapSec>=0 ? h.pollGapSec+" s" : "Unavailable"}</dd></div>
            <div><dt>Latest publication · UTC</dt><dd>{stamp(h.latestPublication??null)}</dd></div>
            <div><dt>Publication age</dt><dd>{duration(sampleAge(h.latestPublication,now))}</dd></div>
            {h.refreshFloorSec>300&&<div><dt>Polling interval</dt><dd>Over five minutes</dd></div>}
          </>}
          <div><dt>Requests</dt><dd>{h.requests}</dd></div>
          <div><dt>Ingest</dt><dd>{(h.bytes/1e6).toFixed(2)} MB</dd></div>
        </dl>
      </article>)}
    </>}
  </section>;
}

const testMessages = {
  pending:"Test waiting for provider acceptance. Close the app and lock the enrolled device.",
  accepted:"The push provider accepted the test. Check the enrolled device to verify receipt.",
  failed:"The test attempt failed. Check notification settings and the worker before retrying.",
  expired:"The test expired without confirmed provider acceptance. Check the worker before retrying.",
};
type Preference = {sensitivity:Sensitivity} | {push:boolean} | {test:true};
function Alerts({data, refresh, denied, preview}:{data: Snapshot;refresh:()=>void;denied:()=>void;preview:boolean}) {
  const [busy,setBusy] = useState(false);
  const [notice,setNotice] = useState("");
  const [previousTest,setPreviousTest] = useState<string>();
  const test = !preview && data.push ? data.pushTest : undefined;
  // Hide a prior acceptance immediately after queueing a new test, including
  // while a refresh is still pending. Only the server can report its outcome.
  const justQueued = data.push && previousTest === (test?.queuedAt ?? "");
  const request = useRef<AbortController|null>(null);
  useEffect(()=>()=>request.current?.abort(),[]);
  const issue = preview ? null : deviceIssue();
  async function save(change:Preference) {
    if (preview || busy) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setNotice("");
    setPreviousTest(undefined);
    try {
      const enrolling = "push" in change && change.push;
      const subscription = enrolling && data.vapidKey ? await registerDevice(data.vapidKey,controller.signal) : undefined;
      controller.signal.throwIfAborted();
      const {response,body} = await requestJson(endpoint,controller.signal,{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({...change, subscription})});
      if (deniedResponse(response)) {denied(); return;}
      if (response.status===429 && "test" in change) {
        setNotice("Test unavailable. Check your enrollment and allow 30 seconds between tests.");
        return;
      }
      if (!response.ok || !body.ok) throw new Error();
      if (controller.signal.aborted) return;
      if ("test" in change) setPreviousTest(test?.queuedAt ?? "");
      else setNotice("Preference saved.");
      refresh();
    } catch {
      if (!controller.signal.aborted) {
        const cause = "push" in change && change.push ? deviceIssue() : null;
        setNotice(cause || "Unable to confirm this change. Check settings before retrying.");
      }
    } finally { if (!controller.signal.aborted) setBusy(false); }
  }
  return <section className={s.panel}>
    <h2><SlidersHorizontal/> Alert sensitivity</h2>
    <p>Maximum includes early signals. Other levels limit market alerts to the selected severity and above.</p>
    <div className={s.actions}>{levels.map(level=>
      <button key={level} aria-pressed={data.sensitivity===level} disabled={preview || busy} onClick={()=>save({sensitivity:level})}>{level}</button>)}</div>
    <h2><Bell/> Private Web Push</h2>
    {preview ? <p>This preview is read-only. Notification settings and device enrollment are unavailable.</p> : <>
    <p>{data.push ? "One device enrolled. Enabling this device replaces the existing registration." : "No active device."} Alerts use generic lock screen text and require an active owner session. A new sign-in ends other sessions. Re-enable this device after signing in again or when your session expires. Major event reminders are scheduled 60, 15 and 5 minutes ahead.</p>
    <p>On iPhone, use iOS 16.4 or newer. Add Alpha Traders to your Home Screen, open it there and allow notifications. Delivery depends on your network, permissions and Focus settings.</p>
    {(!data.vapidKey || issue) && <p className={s.gold}>{!data.vapidKey ? "Push signing is unavailable." : issue}</p>}
    </>}
    <div className={s.actions}>
      <button className={s.primary} disabled={preview || busy || !data.vapidKey || !!issue} onClick={()=>save({push:true})}>Enable this device</button>
      {data.push && <>
        <button disabled={preview || busy || !data.vapidKey} onClick={()=>save({test:true})}>Send test in 30 seconds</button>
        <button disabled={preview || busy} onClick={()=>save({push:false})}>Disable alerts</button>
      </>}
    </div>
    <div role="status" aria-atomic="true">
      {busy ? <p>Working…</p> : <>
        {notice && <p>{notice}</p>}
        {justQueued ? <p>Test queued with a 30-second delay. Close the app and lock the enrolled device now to verify delivery.</p>
          : test && <p>Latest test · Queued <time dateTime={test.queuedAt}>{stamp(test.queuedAt)} UTC</time><br/>
            {testMessages[test.status]}</p>}
      </>}
    </div>
  </section>;
}

export default function Dashboard({preview=false,local=false}:{preview?:boolean;local?:boolean}={}) {
  const [tab,setTab] = useState<Tab>("Feed");
  const [search,setSearch] = useState("");
  const [q,setQ] = useState("");
  const [category,setCategory] = useState("");
  const [severity,setSeverity] = useState("");
  const [cursor,setCursor] = useState("");
  const [result,setResult] = useState<{key:string;value:Snapshot;received:number;offset:number}>();
  const [offline,setOffline] = useState(false);
  const [locked,setLocked] = useState(false);
  const [revision,setRevision] = useState(0);
  const [deviceNow,setDeviceNow] = useState(0);
  const refresh = () => setRevision(n=>n+1);
  const key = new URLSearchParams(Object.entries({q,category,severity,cursor}).filter(([,v])=>v)).toString();
  // Limit how long an outage may keep private data visible between successful
  // session checks. The retry loop can repopulate it after reauthorization.
  const currentResult = result && Math.abs(deviceNow-result.received)<90_000 ? result : undefined;
  const data = currentResult?.value;
  // Only displayed instants and freshness use server time. Session expiry and
  // retry deadlines stay on the device clock even when the offset changes.
  const now = deviceNow + (currentResult?.offset ?? 0);
  const fresh = result?.key === key;
  const heartbeatAge = now-Date.parse(data?.stats.workerAt ?? "");
  const active = heartbeatAge >= -10_000 && heartbeatAge < 90_000;
  const failing = data?.health.filter(h=>h.error || h.failures || overdue(h,now)).length ?? 0;
  useEffect(()=>{
    if (search.trim()===q) return;
    const timer=setTimeout(()=>{setQ(search.trim());setCursor("");},350);
    return ()=>clearTimeout(timer);
  },[search,q]);
  useEffect(()=>{
    setDeviceNow(Date.now());
    const clock=setInterval(()=>{if (!document.hidden) setDeviceNow(Date.now());},1000);
    const lock=()=>{setLocked(true);setResult(undefined);};
    window.addEventListener("alpha-auth-signed-out",lock);
    return ()=>{clearInterval(clock);window.removeEventListener("alpha-auth-signed-out",lock);};
  },[]);
  useEffect(()=>{
    if (locked) {setResult(undefined);return;}
    let current:AbortController|undefined;
    let timer:ReturnType<typeof setTimeout>;
    let suspended=false;
    function cancel() { current?.abort(); clearTimeout(timer); }
    // A mobile PWA or a bfcache entry can outlive the session. Clear the
    // snapshot before suspension, then wait for a fresh authorized response.
    function suspend() {
      suspended=true;
      cancel();
      setResult(undefined);
    }
    function resume() {
      if (document.hidden) { suspend();return; }
      if (!suspended) return;
      suspended=false;
      setDeviceNow(Date.now());
      void read();
    }
    function restore(event:PageTransitionEvent) {
      if (event.persisted && !suspended) suspend();
      resume();
    }
    async function read() {
      cancel();
      if (document.hidden) { suspend();return; }
      const controller = new AbortController();
      current = controller;
      let delay = 8000;
      try {
        const {response,headersAt,body} = await requestJson(endpoint+(key ? "?"+key : ""),controller.signal);
        if (deniedResponse(response)) {
          if (!controller.signal.aborted) {setLocked(true);setResult(undefined);}
          return;
        }
        if (!response.ok) {
          delay = Math.max(15000,(Number(response.headers.get("retry-after"))||0)*1000);
          throw new Error();
        }
        const value:Snapshot = body;
        if (!value.stats || ![value.events,value.quotes,value.calendar,value.health].every(Array.isArray)) throw new Error();
        if (!controller.signal.aborted) {
          const received=Date.now();
          const offset=newsClockOffset(response.headers.get("X-Alpha-News-Time"),headersAt);
          setResult({key,value,received,offset});setOffline(false);setDeviceNow(received);
        }
      } catch {
        if (!controller.signal.aborted) setOffline(true);
      } finally {
        if (!controller.signal.aborted) timer=setTimeout(read,delay);
      }
    }
    void read();
    document.addEventListener("visibilitychange",resume);
    window.addEventListener("pagehide",suspend);
    window.addEventListener("pageshow",restore);
    return ()=>{
      cancel();
      document.removeEventListener("visibilitychange",resume);
      window.removeEventListener("pagehide",suspend);
      window.removeEventListener("pageshow",restore);
    };
  },[key,revision,locked]);
  const clear=()=>{setSearch("");setQ("");setCategory("");setSeverity("");setCursor("");};
  const page=useRef<HTMLDivElement>(null);
  const navigate=(name:Tab)=>{setTab(name);page.current?.scrollIntoView?.({block:"start"});};
  if (locked) return <div dir="ltr" className={s.shell}><p role="alert">Owner authorization required. Sign in again to continue.</p></div>;
  return <div lang="en" dir="ltr" className={s.shell} ref={page}>
    {preview && <div className={s.warning} role="note">{local ? "Self-hosted · Read-only · Alerts disabled" : "Private preview · Runs while this workspace is awake · Alerts disabled"}</div>}
    <div className={s.brand}>
      <div>
        <span className={s.eyebrow}><LockKeyhole size={12}/> Alpha Traders · Owner</span>
        <h1>Alpha Intelligence <span>PRO</span></h1>
      </div>
      <div className={s.status}>
        <button onClick={()=>setTab("Sources")} className={offline ? s.bad : !active || failing || !data?.health.length ? s.gold : s.good}>
          <i/>{offline ? "Offline" : !data ? "Connecting" : !active ? "Worker stale" : failing ? failing+(failing===1 ? " source issue" : " source issues") : !data.health.length ? "Awaiting sources" : "Worker online"}
        </button>
        {now>0 && <time><Clock3 size={14}/>{new Date(now).toISOString().slice(11,19)} UTC</time>}
      </div>
    </div>
    {offline && <div role="alert" className={s.warning}>Connection lost. {data && "Displayed data may be stale."} <button onClick={refresh}>Retry</button></div>}
    {data && <>
      <Ticker quotes={data.quotes} now={now} open={()=>setTab("Markets")}/>
      <nav aria-label="Intelligence views" className={s.tabs}>
        {(Object.keys(tabs) as Tab[]).map(name=>{
          const Icon = tabs[name];
          return <button key={name} onClick={()=>setTab(name)} aria-current={tab===name ? "page" : undefined}><Icon size={17}/>{name}</button>;
        })}
      </nav>
      {tab==="Feed" && <div className={s.grid}>
        <section className={s.panel}>
          <h2>Intelligence feed <button className={s.link} onClick={()=>setTab("Alerts")}><Bell size={14}/>{data.sensitivity}</button></h2>
          <div className={s.controls}>
            <label><Search size={16}/><input aria-label="Search events" type="search" placeholder="Search events" maxLength={80}
              value={search} onChange={e=>setSearch(e.target.value)}/></label>
            <select aria-label="Category" value={category} onChange={e=>{setCategory(e.target.value);setCursor("");}}>
              <option value="">All categories</option>{Object.entries(categories).map(([v,label])=><option key={v} value={v}>{label}</option>)}
            </select>
            <select aria-label="Severity" value={severity} onChange={e=>{setSeverity(e.target.value);setCursor("");}}>
              <option value="">All severities</option>
              {["critical","high","moderate","early-signal"].map(v=><option key={v} value={v}>{v.replace("-"," ")}</option>)}
            </select>
          </div>
          <div className={s.caption}><span>{cursor ? "History" : "Latest"} · UTC · Estimated impact / 100</span>
            {(category || q || severity || cursor) && <button className={s.link} onClick={clear}>Reset</button>}
          </div>
          {!fresh ? <p>{offline ? "Refresh unavailable." : "Updating…"}</p> : <>
            {!data.events.length && <p>No events in this view.</p>}
            {data.events.map(e=><EventRow key={e.id} event={e}/>)}
            {(cursor || data.next) && <div className={s.actions}>
              {cursor && <button onClick={()=>{setCursor("");navigate("Feed");}}>Latest events</button>}
              {data.next && <button onClick={()=>{setCursor(data.next!);navigate("Feed");}}>Older events <ChevronRight size={14}/></button>}
            </div>}
          </>}
        </section>
        <aside>
          <Sentiment events={fresh ? data.events : []}/>
          <Agenda calendar={data.calendar} now={now} open={()=>navigate("Calendar")}/>
          <Diagnostics preview={preview} data={data} now={now} open={()=>navigate("Sources")}/>
        </aside>
      </div>}
      {tab==="Markets" && <Markets quotes={data.quotes} now={now}/>}
      {tab==="Calendar" && <Agenda calendar={data.calendar} now={now}/>}
      {tab==="Sources" && <Diagnostics preview={preview} data={data} now={now}/>}
      {tab==="Alerts" && !preview && !active && <p className={s.warning}>Worker heartbeat unavailable. Alerts and tests may be delayed or missed.</p>}
      {tab==="Alerts" && <Alerts preview={preview} data={data} refresh={refresh} denied={()=>setLocked(true)}/>}
    </>}
    {!data && !offline && <p role="status">Connecting to the intelligence service…</p>}
  </div>;
}
