import { BREAKING_WINDOW, isCurrentAlert, hasPlaceholderTime } from "./news-policy";
import type { Pool } from "pg";
import { memberNames, memberCurrent, memberStory, type BriefItem, type Candidate } from "./brief";
import { publicSignal, signalNames } from "./member-signals";
import { canBenchmark, observedBtc } from "./observed";
import type { Quote, Scheduled } from "./types";

import type { Headline } from "./bulletin";

export type WeekPage={bulletins?:Headline[];stories:BriefItem[];arrivals?:BriefItem[];reports?:BriefItem[];delayed:boolean;next:string|null};
export type Ticker={highlights:BriefItem[];delayed:boolean};
export type ContextBoard = { releases: BriefItem[]; agenda: Scheduled[]; delayed: boolean };
export type Board=ContextBoard|WeekPage|Ticker|{quotes:Quote[];delayed:boolean}|{calendar:Scheduled[];delayed:boolean};
type Slice={view:"week";today?:boolean;start:number;end:number;cursor:string;topic:string;high:boolean;search:string};
type Selection=Slice|{view:"markets"|"calendar"|"ticker"|"breaking"|"context"};
const day=86400000;
const pageSize=80, scanSize=160;
const allowedNames=[...memberNames,...signalNames];
const iso=(value:unknown):value is string=>typeof value==="string"&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value)&&
  Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value;

export function selection(params:URLSearchParams,now=Date.now()):Selection {
  const view=params.get("view");
  if(view==="context"||view==="breaking"||view==="markets"||view==="calendar"||view==="ticker")return {view};
  const start=Number(params.get("start")),end=Number(params.get("end"));
  const cursor=params.get("cursor")||"", topic=params.get("topic")||"all", search=(params.get("q")||"").trim();
  // Local calendar boundaries can include a 23 or 25 hour day.
  if(view!=="week"||![start,end].every(Number.isSafeInteger)||start<now-16*day||end>now+8*day||
    start>=end||end-start>8*day||!["all","crypto","world","social","chain","liquidation"].includes(topic)||
    (cursor&&!/^\d{13}_[a-f0-9]{64}$/.test(cursor))||search.length>64||/[\p{Cc}]/u.test(search))throw new RangeError();
  const today=params.get("today")==="1"&&start<=now&&end>now&&end-start>=23*3600000&&end-start<=25*3600000;
  return {view,start,end,cursor,topic,search,high:params.get("high")==="1",...(today?{today:true}:{})};
}

type Row=Candidate & {current?:boolean;historical?:boolean;direction?:string;confidence?:string;before?:unknown;after?:unknown;detectedAt?:string;beforeAt?:string;afterAt?:string};
export function weeklyItem(r:Row,now:number):BriefItem|null{
  if(!iso(r?.published)||Date.parse(r.published)>now||Date.parse(r.published)<now-16*day||
    typeof r.title!=="string"||!r.title.trim()||r.title.length>500||!r.id||!/^[a-f0-9]{64}$/.test(r.id)||
    !["confirmed","developing","unconfirmed"].includes(r.status)||typeof r.score!=="number"||
    !Number.isInteger(r.score)||r.score<0||r.score>100||r.severity!==(r.score>=85?"critical":r.score>=65?"high":r.score>=40?"moderate":"early-signal"))return null;
  const item=memberStory(r,now,true)??publicSignal(r,now);
  if(!item)return null;
  item.score=r.score;
  if(!item.status)item.status=r.status==="confirmed"?"confirmed":r.status==="developing"?"developing":"unconfirmed";
  if(item.status==="unconfirmed")item.confidence="low";
  else if(r.confidence==="high"||r.confidence==="medium"||r.confidence==="low")
    item.confidence=item.status==="developing"&&r.confidence==="high"?"medium":r.confidence;
  if(item.status!=="unconfirmed"&&(r.direction==="bullish"||r.direction==="bearish"||r.direction==="mixed"||r.direction==="neutral"))
    item.direction=r.direction;
  // Compute an observation from the two measured ticks. No raw publisher
  // payload, link parameters, dashboard notes or account state cross this API.
  const reaction=item.status!=="unconfirmed"&&!hasPlaceholderTime(item.source,item.publishedAt)&&canBenchmark(r)&&observedBtc(r,now);
  if(reaction)item.reaction=reaction;
  return item;
}

