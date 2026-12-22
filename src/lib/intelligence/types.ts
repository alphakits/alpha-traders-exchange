export type Category = "news"|"social"|"macro"|"politics"|"regulation"|"security"|"whale"|"liquidation"|"derivatives"|"price"|"stablecoin"|"flows"|"health";
export type Sensitivity = "maximum"|"moderate"|"high"|"critical";
export type Signal = {
  source:string; url:string; headline:string; publishedAt:string|null; category:Category;
  kind:"official"|"report"|"social"|"measurement"|"system";
  assets?:string[]; detail?:string; externalId?:string;
  notionalUsdt?: number; liquidationSide?: "long" | "short";
};
export type Assessment = { explanation:string; why:string; assets:string[]; score:number;
  severity:"critical"|"high"|"moderate"|"early-signal"; direction:"bullish"|"bearish"|"mixed"|"neutral";
  confidence:"low"|"medium"|"high"; status:"confirmed"|"unconfirmed"|"developing" };
export type Observation = {percent:number;seconds:number};
export type PollTiming = {previousReadAt:string; floorSec:number|null};
export type IntelEvent = Signal & Assessment & { id:string; pollTiming?:PollTiming & {feed:string}; backfill?:boolean; detectedAt:string; latencyMs:number|null; reaction?:string; observation?:Observation; sources:string[] };
export type Quote = { symbol:string; price:number; currency:string; at:string; source:string; changePct?:number; volatilityPct?:number; fundingPct?:number; openInterest?:number };
export type Scheduled = {id:string; title:string; at:string; source:string; url:string; country:string; major:boolean; actual?:string; forecast?:string; previous?:string};
export type Batch = {latestPublication?:string; signals?:Signal[]; refreshFloorSec?:number; quotes?:Quote[]; calendar?:Scheduled[]};
export type Read = (url:string,headers?:Record<string,string>,body?:string, onCacheLifetime?:(seconds:number)=>void)=>Promise<string>;
export type ChainRead = {
  provider:"PublicNode"|"dRPC"|"Blockscout"; records:number; fromBlock?:number; toBlock?:number;
  at?:string; fallback?:string;
};
export type Poller = { name:string; storageKey?:string; samePrimary?:boolean; intervalSec:number; inReleaseWindow?:boolean; timelyNews?:boolean; conserveSec?:number; rss?:boolean; poll:(read:Read, onRefreshFloor?:(seconds:number)=>void)=>Promise<Batch & {chainRead?:ChainRead; onSaved?:()=>void; onSaving?:()=>()=>void}> };
// ack is the 1-based position of a successfully confirmed subscribe request.
// Pongs and data frames are never subscription acknowledgments.
export type Stream = { name:string; url:string; subscribe?:string[]; parse:(data:string)=>Batch & {ack?:number}; ping?:string };
export type Health = {name:string; storageKey?:string; chainRead?:ChainRead;
  previousProvider?:{name:string; lastSuccess:string|null; error:string|null; failures:number; nextAttempt:string|null};
  lastSuccess:string|null; lastReadAt?:string; latestPublication?:string|null; pollGapSec?:number|null; refreshFloorSec?:number; failures:number; error:string|null; nextAttempt:string|null; updatedAt:string; requests:number; bytes:number};
export type PushTest = {queuedAt:string; status:"pending"|"accepted"|"failed"|"expired"};
export type Snapshot = {events:IntelEvent[]; quotes:Quote[]; calendar:Scheduled[]; health:Health[]; sensitivity:Sensitivity; push:boolean; pushTest?:PushTest; vapidKey:string|null; next:string|null; stats:{p50:number|null;p95:number|null;samples:number;events:number;workerAt:string|null;bytes:number;requests:number;dbBytes:number;monthlyUsd:number|null;alerts:number;failed?:number}};
