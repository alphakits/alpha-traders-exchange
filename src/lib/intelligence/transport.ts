import { setTimeout as sleep } from "node:timers/promises";
import type { Health, Poller, Read } from "./types";
import { hash, validLink } from "./store";

export class Problem extends Error {
  constructor(public label:string,public delay=0){super(label);}
}
export function delayFor(minimum:number, failures:number, empty:number, retry=0) {
  const ms=failures?Math.max(minimum,Math.min(3600000,5000*2**Math.min(10,failures-1)))
    : minimum*(1+Math.min(4,Math.floor(empty/6))*.25);
  return Math.max(retry,Math.ceil(ms*(1+Math.random()*.08)));
}

// With adequate daily headroom, avoid doubling the wait on a quiet news
// feed. Publisher floors still apply, including on budget-constrained days.
export function successDelay(p: Pick<Poller,"intervalSec"|"timelyNews"|"rss"|"inReleaseWindow"|"conserveSec">, quiet: number,
  budget: Pick<Meter,"requests"|"maxCalls"|"bytes"|"maxBytes">, now = Date.now(), floorSec = 0) {
  // A faster index read is optional. Restore the original interval once
  // projected usage reaches 70%, before the general 80% quiet-feed backoff.
  const dayFraction = (now % 86_400_000) / 86_400_000;
  const accelerate = budget.requests < budget.maxCalls * dayFraction * 0.7 &&
    budget.bytes < budget.maxBytes * dayFraction * 0.7;
  const minimum = Math.max(p.intervalSec, floorSec, accelerate ? 0 : p.conserveSec ?? 0) * 1000;
  const normal = delayFor(minimum, 0, quiet);
  const fixed=p.rss || (p.inReleaseWindow && p.intervalSec===60);
  if (minimum <= 0 || (!fixed && (!p.timelyNews || minimum > 300_000))) return normal;
  // Conserve at least 20% headroom relative to the elapsed UTC day.
  // Leave the normal backoff in place when budgets are small or exhausted.
  const share = dayFraction * 0.8;
  if (!(budget.requests < budget.maxCalls * share && budget.bytes < budget.maxBytes * share)) return normal;
  if (fixed) return minimum;
  return Math.min(normal, Math.max(minimum, 285_000));
}
export function retryAfter(value:string|null) {
  if(!value) return 0;
  const ms=/^\d+$/.test(value)?Number(value)*1000:Date.parse(value)-Date.now();
  return Number.isFinite(ms)?Math.max(0,ms):0;
}
export function dailyLimit(name:string,ceiling:number) {
  const n=Number(process.env[name]);
  return Number.isSafeInteger(n)&&n>=0?Math.min(n,ceiling):ceiling;
}
export class Meter {
  requests=0;
  bytes=0;
  day=new Date().toISOString().slice(0,10);
  readonly maxBytes=dailyLimit("INTELLIGENCE_MAX_DAILY_BYTES",1073741824);
  readonly maxCalls=dailyLimit("INTELLIGENCE_MAX_DAILY_REQUESTS",60000);
  rotateDay(){
    const today=new Date().toISOString().slice(0,10);
    if(this.day!==today){this.day=today;this.bytes=this.requests=0;}
  }
  charge(h:Health,bytes?:number){
    this.rotateDay();
    if(this.bytes>=this.maxBytes || (bytes===undefined&&this.requests>=this.maxCalls))
      throw new Problem("Daily limit",Date.parse(this.day)+86400000-Date.now());
    if(bytes===undefined){h.requests++;this.requests++;}
    else {
      // Include the packet already received in usage, but reject its payload
      // if it crosses the daily allowance.
      this.bytes+=bytes;h.bytes+=bytes;
      if(this.bytes>this.maxBytes)throw new Problem("Daily limit",Date.parse(this.day)+86400000-Date.now());
    }
  }
}

// Only source adapters provide URLs. Never follow redirects with credentials or
// retain full URLs in diagnostics. Revalidate small documents using ETag.
export class Transport {
  private cache=new Map<string,{etag:string;body:string;lifetime?:number}>();
  private slots=new Map<string,number>();
  private gates=new Map<string,Promise<void>>();
  private pausedUntil=new Map<string,number>();
  constructor(readonly meter:Meter,private request=fetch){}

