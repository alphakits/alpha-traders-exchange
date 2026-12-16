import type { Pool } from "pg";
import { memberNames, memberCurrent, memberStory, type BriefItem, type Candidate } from "./brief";
import { publicSignal, signalNames } from "./member-signals";
import { canBenchmark, observedBtc } from "./observed";
import type { Quote, Scheduled } from "./types";

export type WeekPage={stories:BriefItem[];delayed:boolean;next:string|null};
export type Ticker={highlights:BriefItem[];delayed:boolean};
export type Board=WeekPage|Ticker|{quotes:Quote[];delayed:boolean}|{calendar:Scheduled[];delayed:boolean};
type Slice={view:"week";start:number;end:number;cursor:string;topic:string;high:boolean;search:string};
type Selection=Slice|{view:"markets"|"calendar"|"ticker"};
const day=86400000;
const pageSize=80, scanSize=160;
const allowedNames=[...memberNames,...signalNames];
const iso=(value:unknown):value is string=>typeof value==="string"&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value)&&
  Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value;

export function selection(params:URLSearchParams,now=Date.now()):Selection {
  const view=params.get("view");
  if(view==="markets"||view==="calendar"||view==="ticker")return {view};
  const start=Number(params.get("start")),end=Number(params.get("end"));
  const cursor=params.get("cursor")||"", topic=params.get("topic")||"all", search=(params.get("q")||"").trim();
  // Local calendar boundaries can include a 23 or 25 hour day.
  if(view!=="week"||![start,end].every(Number.isSafeInteger)||start<now-16*day||end>now+8*day||
    start>=end||end-start>8*day||!["all","crypto","world","social","chain","liquidation"].includes(topic)||
    (cursor&&!/^\d{13}_[a-f0-9]{64}$/.test(cursor))||search.length>64||/[\p{Cc}]/u.test(search))throw new RangeError();
  return {view,start,end,cursor,topic,search,high:params.get("high")==="1"};
}

type Row=Candidate & {direction?:string;confidence?:string;before?:unknown;after?:unknown;detectedAt?:string;beforeAt?:string;afterAt?:string};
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
  const reaction=item.status!=="unconfirmed"&&canBenchmark(r)&&observedBtc(r,now);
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
  for(const row of rows){
    const item=weeklyItem(row,now);
    if(!item||item.publishedAt<start||(item.status!=="confirmed"&&item.status!=="developing")||
       (item.severity!=="high"&&item.severity!=="critical"))continue;
    highlights.push(item);
    if(highlights.length===6)break;
  }
  return {highlights,delayed:rows[0]?.current!==true};
}

async function weekly(pool:Pool,params:Slice):Promise<WeekPage>{
  const {start,end,topic,search,high,cursor}=params;
  const parts=cursor.split("_");
  const until=new Date(Math.min(end,Date.now()+1)).toISOString();
  let stamp=cursor?new Date(Number(parts[0])).toISOString():until;
  let key=parts[1]||"",delayed=false;
  const stories:BriefItem[]=[];
  // Use only public rows for pagination and search matches. A batch that
  // contains rejected rows must never return a cursor derived from those rows.
  for(let page=0;page<16;page++){
    const result=await pool.query(`select ${memberCurrent} as current,c.*
    from alpha_intelligence.runtime r left join lateral (
      select ${storyFields}
      from alpha_intelligence.events
      where payload->>'kind' in ('official','measurement','report','social')
        and payload->>'source'=any($8::text[])
        and payload->>'publishedAt'>=$1 and payload->>'publishedAt'<$2
        and (payload->>'publishedAt',id)<($3,$4)
        and (not $5::boolean or payload->>'severity' in ('high','critical'))
        and case $6::text when 'all' then true
          when 'social' then payload->>'kind'='social'
          when 'chain' then payload->>'category' in ('flows','whale') or (payload->>'category'='stablecoin' and payload->>'source'<>'Kraken')
          when 'liquidation' then payload->>'category'='liquidation'
          when 'crypto' then payload->>'category' in ('stablecoin','price','derivatives','liquidation','flows','whale','security')
            or payload->>'source' in ('CoinDesk','Chainalysis')
          when 'world' then payload->>'category' in ('news','macro','politics','regulation')
            and payload->>'source' not in ('CoinDesk','Chainalysis') else false end
        and ($7::text='' or strpos(lower(concat_ws(' ',payload->>'headline',payload->>'source')),lower($7))>0)
      order by payload->>'publishedAt' desc,id desc limit ${scanSize}
    ) c on true order by published desc,id desc`,[new Date(start).toISOString(),until,
      stamp,key,high,topic,search,allowedNames]);
    delayed ||= result.rows[0]?.current!==true;
    const now=Date.now();
    for(const row of result.rows){
      const item=weeklyItem(row,now);
      if(!item||search&&!(item.title+" "+item.source).toLowerCase().includes(search.toLowerCase()))continue;
      if(stories.length===pageSize){
        const last=stories[pageSize-1];
        return {delayed,stories,next:Date.parse(last.publishedAt)+"_"+last.id};
      }
      stories.push(item);
    }
    if(result.rows.length<scanSize)return {delayed,stories,next:null};
    const last=result.rows[scanSize-1];
    stamp=last.published;
    key=last.id;
  }
  // Fail visibly if an overloaded slice cannot be scanned within the budget.
  throw new Error("Member archive query limit");
}

export async function readBoard(pool:Pool,request:Selection):Promise<Board>{
  if(request.view==="week")return weekly(pool,request);
  if(request.view==="ticker")return ticker(pool);
  if(request.view==="markets"){
    const {rows}=await pool.query(`select ${memberCurrent} as current, q.payload from alpha_intelligence.runtime r
      left join alpha_intelligence.quotes q on true order by q.at desc limit 128`);
    return {delayed:rows[0]?.current!==true,quotes:rows.map(r=>publicQuote(r.payload)).filter((q):q is Quote=>!!q)};
  }
  // A healthy worker can have a disabled provider budget or a failed calendar.
  // Show only the combined freshness flag. No diagnostic rows leave the server.
  const {rows}=await pool.query(`select coalesce(r.heartbeat between now()-interval '90 seconds' and now()+interval '10 seconds',false)
    and (select count(*)=cardinality($1::text[]) from alpha_intelligence.health
      where name=any($1::text[]) and payload->>'failures'='0'
        and payload->>'lastSuccess' collate "C" between
          to_char((now()-interval '140 minutes') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') and
          to_char((now()+interval '10 seconds') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        and payload->>'nextAttempt' collate "C" between
          to_char((now()-interval '90 seconds') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') and
          to_char((now()+interval '140 minutes') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    ) as current, c.payload from alpha_intelligence.runtime r left join alpha_intelligence.calendar c on
    c.at>=now()-interval '7 days' and c.at<now()+interval '16 days' order by c.at limit 1200`,[[...calendarSources.keys()]]);
  return {delayed:rows[0]?.current!==true,calendar:rows.map(r=>publicRelease(r.payload)).filter((e):e is Scheduled=>!!e)};
}