const calendarSources=new Map<string,[string,string]>([
  ["Bank of Japan calendar",["JP","www.boj.or.jp"]],["ECB calendar",["Euro area","www.ecb.europa.eu"]],
  ["RBA calendar",["AU","www.rba.gov.au"]],["Federal Reserve calendar",["US","www.federalreserve.gov"]],
  ["BLS calendar",["US","www.bls.gov"]],["UK ONS calendar",["GB","www.ons.gov.uk"]],["BEA calendar",["US","www.bea.gov"]],
]);
export function publicRelease(row:Scheduled):Scheduled|null{
  const origin=calendarSources.get(row?.source);
  if(!origin||row.country!==origin[0]||typeof row.major!=="boolean"||typeof row.url!=="string"||row.url.length>2048||
    typeof row.id!=="string"||!/^[a-f0-9]{64}$/.test(row.id)||typeof row.title!=="string"||!row.title.trim()||row.title.length>256||!iso(row.at))return null;
  let url:URL;
  try{url=new URL(row.url);}catch{return null;}
  if(url.origin!=="https://"+origin[1]||url.username||url.password)return null;
  const result:Scheduled={id:row.id,title:row.title,source:row.source,url:url.origin+url.pathname,
    at:row.at,country:row.country,major:row.major};
  for(const key of ["actual","forecast","previous"] as const){
    const value=row[key];
    if(key==="actual"&&Date.parse(row.at)>Date.now())continue;
    // The private calendar may attach licensed consensus to an official
    // release. Keep it private, including on rows retained after opt-out.
    if(typeof value==="string"&&value.trim()&&value.length<=96&&!/\(Trading Economics\)/i.test(value))result[key]=value;
  }
  return result;
}
const venues=new Map<string,[RegExp,RegExp]>([
  ["Binance spot",[/^[A-Z0-9]{2,12}$/,/^USDT$/]],["Bybit",[/^(?:BTC|ETH|SOL)-PERP$/,/^USDT$/]],
  ["Kraken",[/^USD[TC]$/,/^USD$/]],["Gold API",[/^XAU$/,/^USD$/]],
  ["Alternative.me",[/^Fear & Greed$/,/^pts$/]],["FRED daily",[/^(?:S&P 500|Nasdaq|WTI)$/,/^(?:USD|pts)$/]],
  ["Frankfurter daily",[/^(?:USD\/[A-Z]{3}|DXY proxy)$/,/^(?:[A-Z]{3}|pts)$/]],
]);
export function publicQuote(q:Quote):Quote|null{
  const pair=venues.get(q?.source);
  if(!pair||typeof q.symbol!=="string"||typeof q.currency!=="string"||!pair[0].test(q.symbol)||!pair[1].test(q.currency)||
    (q.source.endsWith(" daily")?!iso(q.at+"T00:00:00.000Z"):!iso(q.at))||
    Date.parse(q.at)>Date.now()+10000||!Number.isFinite(q.price)||(q.symbol==="Fear & Greed"?q.price<0||q.price>100:q.price<=0))return null;
  if(q.source==="Frankfurter daily"&&(q.symbol==="DXY proxy"?"pts":q.symbol.slice(4))!==q.currency)return null;
  if(q.source==="FRED daily"&&(q.symbol==="WTI"?"USD":"pts")!==q.currency)return null;
  const quote:Quote={symbol:q.symbol,at:q.at,source:q.source,price:q.price,currency:q.currency};
  for(const key of ["changePct","volatilityPct","fundingPct","openInterest"] as const)
    if(Number.isFinite(q[key]))quote[key]=q[key];
  return quote;
}