  cooldowns():Record<string,number>{
    const now=Date.now();
    for(const [host,until] of this.pausedUntil)if(until<=now)this.pausedUntil.delete(host);
    return Object.fromEntries(this.pausedUntil);
  }
  restoreCooldowns(data:unknown){
    if(!data||typeof data!=="object"||Array.isArray(data))return;
    const now=Date.now();
    for(const [host,until] of Object.entries(data)){
      if(host.length>253||!host.split(".").every(label=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label)))continue;
      if(typeof until!=="number"||!Number.isSafeInteger(until)||until<=now||until>8.64e15)continue;
      const key=host.toLowerCase();
      this.pausedUntil.set(key,Math.max(until,this.pausedUntil.get(key)??0));
    }
  }
  private checkCooldown(host:string){
    const remaining=(this.pausedUntil.get(host)??0)-Date.now();
    if(remaining>0)throw new Problem("Provider cooldown",remaining);
    this.pausedUntil.delete(host);
  }

  // Serialise starts through receipt of response headers. A second adapter on
  // this host must see the first adapter's Retry-After even when the response
  // arrives after normal request spacing. Long delays go back to the scheduler.
  private async dispatch(host:string,send:()=>Promise<Response>){
    this.checkCooldown(host);
    const previous=this.gates.get(host);
    const deadline=Date.now()+15000;
    let release!:()=>void;
    const gate=new Promise<void>(resolve=>{release=resolve;});
    this.gates.set(host,gate);
    try{
      if(previous)await previous;
      this.checkCooldown(host);
      const slot=Math.max(Date.now(),this.slots.get(host)??0);
      // Slow headers alone may consume the entire queue window, even
      // when the next slot has already opened. Return a positive deferral.
      if(slot>deadline)throw new Problem("Provider queue busy",Math.max(1000,slot-Date.now()));
      const wait=slot-Date.now();
      if(wait>0)await sleep(wait);
      this.checkCooldown(host);
      this.slots.set(host,Date.now()+(host==="www.ecb.europa.eu"?5100:host==="eth.blockscout.com"?3000:host==="eth.drpc.org"?2000:host==="ethereum-rpc.publicnode.com"?800:300));
      const response=await send();
      if(response.status===403){
        // A refusal applies to this endpoint. Only an explicit Retry-After
        // pauses other adapters on this host. Keep the status even if cleanup fails.
        const retry=retryAfter(response.headers.get("retry-after"));
        if(retry>0)this.pausedUntil.set(host,Math.max(this.pausedUntil.get(host)??0,Math.min(8.64e15,Date.now()+retry)));
        void response.body?.cancel().catch(()=>{});
        throw new Problem("HTTP 403",Math.max(3600000,retry));
      }
      if(response.status===429||response.status===503){
        const delay=Math.max(retryAfter(response.headers.get("retry-after"))||5000,
          host==="eth.drpc.org" && response.status===429 ? 360_000 : 0);
        const until=Math.min(8.64e15,Date.now()+delay);
        this.pausedUntil.set(host,Math.max(until,this.pausedUntil.get(host)??0));
        void response.body?.cancel().catch(()=>{});
        throw new Problem("HTTP "+response.status,delay);
      }
      return response;
    }finally{
      if(this.gates.get(host)===gate)this.gates.delete(host);
      release();
    }
  }
  reader(h:Health,active:()=>boolean=()=>true):Read {
    let calls=0;
    return async (url,headers={},rpcBody,onCacheLifetime)=>{
      if(rpcBody!==undefined){
        if(!["https://eth.drpc.org","https://ethereum-rpc.publicnode.com"].includes(url) || Buffer.byteLength(rpcBody)>8192)throw new Problem("Invalid RPC destination");
        const parsed=JSON.parse(rpcBody);
        const methods=Array.isArray(parsed)?parsed:[parsed];
        if(!methods.length||methods.length>5||methods.some(m=>{
          if(m?.jsonrpc!=="2.0")return true;
          if(m.method==="eth_getBlockByNumber"){
            const p=m.params;
            return !Array.isArray(p)||p.length!==2||p[1]!==false||typeof p[0]!=="string"||
              !(p[0]==="latest" || /^0x[1-9a-f][0-9a-f]{0,12}$/.test(p[0]));
          }
          return !["eth_getLogs","eth_chainId","eth_blockNumber"].includes(m.method);
        }))
          throw new Problem("Invalid RPC method");
      }
      if(++calls>10||!validLink(url)) throw new Problem("Request rejected");
      const host=new URL(url).hostname;
      const key=hash(url+JSON.stringify(headers));
      // FRED and Blockscout authenticate by query. Never retain echoed keys in bodies or ETags.
      const cacheable=rpcBody===undefined&&host!=="api.stlouisfed.org"&&host!=="api.blockscout.com";
      const cached=cacheable?this.cache.get(key):undefined;
      const response=await this.dispatch(host,()=>{
        // The worker may have retired while queued for a shared provider.
        if(!active())throw new Problem("Worker lease unavailable");
        this.meter.charge(h);
        return this.request(url,{...(rpcBody!==undefined?{method:"POST",body:rpcBody}:{}),redirect:"error",signal:AbortSignal.timeout(12000),headers:{
          "User-Agent":"AlphaIntelligence/1.0 (+https://www.alphatraders.co.il)",...headers,...(rpcBody!==undefined?{"Content-Type":"application/json"}:{}),
          ...(cached?{"If-None-Match":cached.etag}:{})}});
      });
      const control=response.headers.get("cache-control")??"";
      const noStore=/(?:^|,)\s*no-store\s*(?:,|$)/i.test(control);
      if(noStore)this.cache.delete(key);
      let lifetime:number|undefined;
      let reportLifetime:(()=>void)|undefined;
      if(onCacheLifetime && (response.ok || response.status===304)){
        const age=control.match(/(?:^|,)\s*max-age\s*=\s*"?(\d+)"?\s*(?:,|$)/i);
        if(age && !/(?:^|,)\s*(?:no-store|no-cache)\b/i.test(control))lifetime=Number(age[1]);
        // A 304 can omit the unchanged representation's cache metadata.
        if(response.status===304 && !control)lifetime=cached?.lifetime;
        // Keep the full lifetime for a later 304. Only this HTTP response
        // has aged. The configured interval and the XML TTL still apply.
        if(lifetime!==undefined){
          const raw=response.headers.get("age")??"";
          const elapsed=/^\d+$/.test(raw)?Number(raw):0;
          const remaining=lifetime-(Number.isSafeInteger(elapsed)?elapsed:0);
          const received=performance.now();
          // Cache age advances during a slow download. Account only for
          // complete seconds, leaving the XML TTL and adapter floors intact.
          reportLifetime=()=>onCacheLifetime(Math.max(0,remaining-Math.max(0,Math.floor((performance.now()-received)/1000))));
        }
        if(cached && response.status===304)cached.lifetime=lifetime;
      }
      if(response.status===304||!response.ok||!response.body)reportLifetime?.();
      if(response.status===304&&cached)return cached.body;
      if(!response.ok||!response.body){
        void response.body?.cancel().catch(()=>{});
        throw new Problem("HTTP "+response.status,retryAfter(response.headers.get("retry-after")));
      }
      const chunks:Buffer[]=[];
      let size=0;
      const reader=response.body.getReader();
      try{
        while(true){
          const {done,value}=await reader.read();
          if(done)break;
          if(!active())throw new Problem("Worker lease unavailable");
          this.meter.charge(h,value.length);
          size+=value.length;
          if(size>2097152)throw new Problem("Response too large");
          chunks.push(Buffer.from(value));
        }
      }finally{await reader.cancel().catch(()=>{});reportLifetime?.();}
      const body=Buffer.concat(chunks).toString("utf8");
      const etag=response.headers.get("etag");
      this.cache.delete(key);
      // The White House news listing can exceed 200 kB. It is a single fixed URL.
      const limit=url==="https://www.whitehouse.gov/news/"?400000:200000;
      if(!noStore&&cacheable&&etag&&size<=limit&&this.cache.size<80)this.cache.set(key,{etag,body,lifetime});
      return body;
    };
  }
}
