import { hasPlaceholderTime } from "./news-policy";
import { workerLimits } from "./operations";
import type { Pool } from "pg";
import type { IntelEvent, Snapshot, Quote, Health } from "./types";
import { canBenchmark, observedBtc } from "./observed";
import { visibleEvent } from "./store";
import { browserPushConfiguration } from "../push-signing";

type StoredTick = {at?:unknown;price?:unknown};
type StoredEvent = IntelEvent & {btcBaseline?:StoredTick;btcFollowup?:StoredTick};

function ownerEvent({btcBaseline,btcFollowup,...event}:StoredEvent, now:number):IntelEvent {
  // Ignore any summary or apparent result on the stored event. Only the two
  // worker-recorded BTC quotes can establish an observation.
  delete event.observation;
  delete event.reaction;
  if(hasPlaceholderTime(event.source,event.publishedAt)){
    event.publishedAt=event.publishedAt!.slice(0,10);
    event.latencyMs=null;
    return event;
  }
  if(event.kind==="social"||event.category==="social"){
    event.status="unconfirmed";
    event.confidence="low";
    event.direction="neutral";
  }
  if(!canBenchmark(event))return event;
  const observation=observedBtc({
    published:event.publishedAt,detectedAt:event.detectedAt,
    before:btcBaseline?.price,beforeAt:btcBaseline?.at,
    after:btcFollowup?.price,afterAt:btcFollowup?.at,
  },now);
  if(observation){
    event.observation=observation;
    event.reaction=`Binance BTC/USDT moved ${observation.percent}% over ${observation.seconds} s after detection. Timing alone cannot establish cause.`;
  }
  return event;
}

export async function snapshot(pool:Pool, params:URLSearchParams, owner:string):Promise<Snapshot> {
  const q=(params.get("q")||"").trim().slice(0,100);
  const category=params.get("category")||"";
  const severity=params.get("severity")||"";
  const cursor=params.get("cursor")?.split("_");
  if(cursor && (!/^\d{13}$/.test(cursor[0])||!/^[a-f0-9]{64}$/.test(cursor[1]))) throw new RangeError();
  // The standalone reader has no grants on enrollment identifiers or outbox
  // kinds. Only the authenticated platform owner can request this projection.
  const test = owner ? `(select jsonb_build_object('queuedAt',o.queued,'status',
    case when o.status='pending' and o.expires<=now() then 'expired' else o.status end)
    from alpha_intelligence.outbox o join alpha_intelligence.active_device d using(enrolled)
    where s.owner_id=$6 and o.kind='test' and o.status in ('pending','accepted','failed')
    order by o.queued desc limit 1)` : "null::jsonb";
  // Keep the five-minute headline counts separate from high-frequency
  // measurements and chain observations, which can hide slow news sources.
  const timed = `latency >= 0 and not (payload ? 'backfill')
    and payload->>'category' in ('macro','news','security','regulation','politics')
    and not (payload->>'source'='UN peace and security' and right(payload->>'publishedAt',13)='12:00:00.000Z')`;
  const news = timed + " and payload->>'kind' in ('official','report')";
  const official = timed + " and payload->>'kind'='official'";
  const reports = timed + " and payload->>'kind'='report'";
  const data=await pool.query(`select
    (select jsonb_agg(payload order by feed_at desc,id desc) from (
      select * from alpha_intelligence.events
      where ${visibleEvent} and (feed_at,id)<($1::timestamptz,$2)
      and ($3='' or strpos(lower(concat_ws(' ',payload->>'headline',payload->>'sources',payload->>'assets',payload->>'detail')),lower($3))>0)
      and ($4='' or payload->>'category'=$4) and ($5='' or payload->>'severity'=$5)
      order by feed_at desc,id desc limit 51) e) events,
    (select jsonb_agg(payload order by at desc) from alpha_intelligence.quotes) quotes,
    (select jsonb_agg(payload order by at) from (select payload,at from alpha_intelligence.calendar
      where at>=now()-interval '2 days' order by at limit 600) cal) calendar,
    (select jsonb_agg(payload order by name) from alpha_intelligence.health) health,
    s.sensitivity, (s.owner_id=$6 and exists(select from alpha_intelligence.active_device)) as push,
    ${test} as push_test,
    (select jsonb_build_object('events',count(*),'samples',count(latency) filter (where not payload ? 'backfill'),
      'newsSamples',count(*) filter(where ${news}),
      'newsP50',percentile_disc(.50) within group (order by latency) filter(where ${news}),
      'newsP95',percentile_disc(.95) within group (order by latency) filter(where ${news}),
      'officialTimed',count(*) filter (where ${official}),
      'officialTimely',count(*) filter (where ${official} and latency <= 300000),
      'reportsTimed',count(*) filter (where ${reports}),
      'reportsTimely',count(*) filter (where ${reports} and latency <= 300000),
      'p50',percentile_disc(.50) within group (order by latency) filter(where not payload ? 'backfill'),
      'p95',percentile_disc(.95) within group (order by latency) filter(where not payload ? 'backfill'))
      from alpha_intelligence.events where ${visibleEvent} and detected>now()-interval '1 day' and payload->>'kind'<>'system') stats,
    r.heartbeat, r.bytes,r.requests,r.db_bytes,r.usage_sample,
    (select count(*)::int from alpha_intelligence.outbox where (status='failed' or (status='pending' and expires<=now())) and queued>now()-interval '1 day') failed,
    (select count(*)::int from alpha_intelligence.outbox where status='pending' and expires>now()) alerts
    from alpha_intelligence.settings s cross join alpha_intelligence.runtime r`,[
      cursor?new Date(Number(cursor[0])):"infinity",cursor?.[1]||"",q,category,severity,owner]);
  const r=data.rows[0];
  const events:StoredEvent[]=r.events??[];
  const last=events[49];
  // Initial history is ordered by publication, with undated entries last. Live
  // observations retain detection order, including late arrivals.
  const detected=last?Date.parse(last.detectedAt):0;
  const anchor=last?.backfill?Math.max(0,Math.min(detected,last.publishedAt?Date.parse(last.publishedAt):0)):detected;
  const next=events.length>50?String(anchor).padStart(13,"0")+"_"+last.id:null;
  // Process-only estimate at Railway container list rates. Do not equate to a bill.
  const usage=r.usage_sample;
  const monthlyUsd=usage?.seconds>=60?Math.round((usage.rss/1e9*10+usage.vcpu*20)*100)/100:null;
  const now=Date.now();
  const quotes=(r.quotes??[]).map((quote:Quote)=>{
    if(quote.source!=="FRED daily")return quote;
    const provider=r.health?.find((h:Health)=>h.name==="FRED "+quote.symbol);
    const age=now-Date.parse(provider?.lastSuccess??"");
    return provider?.failures===0&&!provider.error&&age>=-10_000&&age<=3*3600_000
      ? quote : {...quote,sourceDelayed:true};
  });
  return {events:events.slice(0,50).map(event=>ownerEvent(event,now)),next,quotes,calendar:r.calendar??[],health:r.health??[],
    sensitivity:r.sensitivity,push:!!r.push,vapidKey:browserPushConfiguration()?.publicKey??null,
    ...(owner && r.push && r.push_test ? {pushTest:r.push_test} : {}),
    stats:{...r.stats,limits:workerLimits(usage),workerAt:r.heartbeat?.toISOString()??null,bytes:Number(r.bytes),requests:r.requests,
      dbBytes:Number(r.db_bytes),alerts:r.alerts,failed:r.failed,monthlyUsd}};
}