// Only these candidate fields are needed to construct a public story.
const storyFields=`id,payload->>'headline' title,payload->>'url' url,payload->>'source' source,
  payload->>'kind' kind,payload->>'status' status,payload->>'category' category,
  payload->>'severity' severity,payload->>'publishedAt' published,payload->'score' score,
  payload->'notionalUsdt' amount,payload->>'liquidationSide' side,payload->'assets'->>0 symbol,
  payload->>'confidence' confidence,payload->>'direction' direction,payload->>'detectedAt' as "detectedAt",
  payload#>'{btcBaseline,price}' as before,payload#>'{btcFollowup,price}' as after,
  payload#>>'{btcBaseline,at}' as "beforeAt",payload#>>'{btcFollowup,at}' as "afterAt"`;

// Group only validated publisher articles with the same original time.
// Keep measurements, live incident revisions and rolling releases separate.
function firstArticle(item:BriefItem, seen:Set<string>) {
  if(!["Al Jazeera","BBC Business","BBC World","DW World","CoinDesk"].includes(item.source))return true;
  // DW can change the language-specific slug while retaining its article number.
  const path=item.url.replace(/\/$/,"");
  const key=(item.source==="DW World"?"dw:"+path.split("/").at(-1):path)+" "+item.publishedAt;
  if(seen.has(key))return false;
  seen.add(key);
  return true;
}

// The ticker is independent of page filters. One bounded read keeps the
// navigation lightweight even when there are many rejected rows.
async function ticker(pool:Pool):Promise<Ticker>{
  const now=Date.now();
  const start=new Date(now-7*day).toISOString();
  const {rows}=await pool.query(`select ${memberCurrent} as current,c.*
    from alpha_intelligence.runtime r left join lateral (
      select ${storyFields}
      from alpha_intelligence.events
      where payload->>'kind' in ('official','measurement','report')
        and payload->>'source'=any($3::text[])
        and payload->>'publishedAt'>=$1 and payload->>'publishedAt'<=$2
        and payload->>'severity' in ('high','critical')
        and payload->>'status' in ('confirmed','developing')
      order by payload->>'publishedAt' desc,id desc limit 48
    ) c on true order by published desc,id desc`,[start,new Date(now).toISOString(),allowedNames]);
  const highlights:BriefItem[]=[];
  const articles=new Set<string>();
  for(const row of rows){
    const item=weeklyItem(row,now);
    if(!item||item.publishedAt<start||(item.status!=="confirmed"&&item.status!=="developing")||
       (item.severity!=="high"&&item.severity!=="critical"))continue;
    if(!firstArticle(item,articles))continue;
    highlights.push(item);
    if(highlights.length===6)break;
  }
  return {highlights,delayed:rows[0]?.current!==true};
}

// Match the worker's immutable SEC identities. Distinct numbered notices
// may have the same title, while a correction can change the caption.
function announcementKey(item:BriefItem) {
  const url=item.url.replace(/\/$/,"");
  if((item.source==="SEC litigation"&&/^https:\/\/www\.sec\.gov\/enforcement-litigation\/litigation-releases\/lr-\d{1,8}$/.test(url))||
    (item.source==="SEC releases"&&/^https:\/\/www\.sec\.gov\/newsroom\/press-releases\/\d{4}-\d{1,6}(?:-[a-z\d-]+)?$/.test(url)))return url;
  return item.source+" "+item.title.normalize("NFKC").trim().toLowerCase().replace(/\s+/gu," ").replace(/[.!]+$/,"");
}

