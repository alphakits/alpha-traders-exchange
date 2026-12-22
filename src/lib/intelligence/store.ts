import { createHash } from "node:crypto";
import type { Pool,PoolClient } from "pg";
import { classify } from "./classify";
import type { Batch, Signal, IntelEvent, Health, Quote, PollTiming } from "./types";
import { rollbackFailedTransaction } from "../postgres-transaction";

export const hash = (s:string) => createHash("sha256").update(s).digest("hex");
export const validLink = (v:string) => {
  try {
    const url=new URL(v);
    return url.protocol==="https:" && !url.username && !url.password && v.length<=2048;
  } catch {return false;}
};

export function eventFor(input:Signal, now:number):IntelEvent {
  if(!input.source.trim() || !input.headline.trim() || !validLink(input.url) || JSON.stringify(input).length>16384) throw Error("invalid signal");
  const stamp=input.publishedAt ? Date.parse(input.publishedAt) : NaN;
  const publishedAt=Number.isFinite(stamp)? input.publishedAt : null;
  const precise=publishedAt && /T\d\d:\d\d.*(?:Z|[+-]\d\d:\d\d)$/.test(publishedAt);
  // The UN feed repeats noon across different reports on the same day.
  // Keep the publication day for history and identity, never use it to page a device.
  const dayOnly=input.source==="UN peace and security" && publishedAt?.endsWith("T12:00:00.000Z");
  const latencyMs=precise && !dayOnly && stamp<=now?now-stamp:null;
  // Preserve signs, decimals, numbers and negations. Never fuzzy-merge separate trades.
  const title=input.headline.normalize("NFKC").toLowerCase().replace(/\s+/gu," ").trim().replace(/[.!]+$/,"");
  const chainId=input.externalId && /^(?:eth:0x[\da-f]{64}:\d+(?::removed)?|btc:[\da-f]{64})$/i.test(input.externalId);
  // A new daily bulletin can have the same title as a different article.
  // Stable publisher paths survive caption edits and also distinguish those IDs.
  const article=(input.kind==="report"||input.kind==="official")&&!input.externalId?articleKey(input.source,input.url,publishedAt):null;
  const identity=article?["article",article,latencyMs===null?"undated":"timed"]:chainId ? [input.externalId] : input.externalId ? [input.source,input.externalId,title] : ["measurement","system","social"].includes(input.kind)
    ? [input.source,input.externalId||input.url,publishedAt,title]
    : [title,publishedAt ? new Date(stamp).toISOString().slice(0,10) : input.url];
  return {...input,publishedAt,...classify(input),id:hash(JSON.stringify(identity)),detectedAt:new Date(now).toISOString(),latencyMs,sources:[input.source]};
}

// Older installations collected small liquidations without a numeric amount.
// Keep prior rows for retention but never promote a rounded title to an alert.
export const visibleEvent = `(payload->>'category' is distinct from 'liquidation'
  or payload->>'kind' is distinct from 'measurement'
  or (jsonb_typeof(payload->'notionalUsdt')='number' and payload->'notionalUsdt' >= '1000000'::jsonb
    and payload->>'severity' in ('high','critical')))`;

// A late arrival consumes part of the freshness window. Recheck publication
// against the same device generation at enqueue and claim, including old rows.
// An observed chain log or mempool sample can have an identity but no block time.
export const freshSignal = `(not (payload ? 'backfill') and detected>=d.enrolled
  and not (coalesce(payload->>'source','')='Al Jazeera' and coalesce(payload->>'url','') like 'https://www.aljazeera.com/news/liveblog/%')
  and (
  (latency between 0 and 900000 and detected-latency*interval '1 millisecond'>=d.enrolled)
  or (latency is null and payload->>'publishedAt' is null
    -- Supply recovery spans 96 blocks, which can exceed the alert window.
    -- Untimed recovery stays in history. Live socket events remain eligible.
    and coalesce(payload->>'source','') not in ('dRPC • stablecoin supply','PublicNode • stablecoin supply')
    and payload->>'category' in ('whale','stablecoin','flows')
    and payload->>'externalId' ~* '^(btc:[a-f0-9]{64}|eth:0x[a-f0-9]{64}:[0-9]+(:removed)?)$')
))`;
export const signalDeadline = `(detected + interval '15 minutes' - greatest(coalesce(latency,0),0) * interval '1 millisecond')`;

const eligible = `case d.sensitivity when 'maximum' then true when 'moderate' then severity <> 'early-signal'
  when 'high' then severity in ('high','critical') else severity = 'critical' end`;
