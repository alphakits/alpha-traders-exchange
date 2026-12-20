import type { Pool } from "pg";
import type { Assessment } from "./types";

// A separate data contract for the member News page. Never return the owner
// snapshot, its payloads or subscriber fields from this code path.
export type BriefTopic = "volume"|"price"|"derivatives"|"peg"|"liquidation"|"rates"|"economy"|"politics"|"regulation"|"security"|"whale"|"flows"|"social"|"world"|"crypto"|"supply";
export type BriefItem = {
  id:string; topic:BriefTopic; source:string; url:string; publishedAt:string;
  title:string; severity:Assessment["severity"]; lateArrival?:true; status?:Assessment["status"]; direction?:Assessment["direction"];
  score?:number; confidence?:Assessment["confidence"]; reaction?:{percent:number;seconds:number}; symbol?:string; value?:number;
  side?:"long"|"short"; seconds?:number; pegRecovered?:true;
};
export type MarketBrief = {stories:BriefItem[]; delayed:boolean};

const official = new Map([
  ["Federal Reserve","federalreserve.gov"],["Fed speeches","federalreserve.gov"],
  ["Fed testimony","federalreserve.gov"],["ECB","ecb.europa.eu"],["Bank of Canada","bankofcanada.ca"],
  ["Bank of Japan","boj.or.jp"],["Bank of England","bankofengland.co.uk"],["Reserve Bank of Australia","rba.gov.au"],
  ["BIS","bis.org"],["BIS central bank speeches","bis.org"],["BEA","bea.gov"],["BLS indicators","bls.gov"],
  ["BLS calendar","bls.gov"],["White House","whitehouse.gov"],["SEC releases","sec.gov"],
  ["SEC statements","sec.gov"],["SEC trading suspensions","sec.gov"],["SEC litigation","sec.gov"],
  ["CFTC","cftc.gov"],["US Treasury OFAC","ofac.treasury.gov"],["UK FCA","fca.org.uk"],["ESMA","esma.europa.eu"],
]);
const additional=new Map([["Swiss National Bank","snb.ch"],["European Commission","ec.europa.eu"],["US Treasury","home.treasury.gov"],
  ["UK OFSI","gov.uk"],["US Trade Representative","ustr.gov"],["HKMA speeches","hkma.gov.hk"],["HKMA releases","hkma.gov.hk"]]);
const venues = new Map([["Binance spot","www.binance.com"],["Bybit","www.bybit.com"],["Kraken","api.kraken.com"],["Gold API","api.gold-api.com"]]);
export const memberNames=[...official.keys(),...additional.keys(),...venues.keys()];
const fortnight=14*86400000;
export type Candidate = {
  id:string; source:string; kind:string; category:string; severity:string; status:string;
  title:string; url:string; published:string|null; score:unknown; amount:unknown; side:unknown; symbol:unknown;
};