// Only fresh primary announcements and exceptional measured moves qualify.
// Never turn a backfill, developing report or delayed snapshot into a live alert.
export async function breaking(pool: Pool): Promise<WeekPage> {
  const now = Date.now();
  const { rows } = await pool.query(`select ${memberCurrent} as current,c.*
    from alpha_intelligence.runtime r left join lateral (
      select ${storyFields},payload ? 'backfill' as historical
      from alpha_intelligence.events
      where detected >= now() - interval '15 minutes'
        and payload->>'publishedAt' between $1 and $2
        and payload->>'source'=any($3::text[])
        and payload->>'status'='confirmed'
        and (payload->>'kind'='official' or
          (payload->>'kind'='measurement' and payload->>'severity'='critical'))
        and payload->>'severity' in ('high','critical')
        and not (payload ? 'backfill')
      order by payload->>'publishedAt' desc,id desc limit 64
    ) c on true order by published desc,id desc`,
    [new Date(now - BREAKING_WINDOW).toISOString(), new Date(now).toISOString(), allowedNames]);
  const delayed = rows[0]?.current !== true;
  const stories: BriefItem[] = [];
  const seen = new Set<string>();
  if (!delayed) for (const row of rows) {
    if (row.historical !== false || !iso(row.detectedAt) || !iso(row.published) ||
        row.detectedAt < row.published || Date.parse(row.detectedAt) > now ||
        (row.kind !== "official" && !(row.kind === "measurement" && row.severity === "critical"))) continue;
    const item = weeklyItem(row, now);
    if (!item || !isCurrentAlert(item, now)) continue;
    const key = row.kind === "measurement" ? item.id : announcementKey(item);
    if (seen.has(key)) continue;
    seen.add(key);
    stories.push(item);
  }
  return { delayed, stories, next: null };
}