// Prefer immutable publisher identifiers. Keep distinct publication instants
// separate on rolling pages. Use only specific numbered SEC release paths
// for official notices. Legacy title-based IDs remain authoritative.
function articleKey(source:string,link:string,published:string|null) {
  let url:URL;
  try {url=new URL(link);}catch{return null;}
  if(url.protocol!=="https:"||url.port||url.username||url.password)return null;
  const path=url.pathname.replace(/\/$/,"");
  if(source==="SEC litigation"&&url.hostname==="www.sec.gov"&&/^\/enforcement-litigation\/litigation-releases\/lr-\d{1,8}$/.test(path))
    return "sec-litigation:"+path;
  if(source==="SEC releases"&&url.hostname==="www.sec.gov"&&/^\/newsroom\/press-releases\/\d{4}-\d{1,6}(?:-[a-z\d-]+)?$/.test(path))
    return "sec-release:"+path;
  if(source==="DW World"&&url.hostname==="www.dw.com"&&/^\/en\/[a-z\d-]+\/a-\d{7,9}$/.test(path))
    return "dw:"+path.split("/").at(-1);
  if((source==="BBC World"||source==="BBC Business")&&url.hostname==="www.bbc.co.uk"&&/^\/news\/articles\/[a-z\d]{12,13}$/.test(path))
    return "bbc:"+path;
  if(source==="Al Jazeera"&&url.hostname==="www.aljazeera.com"&&/^\/(?:(?:news|economy|features|video\/newsfeed)\/\d{4}\/\d{1,2}\/\d{1,2}\/[a-z\d-]+|video\/newsfeed\/\d{4}\/\d{1,2}\/\d{1,2}\/aje-onl-nf_[a-z\d-]+)$/.test(path))
    return "aj:"+path;
  if(source==="Al Jazeera"&&url.hostname==="www.aljazeera.com"&&/^\/news\/liveblog\/\d{4}\/\d{1,2}\/\d{1,2}\/[a-z\d-]+$/.test(path)
    &&published&&/T\d\d:\d\d.*(?:Z|[+-]\d\d:\d\d)$/.test(published)&&Number.isFinite(Date.parse(published)))
    return "aj-live:"+path+":"+Date.parse(published);
  if(source==="BleepingComputer"&&url.hostname==="www.bleepingcomputer.com"&&/^\/news\/[a-z\d-]+\/[a-z\d-]+$/.test(path)
    &&published&&/T\d\d:\d\d.*(?:Z|[+-]\d\d:\d\d)$/.test(published)&&Number.isFinite(Date.parse(published)))
    return "bc:"+path+":"+Date.parse(published);
  if(source==="CoinDesk"&&url.hostname==="www.coindesk.com"&&/^\/[a-z\d-]+\/\d{4}\/\d{2}\/\d{2}\/[a-z\d-]+$/.test(path))
    return "cd:"+path;
  return null;
}

async function firstPublications(db:PoolClient,rows:IntelEvent[]) {
  const sources=new Set<string>();
  const articles=new Map<string,IntelEvent>();
  const other:IntelEvent[]=[];
  for(const event of rows){
    if((event.kind!=="report"&&event.kind!=="official")||event.externalId){other.push(event);continue;}
    const key=articleKey(event.source,event.url,event.publishedAt);
    if(!key){other.push(event);continue;}
    // A feed tail can outlive the 30-day event retention window.
    if(event.latencyMs!==null&&event.latencyMs>=30*86400000)continue;
    const chosen=articles.get(key);
    if(chosen&&(chosen.latencyMs!==null||event.latencyMs===null))continue;
    articles.set(key,event);
    sources.add(event.source);
    if(key.startsWith("bbc:")){sources.add("BBC World");sources.add("BBC Business");}
  }
  if(!articles.size)return other;
  // saveBatch owns this transaction. Serialize just competing report writes
  // so concurrent RSS and index readers cannot both win on an edited title.
  await db.query("select pg_advisory_xact_lock(1095520329, 1852143475)");
  // Bound returned data to the requested articles. DW can change the
  // localized slug but the final article number remains the same.
  const paths=Array.from(articles.values(),event=>new URL(event.url).pathname.replace(/\/$/,""));
  const endings=paths.map(path=>path.split("/").at(-1));
  const prior=await db.query<{source:string;url:string;timed:boolean;published:string|null}>(`
    select distinct latency is not null as timed,payload->>'source' as source,payload->>'publishedAt' as published,
      rtrim(split_part(split_part(payload->>'url','?',1),'#',1),'/') as url
    from alpha_intelligence.events
    where payload->>'kind' in ('report','official') and payload->>'source'=any($1::text[])
      and detected >= now()-interval '30 days'
      and split_part(rtrim(split_part(split_part(payload->>'url','?',1),'#',1),'/'),'/',-1)=any($2::text[])`,
      [[...sources],endings]);
  for(const old of prior.rows){
    const key=articleKey(old.source,old.url,old.published);
    if(!key)continue;
    const candidate=articles.get(key);
    if(!candidate)continue;
    // Leave the original observation untouched. Restoring a missing release
    // date makes the item readable in history, but must never trigger a push.
    if(!old.timed&&candidate.latencyMs!==null)articles.set(key,{...candidate,backfill:true});
    else articles.delete(key);
  }
  return other.concat([...articles.values()]);
}