// Admit dated primary releases and measured venue data only. Keep the
// attribution but remove all query parameters and fragments from outbound links.
export function memberStory(r:Candidate,now:number,weekly=false):BriefItem|null {
  if(!r||!r.published||!/^\d{4}-\d\d-\d\dT\d\d:\d\d.*(?:Z|[+-]\d\d:\d\d)$/.test(r.published))return null;
  const wallDay=r.published.slice(0,10);
  const midnight=Date.parse(wallDay+"T00:00:00Z");
  if(!Number.isFinite(midnight)||new Date(midnight).toISOString().slice(0,10)!==wallDay)return null;
  const time=Date.parse(r.published);
  if(!Number.isFinite(time)||time>now||time<now-(weekly?16*86400000:fortnight)||(r.status!=="confirmed"&&!(weekly&&r.kind==="official"&&r.status==="developing"))||
     typeof r.id!=="string"||!/^[a-f0-9]{64}$/.test(r.id)||typeof r.score!=="number"||
     !Number.isInteger(r.score)||r.score<(weekly?0:65)||r.score>100||r.severity!==(r.score>=85?"critical":r.score>=65?"high":r.score>=40?"moderate":"early-signal")||
     typeof r.title!=="string"||!r.title.trim()||r.title.length>500||
     typeof r.url!=="string"||r.url.length>2048)return null;
  const venue=r.kind==="measurement";
  const host=venue&&r.category==="derivatives"&&r.source==="Bybit"?"api.bybit.com":venue?venues.get(r.source):r.kind==="official"?(official.get(r.source)??(weekly?additional.get(r.source):undefined)):undefined;
  if(!host)return null;
  let url:URL;
  try{url=new URL(r.url);}catch{return null;}
  if(url.protocol!=="https:"||url.username||url.password||url.port||
    !(url.hostname===host||(!venue&&url.hostname==="www."+host)))return null;
  const base:Omit<BriefItem,"topic">={id:r.id,source:r.source,title:r.title.trim(),url:url.origin+url.pathname,
    publishedAt:new Date(time).toISOString(),severity:r.severity};
  if(!venue){
    if(!["macro","regulation","politics","security","news"].includes(r.category))return null;
    const topic=/\b(rate[s]?|fomc|monetary policy|central bank)\b/i.test(base.title)?"rates":
      r.category==="regulation"||r.category==="politics"||r.category==="security"?r.category:"economy";
    return {...base,topic};
  }
  if(typeof r.symbol!=="string"||!/^[A-Z0-9]{2,12}$/.test(r.symbol))return null;
  const symbol=r.symbol;
  if(r.category==="liquidation"&&r.source==="Bybit"&&url.pathname==="/trade/usdt/"+symbol+"USDT"&&
     typeof r.amount==="number"&&Number.isFinite(r.amount)&&r.amount>=1000000&&
     (r.side==="long"||r.side==="short")){
    const amount=base.title.match(/^([A-Z0-9]+) (long|short) liquidation, (\d{1,3}(?:,\d{3})+(?:\.\d+)?) USDT at bankruptcy price$/);
    if((base.severity!=="critical"&&base.severity!=="high")||amount?.[1]!==symbol||amount[2]!==r.side||r.amount>Number.MAX_SAFE_INTEGER||
       (r.amount>=10000000)!==(base.severity==="critical"))return null;
    const value=Number(amount[3].replace(/,/g,""));
    if(!Number.isFinite(value)||Math.abs(value-r.amount)>2*Number.EPSILON*value)return null;
    return {...base,topic:"liquidation",symbol,side:r.side,value:r.amount};
  }
  if(r.category==="price"&&r.source==="Binance spot"&&url.pathname==="/en/trade/"+symbol+"_USDT"){
    const volume=base.title.match(/^([A-Z0-9]+)\/USDT quote volume (\d+(?:\.\d+)?)× recent average$/);
    if(volume?.[1]===symbol&&Number.isFinite(+volume[2]))return {...base,topic:"volume",symbol,value:+volume[2]};
    const move=base.title.match(/^([A-Z0-9]+)\/USDT price (up|down) (\d+(?:\.\d+)?)% in (\d+)s$/);
    if(move?.[1]===symbol&&Number.isFinite(+move[3])&&Number.isFinite(+move[4]))
      return {...base,topic:"price",symbol,value:(move[2]==="up"?1:-1)*Number(move[3]),seconds:Number(move[4])};
  }
  if(r.category==="price"&&r.source==="Gold API"&&symbol==="XAU"&&url.pathname==="/price/XAU"){
    // The adapter compares two gold observations no more than five minutes apart.
    const move=base.title.match(/^XAU\/USD price (up|down) (\d+\.\d{2})% in (\d{1,3})s$/);
    if(!move)return null;
    const value=Number(move[2]),seconds=Number(move[3]);
    if(!Number.isFinite(value)||value<0.2||seconds<1||seconds>300||(move[1]==="down"&&value>100))return null;
    return {...base,topic:"price",symbol,value:move[1]==="up"?value:-value,seconds};
  }
  if(r.category==="stablecoin"&&r.source==="Kraken"&&url.pathname==="/0/public/Trades"&&["USDT","USDC"].includes(symbol)){
    const link="https://api.kraken.com/0/public/Trades?pair="+symbol+"USD&count=1";
    if(base.title===symbol+"/USD returned within 0.1% of peg")
      return {...base,topic:"peg",symbol,url:link,pegRecovered:true};
    const deviation=base.title.match(/^([A-Z0-9]+)\/USD peg deviation (-?\d+(?:\.\d+)?)%$/);
    if(deviation?.[1]===symbol&&Number.isFinite(+deviation[2]))
      return {...base,topic:"peg",symbol,url:link,value:+deviation[2]};
  }
  if(r.category==="derivatives"&&r.source==="Bybit"&&url.pathname==="/v5/market/tickers"&&
    base.title.match(/^([A-Z0-9]+) perpetual (?:funding rate [+-]?\d+(?:\.\d+)?%|open interest (?:up|down) \d+(?:\.\d+)?% in \d+s)$/)?.[1]===symbol)
    return {...base,topic:"derivatives",symbol,url:"https://www.bybit.com/trade/usdt/"+symbol+"USDT"};
  return null;
}

export const memberCurrent=`coalesce(r.heartbeat between now()-interval '90 seconds' and now()+interval '10 seconds',false)
    and (select count(*)=2 from alpha_intelligence.health
      where name in ('Binance spot stream','Bybit liquidations') and payload->>'failures'='0'
      and payload->>'lastSuccess' collate "C" between
        to_char((now()-interval '90 seconds') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') and
        to_char((now()+interval '10 seconds') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    )`;

export async function readMarketBrief(pool:Pool):Promise<MarketBrief>{
  // A worker can keep renewing its lease while a venue is disconnected.
  // Use only the aggregate state. No source diagnostics enter the response.
  // These instants are UTC ISO strings generated by Engine.success.
  const {rows}=await pool.query(`select
    ${memberCurrent} as current,
    c.* from alpha_intelligence.runtime r left join lateral (
      select id,payload->>'headline' title,payload->>'url' url,payload->>'source' source,
        payload->>'kind' kind,payload->>'status' status,payload->>'category' category,
        payload->>'severity' severity,payload->>'publishedAt' published,payload->'score' score,
        payload->'notionalUsdt' amount,payload->>'liquidationSide' side,payload->'assets'->>0 symbol
      from alpha_intelligence.events
      where feed_at>=now()-interval '14 days' and payload->>'kind' in ('official','measurement')
        and payload->>'status'='confirmed' and payload->>'severity' in ('critical','high')
      order by feed_at desc,id desc limit 200
    ) c on true`);
  const now=Date.now();
  const stories=rows.map(row=>memberStory(row,now)).filter((item):item is BriefItem=>item!==null)
    .sort((a,b)=>b.publishedAt.localeCompare(a.publishedAt)||b.id.localeCompare(a.id)).slice(0,40);
  return {stories,delayed:rows[0]?.current!==true};
}