async function weekly(pool:Pool,params:Slice):Promise<WeekPage>{
  const {start,end,topic,search,high,cursor}=params;
  const parts=cursor.split("_");
  const started=Date.now();
  const until=new Date(Math.min(end,started+1)).toISOString();
  const boundary=cursor?new Date(Number(parts[0])).toISOString():until;
  // Revisit the cursor's timestamp only to seed identities of public rows
  // already delivered. An actual ID contains only lowercase hex characters.
  let stamp=boundary,key=cursor?"g":"",delayed=false;
  const stories:BriefItem[]=[];
  const articles=new Set<string>();
  const arrivals:BriefItem[]=[];
  const reports:BriefItem[]=[];
  const showReports=params.today&&!cursor&&topic==="all"&&!high&&!search;
  const accepts=(item:BriefItem)=>!search||(item.title+" "+item.source).toLowerCase().includes(search.toLowerCase());
  function arrivalType(row:Row,item:BriefItem,now:number){
    if(cursor||row.current!==true||row.historical!==false||!iso(row.detectedAt)||
       (row.kind!=="official"&&row.kind!=="report")||item.status==="unconfirmed"||
       !["news","politics","macro","security","regulation"].includes(row.category)||
       hasPlaceholderTime(row.source,item.publishedAt))return false;
    const detected=Date.parse(row.detectedAt),published=Date.parse(item.publishedAt);
    if(detected>now||detected<published||now-detected>=15*60_000||now-published>=day)return false;
    if(detected-published>5*60_000)return "late";
    // A timely report may already be below the 80-item page after a burst.
    // Keep the same one-minute display grace as Today, never across midnight.
    return showReports&&published>=start&&published<end&&now-published<=6*60_000?"timely":false;
  };
  function finish(next:string|null):WeekPage{
    const result:WeekPage={delayed,stories,next};
    if(!delayed&&(arrivals.length||(next&&reports.length))){
      const ids=new Set(stories.map(s=>s.id));
      // The scan may have seen an 81st article only to establish next.
      // Suppress supplements only when the article actually made the page.
      const emitted=new Set<string>();
      for(const story of stories)firstArticle(story,emitted);
      const unique=(item:BriefItem)=>{
        if(ids.has(item.id)||!firstArticle(item,emitted))return false;
        ids.add(item.id);
        return true;
      };
      const extra=arrivals.filter(unique).slice(0,2);
      if(extra.length)result.arrivals=extra;
      if(next&&reports.length){
        const recent=reports.filter(unique).slice(0,2);
        if(recent.length)result.reports=recent;
      }
    }
    return result;
  }
  const filters=`payload->>'source'=any($8::text[])
        and (not $5::boolean or payload->>'severity' in ('high','critical'))
        and case $6::text when 'all' then true
          when 'social' then payload->>'kind'='social'
          when 'chain' then payload->>'category' in ('flows','whale') or (payload->>'category'='stablecoin' and payload->>'source'<>'Kraken')
          when 'liquidation' then payload->>'category'='liquidation'
          when 'crypto' then payload->>'source'<>'Gold API'
            and payload->>'category' in ('stablecoin','price','derivatives','liquidation','flows','whale','security')
            or payload->>'source' in ('CoinDesk','Chainalysis')
          when 'world' then payload->>'source'='Gold API' or payload->>'category' in ('news','macro','politics','regulation')
            and payload->>'source' not in ('CoinDesk','Chainalysis') else false end
        and ($7::text='' or strpos(lower(concat_ws(' ',payload->>'headline',payload->>'source')),lower($7))>0)`;
  // Read only a small recent detection window alongside the normal page.
  // Never mix these rows into the publication-based seek or page size.
  const publisherFilter=`not (payload ? 'backfill') and payload->>'kind' in ('official','report')
        and payload->>'status' in ('confirmed','developing')
        and payload->>'category' in ('news','politics','macro','security','regulation')
        and ${filters}`;
  const recent=params.today&&!cursor?`union all (
      select ${storyFields},payload ? 'backfill' as historical,true as arrival,false as timely
      from alpha_intelligence.events
      where detected>now()-interval '15 minutes' and detected<=now() and latency>300000
        and ${publisherFilter}
      order by detected desc,id desc limit 24)`:"";
  // Bound this independently so timely reports never displace late arrivals.
  const timely=showReports?`union all (
      select ${storyFields},payload ? 'backfill' as historical,true as arrival,true as timely
      from alpha_intelligence.events
      where detected>=now()-interval '6 minutes' and detected<=now() and latency between 0 and 300000
        and payload->>'publishedAt'>=$1 and payload->>'publishedAt'<$2
        and ${publisherFilter}
      order by payload->>'publishedAt' desc,id desc limit 24)`:"";
  for(let page=0;page<16;page++){
    if(page&&Date.now()-started>=8000)throw new Error("Member archive time budget");
    const result=await pool.query(`select ${memberCurrent} as current,c.*
    from alpha_intelligence.runtime r left join lateral (
      (select ${storyFields},payload ? 'backfill' as historical,false as arrival,false as timely
       from alpha_intelligence.events
       where payload->>'kind' in ('official','measurement','report','social')
        and ${filters}
        and payload->>'publishedAt'>=$1 and payload->>'publishedAt'<$2
        and (payload->>'publishedAt',id)<($3,$4)
       order by payload->>'publishedAt' desc,id desc limit ${scanSize})
      ${page===0?recent+timely:""}
    ) c on true order by arrival desc,case when arrival and not timely then "detectedAt" end desc,published desc,id desc`,
      [new Date(start).toISOString(),until,stamp,key,high,topic,search,allowedNames]);
    delayed ||= result.rows[0]?.current!==true;
    const now=Date.now();
    const rows=result.rows.filter(row=>!row.arrival);
    if(!page&&recent&&!delayed)for(const row of result.rows){
      if(!row.arrival)continue;
      const item=weeklyItem(row,now);
      if(!item||!accepts(item))continue;
      const type=arrivalType(row,item,now);
      if(type==="late"&&!row.timely)arrivals.push({...item,lateArrival:true});
      if(type==="timely"&&row.timely)reports.push(item);
    }
    for(const row of rows){
      const item=weeklyItem(row,now);
      if(!item||!accepts(item)||!firstArticle(item,articles))continue;
      if(cursor&&item.publishedAt===boundary&&item.id>=parts[1])continue;
      if(arrivalType(row,item,now)==="late")item.lateArrival=true;
      if(stories.length===pageSize){
        const last=stories[pageSize-1];
        return finish(Date.parse(last.publishedAt)+"_"+last.id);
      }
      stories.push(item);
    }
    if(rows.length<scanSize)return finish(null);
    const last=rows[scanSize-1];
    stamp=last.published;
    key=last.id;
  }
  throw new Error("Member archive query limit");
}

// Use the same provider freshness guard for both the calendar and its
// upcoming events in Markets. Only the aggregate flag leaves the server.
const calendarsCurrent=(parameter:"$1"|"$4")=>`(select count(*)=cardinality(${parameter}::text[]) from alpha_intelligence.health
      where name=any(${parameter}::text[]) and payload->>'failures'='0'
        and payload->>'lastSuccess' collate "C" between
          to_char((now()-interval '140 minutes') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') and
          to_char((now()+interval '10 seconds') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        and payload->>'nextAttempt' collate "C" between
          to_char((now()-interval '90 seconds') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') and
          to_char((now()+interval '140 minutes') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    )`;