export async function persistEvents(db:PoolClient, rows:IntelEvent[], initial=false) {
  const events=new Map<string,IntelEvent>();
  for (const e of await firstPublications(db,rows)) {
    const old=events.get(e.id);
    if(old) old.sources=[...new Set([...old.sources,...e.sources])];
    else events.set(e.id,e);
  }
  if(!events.size) return 0;
  const result=await db.query(`with incoming as (
    select value p from jsonb_array_elements($1::jsonb)
  ), saved as (
    insert into alpha_intelligence.events as e(id,detected,feed_at,latency,payload)
    select p->>'id',(p->>'detectedAt')::timestamptz,
      case when p ? 'backfill' then greatest('epoch'::timestamptz,
        least((p->>'detectedAt')::timestamptz,coalesce((p->>'publishedAt')::timestamptz,'epoch'::timestamptz)))
      else (p->>'detectedAt')::timestamptz end,(p->>'latencyMs')::bigint,p from incoming order by p->>'id'
    on conflict(id) do update set payload=jsonb_set(e.payload,'{sources}',
      (select jsonb_agg(distinct value) from jsonb_array_elements(e.payload->'sources'||(excluded.payload->'sources'))))
      where not (e.payload->'sources' @> (excluded.payload->'sources'))
    returning id,payload,detected,latency,(xmax=0) fresh
  ), candidates as (
    select *,payload->>'severity' severity from saved where fresh
  ), queued as (
    insert into alpha_intelligence.outbox(id,kind,expires,severity,enrolled)
    select id,case when payload->>'category'='health' then 'health' else 'signal' end,${signalDeadline},severity,d.enrolled
    from candidates c cross join alpha_intelligence.active_device d
    where detected>=d.enrolled and ${signalDeadline}>now() and ${visibleEvent} and (payload->>'category'='health' or ${eligible}) and
      (payload->>'category'='health' or ${freshSignal})
    on conflict do nothing
  ) select count(*)::int n from candidates`,[JSON.stringify([...events.values()].map(e=>initial?{...e,backfill:true}:e))]);
  return result.rows[0].n as number;
}

