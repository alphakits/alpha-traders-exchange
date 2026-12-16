import { randomUUID } from "node:crypto";
import webpush from "web-push";
import type { Pool } from "pg";
import { browserPushConfiguration, parseBrowserPushSubscription, pushHash } from "../push-signing";
import { freshSignal, signalDeadline, visibleEvent } from "./store";
import { retryAfter } from "./transport";

// A provider's Retry-After covers the entire active subscription, including
// rows inserted after the failure. Reserve the device and row atomically.
const claim = `with candidate as (
  select o.id,d.subscription,bound.deadline from alpha_intelligence.outbox o
  join alpha_intelligence.active_device d using(enrolled)
  cross join alpha_intelligence.runtime r
  left join alpha_intelligence.events e on o.kind='signal' and e.id=o.id
  cross join lateral (select case when o.kind='signal' then least(o.expires,${signalDeadline})
    else o.expires end as deadline) bound
  where o.status='pending' and o.available<=now() and bound.deadline>now() and o.attempts<4
  and ($1::uuid is null or (r.lease_id=$1 and r.lease_until>clock_timestamp()))
  and (r.push_generation is distinct from d.enrolled or r.push_after is null or r.push_after<=now())
  and (o.kind in ('signal','test','health') or exists (
    select from alpha_intelligence.calendar cal where cal.source=o.schedule_source and cal.id=o.schedule_id
    and cal.at=o.scheduled_at and cal.at>now() and cal.payload->>'major'='true' and cal.payload->>'actual' is null))
  and (o.kind<>'signal' or (e.id is not null and ${visibleEvent} and ${freshSignal}))
  and (o.kind<>'signal' or d.sensitivity='maximum' or
    (d.sensitivity='moderate' and severity<>'early-signal') or
    (d.sensitivity='high' and severity in ('high','critical')) or severity='critical')
  order by (kind<>'signal') desc,case severity when 'critical' then 1 when 'high' then 2 when 'moderate' then 3 else 4 end,
    bound.deadline,queued,o.id limit 1 for update of o,r skip locked
), claimed as (
  update alpha_intelligence.outbox o set attempts=attempts+1,available=now()+interval '45 seconds'
  from candidate c where c.id=o.id returning o.id,o.kind,o.scheduled_at,o.attempts,o.enrolled,c.subscription,
  floor(extract(epoch from c.deadline-now())*1000)::bigint as lifetime_ms
)
update alpha_intelligence.runtime r set push_generation=c.enrolled,push_claim=$2,push_after=now()+interval '45 seconds'
from claimed c returning c.*,c.enrolled::text as generation,
  floor(extract(epoch from least(r.push_after,case when $1::uuid is not null then r.lease_until end)-now())*1000)::int as claim_ms`;

// A suspended worker may resume with a claim that has already been replaced.
// Only its original token may release a reservation or undo the unused attempt.
const releaseUnused = `with released as (
    update alpha_intelligence.runtime set push_claim=null,push_after=now()
    where push_claim=$1 returning push_generation
  )
  update alpha_intelligence.outbox set available=now(),attempts=attempts-1
  from released where id=$2 and enrolled=push_generation and attempts=$3 and status='pending'`;

const sendTimeout=5000;

export async function deliver(pool: Pool, send=webpush.sendNotification, leaseId?:string) {
  const config=browserPushConfiguration();
  if(!config) return;
  for(let i=0;i<8;i++){
    const token=randomUUID();
    const started=Date.now();
    const monotonic=performance.now();
    const row=(await pool.query(claim,[leaseId??null,token])).rows[0];
    if(!row)return;
    const subscription=parseBrowserPushSubscription(row.subscription);
    const tag=pushHash(row.id).slice(0,32);
    // Measure both clocks for system sleep and wall-clock adjustments. Using
    // elapsed time avoids assuming that PostgreSQL and Node agree on UTC.
    const elapsed=Math.max(0,Date.now()-started,performance.now()-monotonic);
    const remaining=Number(row.lifetime_ms)-elapsed;
    if(!(remaining>0 && row.claim_ms-elapsed>sendTimeout)){
      await pool.query(releaseUnused,[token,row.id,row.attempts]);
      return;
    }
    // A subsecond budget means immediate delivery only. Never round up across
    // a release time or into the next reminder window.
    const ttl=Math.min(600,Math.floor(remaining/1000));
    let status="failed";
    let pause=0;
    try{
      if(subscription){
        await send(subscription,JSON.stringify({tag,kind:row.kind,minutes:Number(row.kind)||undefined,
          scheduledAt:row.scheduled_at?.toISOString()}),
          {vapidDetails:config,TTL:ttl,timeout:sendTimeout,urgency:"high",topic:tag});
        status="accepted";
      }
    }catch(error){
      const response=error as {statusCode?:number;headers?:Record<string,string>};
      const code=response?.statusCode;
      if(code===404||code===410)await pool.query("select alpha_intelligence.retire_device($1)",[row.generation]);
      if(!code||code===408||code===425||code===429||code>=500){
        if(row.attempts<4)status="pending";
        const header=response?.headers?.["retry-after"]??response?.headers?.["Retry-After"];
        pause=Math.max(code===429||code===503?15_000*2**row.attempts:0,retryAfter(header??null));
      }
    }
    // A superseded or timed-out request must never clear a later reservation.
    await pool.query(`with finished as (
        update alpha_intelligence.runtime set push_claim=null,push_after=now()+$5::double precision*interval '1 millisecond'
        where push_claim=$4 returning push_after)
      update alpha_intelligence.outbox set status=$2,
        available=greatest(finished.push_after,now()+make_interval(secs=>15*power(2,attempts)))
      from finished where id=$1 and attempts=$3`,[row.id,status,row.attempts,token,Math.min(pause,315360000000)]);
    if(pause)return;
  }
}
