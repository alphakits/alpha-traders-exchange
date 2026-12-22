import { randomUUID } from "node:crypto";

import type { Pool } from "pg";
import { observeReactions } from "./reactions";
import { deliver } from "./delivery";
import { saveBatch,saveHealth,reminders,housekeeping,hash } from "./store";
import { Meter,Transport,delayFor,successDelay,Problem } from "./transport";
import type { Batch,Health,Poller,Stream,Quote } from "./types";

const wait=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms));
const maintenanceInterval=300_000;
const storageLimit=256*1024*1024;
export function sourceHealth(name:string):Health{
  return {name,lastSuccess:null,updatedAt:new Date().toISOString(),failures:0,error:null,nextAttempt:null,requests:0,bytes:0};
}
export class Engine {
  readonly meter=new Meter();
  readonly http=new Transport(this.meter);
  readonly health=new Map<string,Health>();
  private id=randomUUID();
  private sockets=new Map<WebSocket,()=>void>();
  private running=false;
  private active=0;
  private quotes=new Map<string,Quote>();
  private backlog=0;
  private seen=new Map<string,string>();
  private leaseDeadline=0;
  private since=performance.now();
  private cpu=process.cpuUsage();
  private memory=0;
  private samples=0;
  constructor(readonly pool:Pool,readonly pollers:Poller[],readonly streams:Stream[]){}
  private live(id=this.id){
    return this.running && this.id===id && Date.now()<this.leaseDeadline;
  }
  private async lease(first=false,resume=false){
    const started=Date.now();
    const next=resume?randomUUID():this.id;
    // Only a new process may acquire a different owner's expired lease. A
    // resumed process must prove no successor has taken over, even briefly.
    const r=await this.pool.query(`update alpha_intelligence.runtime set lease_id=$1,heartbeat=clock_timestamp(),
      lease_until=clock_timestamp()+interval '60 seconds'
      where lease_id=$2 or ($3::boolean and (lease_until is null or lease_until<clock_timestamp()))
      returning day::text,bytes,requests,db_bytes,host_cooldowns`,[next,this.id,first]);
    if(!r.rowCount){
      this.leaseDeadline=0;
      throw new Problem("Worker lease unavailable");
    }
    this.id=next;
    this.leaseDeadline=started+45000;
    const state=r.rows[0];
    if(first)this.http.restoreCooldowns(state.host_cooldowns);
    if(first&&this.meter.day===state.day){
      this.meter.bytes=Number(state.bytes);this.meter.requests=state.requests;
    }
    // On acquisition the stored size can predate an operator's cleanup. Allow
    // only maintenance until the fresh measurement and lease are both valid.
    if(!first){
      const size=Number(state.db_bytes);
      if(state.db_bytes==null||!Number.isSafeInteger(size)||size<0||size>storageLimit)
        throw new Problem("Storage limit");
    }
  }
  private async release(){
    await this.pool.query("update alpha_intelligence.runtime set lease_until=null where lease_id=$1",[this.id]);
  }
  async checkpoint(){
    const elapsed=performance.now()-this.since;
    const cpu=process.cpuUsage(this.cpu);
    this.memory+=process.memoryUsage().rss;
    this.samples++;
    const sample={seconds:elapsed/1000,vcpu:(cpu.user+cpu.system)/1000/Math.max(1,elapsed),rss:this.memory/this.samples,
      maxCalls:this.meter.maxCalls,maxBytes:this.meter.maxBytes,maxStorage:storageLimit};
    this.meter.rotateDay();
    const owned=await saveHealth(this.pool,[...this.health.values()],{
      id:this.id,day:this.meter.day,bytes:this.meter.bytes,requests:this.meter.requests,
      sample,cooldowns:this.http.cooldowns()
    });
    if(!owned)this.leaseDeadline=0;
  }
  private success(h:Health,delay:number,anchor=Date.now()){
    const saved=Date.now();
    h.lastSuccess=h.updatedAt=new Date(saved).toISOString();
    h.failures=0;h.error=null;
    h.nextAttempt=delay?new Date(Math.max(saved,anchor+delay)).toISOString():null;
  }
  private async fail(h:Health,e:unknown,min:number){
    h.failures++;
    h.error=e instanceof Problem?e.label:"Connection, validation or storage error";
    h.updatedAt=new Date().toISOString();
    const delay=delayFor(min,h.failures,0,e instanceof Problem?e.delay:0);
    h.nextAttempt=new Date(Date.now()+Math.min(delay,31536000000)).toISOString();
    if(h.failures===3 || (h.failures===1 && h.error==="Daily limit")){
      await saveBatch(this.pool,{signals:[{source:h.name,category:"health",headline:h.name+" • "+h.error,
        kind:"system",publishedAt:h.updatedAt,url:"https://www.alphatraders.co.il/en/admin/intelligence"}]},Date.now(),h.name,false,this.id)
        .catch(()=>console.error("intelligence_health_write_failed"));
    }
  }
  private async poll(p:Poller,h:Health){
    const id=this.id;
    const priorRequests=h.requests;
    // A parse or storage failure must not bypass a publisher's minimum.
    let retryFloor=p.intervalSec;
    const remember=(seconds?:number)=>{
      if(p.rss && seconds!==undefined && Number.isSafeInteger(seconds) && seconds>0)
        retryFloor=Math.max(retryFloor,Math.min(seconds,31_536_000));
    };
    remember(h.refreshFloorSec);
    this.active++;
    let discard: (()=>void)|undefined;
    try{
      const read=this.http.reader(h,()=>this.live(id));
      const {refreshFloorSec,latestPublication,chainRead,onSaved,onSaving,...data}=await p.poll(async(...args)=>{
        if(!this.live(id))throw new Problem("Worker lease unavailable");
        const [url,headers,bodyText,cacheFloor]=args;
        const body=await read(url,headers,bodyText,cacheFloor ? seconds=>{
          remember(seconds);
          cacheFloor(seconds);
        } : undefined);
        if(!this.live(id))throw new Problem("Worker lease unavailable");
        return body;
      },remember);
      if(!this.live(id))return;
      remember(refreshFloorSec);
      const detected=Date.now();
      const fingerprint=hash(JSON.stringify(data));
      const changed=fingerprint!==this.seen.get(p.name);
      // Capture the preceding successful read before replacing health. This is
      // diagnostic context only, never part of identity or the change fingerprint.
      if(changed){
        const previous=p.rss&&h.lastReadAt?Date.parse(h.lastReadAt):NaN;
        const timing=Number.isFinite(previous)&&previous<detected?
          {previousReadAt:new Date(previous).toISOString(),floorSec:h.refreshFloorSec??null}:undefined;
        // A shared stream must see pending crossings to avoid duplicate alerts.
        // Discard just those samples if the transaction or lease fails.
        discard=onSaving?.();
        await saveBatch(this.pool,data,detected,p.name,!h.lastSuccess,id,timing);
      }
      if(!this.live(id))return;
      // Advance the adapter only for a durable batch under the active lease.
      discard=undefined;
      onSaved?.();
      // Only a verified read and durable save can advance source diagnostics.
      if(chainRead)h.chainRead=chainRead;
      this.seen.set(p.name,fingerprint);
      const empty=changed?0:(this.quiet.get(p.name)||0)+1;
      this.quiet.set(p.name,empty);
      if(p.rss){
        const previous=Date.parse(h.lastReadAt??h.lastSuccess??"");
        h.lastReadAt=new Date(detected).toISOString();
        h.pollGapSec=Number.isFinite(previous)&&previous<=detected?Math.round((detected-previous)/1000):null;
        h.refreshFloorSec=refreshFloorSec??p.intervalSec;
        h.latestPublication=latestPublication??(data.signals??[]).reduce<string|null>((latest,item)=>{
          if(item.source==="UN peace and security"&&item.publishedAt?.endsWith("T12:00:00.000Z"))return latest;
          return item.publishedAt && (!latest || item.publishedAt>latest) ? item.publishedAt : latest;
        },null);
      }
      const saved=Date.now();
      const delay=successDelay(p,empty,this.meter,saved,refreshFloorSec);
      // The response's remaining cache lifetime starts at the read, not at
      // database commit. Preserve longer backoff and failed-write deadlines.
      const fixed=(p.rss||p.inReleaseWindow)&&delay===Math.max(p.intervalSec,refreshFloorSec??0)*1000;
      this.success(h,delay,fixed?detected:saved);
    }catch(e){
      if(this.live(id)){
        // A shared host can defer a due feed before it sends anything.
        // Its own previous minimum has already elapsed. Retain the last
        // real result while the transport continues enforcing the host gate.
        if(h.requests===priorRequests&&e instanceof Problem&&
           (e.label==="Provider cooldown"||e.label==="Provider queue busy")&&
           Number.isFinite(e.delay)&&e.delay>0){
          h.nextAttempt=new Date(Date.now()+Math.max(1000,Math.min(e.delay,31_536_000_000))).toISOString();
          return;
        }
        if(p.rss)h.refreshFloorSec=retryFloor;
        await this.fail(h,e,retryFloor*1000);
      }
    }
    finally{this.active--;this.busy.delete(p.name);discard?.();}
  }
  private quiet=new Map<string,number>();
  private busy=new Set<string>();
  private connect(s:Stream,h:Health){
    const id=this.id;
    let socket:WebSocket;
    try{
      this.meter.charge(h);
      if(!s.url.startsWith("wss://"))throw new Problem("Insecure stream");
      socket=new WebSocket(s.url);
    }catch(e){this.busy.delete(s.name);void this.fail(h,e,2000);return;}
    let pingTimer:ReturnType<typeof setInterval>|undefined;
    let deadline:ReturnType<typeof setTimeout>;
    const current=()=>this.live(id)&&this.sockets.has(socket);
    // Track confirmations on this socket only. One working filter (or a
    // responsive ping endpoint) cannot prove all subscriptions are active.
    const pending=new Set(s.subscribe?.map((_,i)=>i+1));
    // A partitioned peer may never finish the close handshake. Detach first
    // and schedule one retry locally. Ignore callbacks from the old socket.
    const retire=(reason?:unknown,closed=false)=>{
      if(!this.sockets.delete(socket))return;
      clearTimeout(deadline);
      clearInterval(pingTimer);
      this.busy.delete(s.name);
      socket.onopen=socket.onmessage=socket.onerror=socket.onclose=null;
      if(this.live(id))void this.fail(h,reason,2000);
      if(!closed)try{socket.close();}catch{/* Already detached. */}
    };
    const expectFrame=()=>{
      clearTimeout(deadline);
      deadline=setTimeout(()=>retire(new Problem("Stream silent")),45000);
    };
    this.sockets.set(socket,()=>retire());
    deadline=setTimeout(()=>retire(new Problem("Stream handshake timed out")),10000);
    socket.onopen=()=>{
      if(!current())return;
      if(pending.size){
        clearTimeout(deadline);
        deadline=setTimeout(()=>retire(new Problem("Stream subscription timed out")),10000);
      }else expectFrame();
      try{for(const msg of s.subscribe??[])socket.send(msg);}
      catch{retire(new Problem("Stream subscription failed"));return;}
      const ping=s.ping;
      if(ping)pingTimer=setInterval(()=>{
        if(!current())return;
        if(socket.readyState!==WebSocket.OPEN){retire(new Problem("Stream disconnected"));return;}
        try{socket.send(ping);}catch{retire(new Problem("Stream heartbeat failed"));}
      },18000);
    };
    socket.onmessage=({data})=>{
      if(!current())return;
      try{
        const at=Date.now();
        if(typeof data!=="string")throw new Problem("Invalid stream frame");
        const bytes=Buffer.byteLength(data);
        this.meter.charge(h,bytes);
        if(bytes>262144)throw new Problem("Invalid stream frame");
        const batch=s.parse(data);
        if(batch.ack!==undefined&&!pending.delete(batch.ack))return;
        // Keep valid early signals but never extend the confirmation deadline
        // or reset the retry count until every request is acknowledged.
        if(!pending.size)expectFrame();
        for(const q of batch.quotes??[]){
          if(!q.symbol||q.symbol.length>50||!Number.isFinite(q.price)||!Number.isFinite(Date.parse(q.at)))
            throw new Problem("Invalid stream quote");
          const prior=this.quotes.get(q.symbol);
          if(!prior||Date.parse(q.at)>=Date.parse(prior.at))this.quotes.set(q.symbol,q);
        }
        if(batch.signals?.length){
          if(this.backlog>=32)throw new Problem("Stream queue full");
          this.backlog++;
          void saveBatch(this.pool,{signals:batch.signals},at,s.name,false,id)
            .then(()=>{if(current()&&!pending.size)this.success(h,0);})
            .catch(()=>retire(new Problem("Stream storage failure")))
            .finally(()=>this.backlog--);
        }else if(!pending.size)this.success(h,0);
      }catch(e){retire(pending.size&&!(e instanceof Problem)?new Problem("Invalid stream subscription response"):e);}
    };
    socket.onerror=()=>retire(new Problem("Stream connection failed"));
    socket.onclose=()=>retire(new Problem("Stream disconnected"),true);
  }
  async start(){
    await this.lease(true);
    try{
      await housekeeping(this.pool);
      await this.lease();
      const prior=(await this.pool.query("select payload from alpha_intelligence.health")).rows.map(r=>r.payload as Health);
      const keys=new Set<string>();
      for(const s of [...this.streams,...this.pollers]){
        // Provider changes must not create stale extra health rows. Keep
        // the original database identity separate from the displayed name.
        const key=("poll" in s && s.storageKey) || s.name;
        if(keys.has(key)||this.health.has(s.name))throw new Problem("Duplicate source name");
        keys.add(key);
        const old=prior.find(h=>(h.storageKey??h.name)===key);
        // A healthy socket from the previous process proves nothing about
        // this connection. Preserve usage and any persisted retry deadline.
        if(old&&"parse" in s&&!old.failures)old.lastSuccess=null;
        let state=old??sourceHealth(s.name);
        if(old && old.name!==s.name){
          const {name,lastSuccess,error,failures,nextAttempt}=old;
          // A replacement provider inherits usage and history, never a
          // successful check or a retry deadline from a different host.
          state={...sourceHealth(s.name),requests:old.requests,bytes:old.bytes,
            previousProvider:{name,lastSuccess,error,failures,nextAttempt}};
          if(old.previousProvider?.name===s.name)state.nextAttempt=old.previousProvider.nextAttempt;
          // The supply check keeps its dRPC primary and its retry schedule.
          if("poll" in s && s.samePrimary)state={...old,name:s.name};
        }
        if(key!==s.name)state.storageKey=key;
        this.health.set(s.name,state);
      }
      this.running=true;
    }catch(error){
      await this.release().catch(()=>console.error("intelligence_lease_release_failed"));
      throw error;
    }
  }
  private disconnect(){
    for(const retire of this.sockets.values())retire();
  }
  stop(){this.running=false;this.disconnect();}
  async run(once=false){
    await this.start();
    let flush=0,maintain=Date.now()+maintenanceInterval,beat=Date.now()+15000,alerts=0,delivering=false;
    const attempted=new Set<string>();
    try{
      await this.checkpoint();
      while(this.running){
        const now=Date.now();
        if(now>=this.leaseDeadline){
          // A laptop or VM may have slept longer than the database lease.
          // Retire old sockets and invalidate all work from the previous UUID.
          this.disconnect();
          this.quotes.clear();
          await this.lease(false,true);
          // A resumed process has a new lease but its old subscriptions are
          // gone. Withdraw their last success before opening replacements.
          for(const stream of this.streams){
            const health=this.health.get(stream.name);
            if(health&&!health.failures)health.lastSuccess=null;
          }
          if(this.streams.length)await this.checkpoint();
          beat=now+15000;
          if(!this.live())continue;
        }
        if(now>=maintain){
          await housekeeping(this.pool);
          maintain=now+maintenanceInterval;
          beat=0;
        }
        if(now>=beat){
          await this.lease();await this.checkpoint();
          beat=now+15000;
        }
        if(!this.live())continue;
        if(now>=flush&&this.quotes.size){
          const batch:Batch={quotes:[...this.quotes.values()]};
          this.quotes.clear();await saveBatch(this.pool,batch,now,"quotes",false,this.id);flush=now+4000;
        }
        if(!this.live())continue;
        if(now>=alerts&&!once){
          await observeReactions(this.pool);
          if(!this.live())continue;
          await reminders(this.pool);alerts=now+10000;
        }
        if(!this.live())continue;
        if(!once&&!delivering&&now>=this.nextDelivery){
          delivering=true;this.nextDelivery=now+3000;
          void deliver(this.pool,undefined,this.id).catch(()=>console.error("intelligence_delivery_failed")).finally(()=>{delivering=false;});
        }
        for(const s of [...(once?[]:this.streams),...this.pollers]){
          const h=this.health.get(s.name)!;
          if(this.busy.has(s.name)||(once&&attempted.has(s.name)))continue;
          if(h.nextAttempt&&Date.parse(h.nextAttempt)>now){attempted.add(s.name);continue;}
          if("poll" in s && this.active>=4)break;
          attempted.add(s.name);
          this.busy.add(s.name);
          if("poll" in s)void this.poll(s,h);
          else this.connect(s,h);
        }
        if(once&&attempted.size===this.pollers.length&&!this.active)break;
        await wait(250);
      }
    }finally{
      this.stop();
      for(let i=0;i<120&&(this.active||this.backlog||delivering);i++)await wait(150);
      if(Date.now()<this.leaseDeadline){
        try{await this.checkpoint();}
        finally{await this.release();}
      }
    }
  }
  private nextDelivery=0;
}