export async function saveBatch(pool:Pool, batch:Batch, now:number, source:string, initial=false, leaseId?:string, timing?:PollTiming) {
  const {signals=[],calendar,quotes=[]}=batch;
  if(signals.length>2000 || quotes.length>1000 || (calendar?.length??0)>5000) throw Error("batch limit");
  const events=signals.map(s=>eventFor(s,now));
  if(timing&&Date.parse(timing.previousReadAt)<now){
    for(const event of events)if(event.kind==="official"||event.kind==="report"){
      event.pollTiming={feed:source,previousReadAt:timing.previousReadAt,floorSec:timing.floorSec};
    }
  }
  const latest=new Map<string,Quote>();
  for(const q of quotes) {
    if(!Number.isFinite(q.price)||!Number.isFinite(Date.parse(q.at))||!q.symbol||q.symbol.length>50) throw Error("invalid quote");
    const old=latest.get(q.symbol);
    if(!old||Date.parse(old.at)<=Date.parse(q.at)) latest.set(q.symbol,q);
  }
  const client=await pool.connect();
  let destroy=false;
  try {
    await client.query(leaseId===undefined?"begin":"begin; set local idle_in_transaction_session_timeout='15s'");
    if(calendar) {
      if(calendar.some(c=>c.source!==source||!validLink(c.url)||!Number.isFinite(Date.parse(c.at)))) throw Error("invalid schedule");
      await client.query(`delete from alpha_intelligence.calendar where source=$1 and at>now() and not (id=any($2::text[]))`,[source,calendar.map(c=>c.id)]);
      await client.query(`insert into alpha_intelligence.calendar as c(source,id,at,payload)
        select distinct on (value->>'id') $1,value->>'id',(value->>'at')::timestamptz,value from jsonb_array_elements($2::jsonb)
        on conflict(source,id) do update set at=excluded.at,payload=c.payload||excluded.payload
        where c.payload is distinct from c.payload||excluded.payload`,[source,JSON.stringify(calendar)]);
    }
    if(latest.size) await client.query(`insert into alpha_intelligence.quotes as q(symbol,at,payload)
      select value->>'symbol',(value->>'at')::timestamptz,value from jsonb_array_elements($1::jsonb)
      order by 1 on conflict(symbol) do update set at=excluded.at,payload=excluded.payload
      where q.at<=excluded.at and q.payload is distinct from excluded.payload`,[JSON.stringify([...latest.values()])]);
    const n=await persistEvents(client,events,initial);
    // Fence every write, including a queued batch waking after a takeover. Hold
    // the lease row only through commit, with a bound on a sleeping client.
    if(leaseId!==undefined){
      const owner=await client.query(`select singleton from alpha_intelligence.runtime
        where lease_id=$1 and lease_until>clock_timestamp() for share`,[leaseId]);
      if(!owner.rowCount)throw Error("Worker lease unavailable");
    }
    await client.query("commit");
    return n;
  } catch(e){ destroy=await rollbackFailedTransaction(client,e); throw e; }
  finally {client.release(destroy);}
}

export async function reminders(pool:Pool) {
  // A missed tick can catch up until the next threshold, never after the event.
  return pool.query(`insert into alpha_intelligence.outbox(id,kind,expires,enrolled,schedule_source,schedule_id,scheduled_at)
    select 'schedule:'||md5((c.payload->>'country')||lower(c.payload->>'title')||extract(epoch from at)::text)||':'||minutes,
      minutes::text,at-make_interval(mins=>lower_bound),d.enrolled,c.source,c.id,c.at
    from alpha_intelligence.calendar c cross join alpha_intelligence.active_device d
    cross join (values(60,15),(15,5),(5,0)) t(minutes,lower_bound)
    where c.payload->>'major'='true' and c.payload->>'actual' is null
      and at>now()+make_interval(mins=>lower_bound) and at<=now()+make_interval(mins=>minutes)
      and at-make_interval(mins=>minutes)>=d.enrolled
    on conflict do nothing`);
}

export async function housekeeping(pool:Pool) {
  await pool.query(`select alpha_intelligence.retire_device();
  delete from alpha_intelligence.events where id in (
    select id from alpha_intelligence.events order by detected desc,id desc offset 30000
  ) or detected<now()-interval '30 days';
  delete from alpha_intelligence.calendar where at<now()-interval '7 days';
  delete from alpha_intelligence.outbox where expires<now()-interval '2 days';
  delete from alpha_intelligence.quotes where at<now()-interval '15 days';
  update alpha_intelligence.runtime set db_bytes=(select sum(pg_total_relation_size(oid)) from pg_class
    where relnamespace='alpha_intelligence'::regnamespace and relkind='r');`);
}

export async function saveHealth(pool:Pool, rows:Health[], checkpoint:{
  id:string; day:string; bytes:number; requests:number;
  sample:{seconds:number;vcpu:number;rss:number}; cooldowns:Record<string,number>;
}) {
  // One statement serializes the health write with a possible lease takeover.
  // Return ownership even when the status payloads did not change.
  const saved=await pool.query(`with owned as (
    update alpha_intelligence.runtime set day=$2,bytes=$3,requests=$4,usage_sample=$5,host_cooldowns=$6
    where lease_id=$7 and lease_until>clock_timestamp() returning singleton
  ), checked as (
    insert into alpha_intelligence.health as h(name,payload)
    select coalesce(value->>'storageKey',value->>'name'),value from jsonb_array_elements($1::jsonb)
    where exists(select from owned)
    on conflict(name) do update set payload=excluded.payload where h.payload<>excluded.payload
  ) select singleton from owned`,[JSON.stringify(rows),checkpoint.day,checkpoint.bytes,checkpoint.requests,
    checkpoint.sample,checkpoint.cooldowns,checkpoint.id]);
  return saved.rowCount===1;
}