// Limit commentary to primary releases and official scheduled events.
// Use one shared snapshot for the whole board, never a request per instrument.
async function context(pool: Pool): Promise<ContextBoard> {
  const now=Date.now();
  const { rows }=await pool.query(`select ${memberCurrent} and ${calendarsCurrent("$4")} as current,
    (select json_agg(story) from (
      select ${storyFields} from alpha_intelligence.events
      where detected >= now() - interval '24 hours' and payload->>'kind'='official'
        and payload->>'source'=any($1::text[]) and payload->>'status'='confirmed'
        and payload->>'severity' in ('high','critical')
        and payload->>'publishedAt' between $2 and $3
      order by payload->>'publishedAt' desc limit 24
    ) story) as releases,
    (select json_agg(upcoming.payload) from (
      select payload from alpha_intelligence.calendar
      where at > now() and at < now()+interval '8 days' and payload->>'major'='true'
        and payload->>'source'=any($4::text[])
      order by at limit 24
    ) upcoming) as agenda from alpha_intelligence.runtime r limit 1`,
    [allowedNames,new Date(now-day).toISOString(),new Date(now).toISOString(),[...calendarSources.keys()]]);
  const row=rows[0];
  const releases: BriefItem[] = (row?.releases ?? []).map((r: Row)=>weeklyItem(r,now))
    .filter((i: BriefItem|null)=>i?.status==="confirmed"&&i.confidence==="high"&&Date.parse(i.publishedAt)>=now-day);
  const agenda: Scheduled[] = (row?.agenda ?? []).map(publicRelease)
    .filter((e: Scheduled|null)=>e?.major&&Date.parse(e.at)>now&&Date.parse(e.at)<now+8*day);
  return { releases, agenda, delayed: row?.current!==true };
}

export async function readBoard(pool:Pool,request:Selection):Promise<Board>{
  if(request.view==="context")return context(pool);
  if(request.view==="breaking")return breaking(pool);
  if(request.view==="week")return weekly(pool,request);
  if(request.view==="ticker")return ticker(pool);
  if(request.view==="markets"){
    // A previous trading day's observation may be valid even over a weekend,
    // but an unsuccessful or missing hourly FRED poll is a separate warning.
    const {rows}=await pool.query(`select ${memberCurrent} as current, q.payload,
        h.payload->>'failures' as failures,h.payload->>'lastSuccess' as "lastSuccess"
      from alpha_intelligence.runtime r left join alpha_intelligence.quotes q on true
      left join alpha_intelligence.health h on q.payload->>'source'='FRED daily'
        and h.name='FRED '||(q.payload->>'symbol')
      order by q.at desc limit 128`);
    const now=Date.now();
    const quotes:Quote[]=[];
    for(const row of rows){
      const quote=publicQuote(row.payload);
      if(!quote)continue;
      if(quote.source==="FRED daily"&&(row.failures!=="0"||!iso(row.lastSuccess)||
        Date.parse(row.lastSuccess)<now-3*3600_000||Date.parse(row.lastSuccess)>now+10_000))quote.sourceDelayed=true;
      quotes.push(quote);
    }
    return {delayed:rows[0]?.current!==true,quotes};
  }
  // A healthy worker can have a disabled provider budget or a failed calendar.
  // Show only the combined freshness flag. No diagnostic rows leave the server.
  const {rows}=await pool.query(`select coalesce(r.heartbeat between now()-interval '90 seconds' and now()+interval '10 seconds',false)
    and ${calendarsCurrent("$1")} as current, c.payload from alpha_intelligence.runtime r left join alpha_intelligence.calendar c on
    c.at>=now()-interval '7 days' and c.at<now()+interval '16 days' order by c.at limit 1200`,[[...calendarSources.keys()]]);
  return {delayed:rows[0]?.current!==true,calendar:rows.map(r=>publicRelease(r.payload)).filter((e):e is Scheduled=>!!e)};
}
