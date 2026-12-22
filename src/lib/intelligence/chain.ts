import { Problem } from "./transport";
import type { Poller, Signal, Stream, Read } from "./types";

const explorer = "https://eth.blockscout.com";
const contracts = {
  USDC: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
  USDT: "0xdac17f958d2ee523a2206206994597c13d831ec7",
};
type Token = keyof typeof contracts;

// keccak256 event signatures for Circle Mint(address,address,uint256),
// Burn(address,uint256), Tether Issue(uint256), Redeem(uint256).
const supply = [
  ["USDC", "mint", "0xab8530f87dc9b59234c4623bf917212bb2536d647574c8e7e5da92c2ede0c9f8"],
  ["USDC", "burn", "0xcc16f5dbb4873280815c1ee09dbd06736cffcc184412cf7a71a0fdb75d397ca5"],
  ["USDT", "mint", "0xcb8241adb0c3fdb35b70c24ce35c5eb0c17af7431c99f827d44a445ca624176a"],
  ["USDT", "burn", "0x702d5967f45f6513a38ffc42d6ba9bf230bd40e8f53b16363c7eb4fd2deb9a44"],
] as const;
const transfer = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

// Snapshot of Blockscout's public address labels. Attribution is provisional,
// never authorization, and an exchange transfer can be purely internal.
const labels: Record<string,string> = {
  "0x46340b20830761efd32832a74d7169b29feb9758": "Crypto.com",
  "0xcd531ae9efcce479654c4926dec5f6209531ca7b": "Coinbase Prime",
  "0x68e759c07bf2752156c6b20fca70510c1e80ed39": "Binance",
  "0xab782bc7d4a2b306825de5a7730034f8f63ee1bc": "Bitvavo",
  "0x05ff6964d21e5dae3b1010d5ae0465b3c450f381": "Kraken",
};
const hash = /^0x[\da-f]{64}$/i;
const address = /^0x[\da-f]{40}$/i;
const hex = /^0x[\da-f]{1,14}$/i;

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error("Invalid or stale blockchain or filing response");
}

function timestamp(value:string, maxAge:number) {
  const ms = Date.parse(value);
  check(/Z$/.test(value) && ms > Date.now() - maxAge && ms <= Date.now() + 10_000);
  return new Date(ms).toISOString();
}

function tokenEvent(source:string, token:Token, tx:string, index:number, amount:bigint,
                    publishedAt:string|null, action:"mint"|"burn"|"transfer", from = "", to = "", removed = false): Signal[] {
  check(hash.test(tx) && Number.isSafeInteger(index) && index >= 0);
  const leaving = labels[from];
  const entering = labels[to];
  const movement = action === "transfer";
  const flow = movement && (entering || leaving);
  const minimum = flow ? 100_000 : movement ? 1_000_000 : 50_000;
  if (amount < BigInt(minimum) * BigInt(1_000_000)) return [];
  const units = BigInt(1_000_000);
  const fraction = String(amount % units).padStart(6,"0").replace(/0+$/, "");
  const quantity = (amount / units).toLocaleString("en-US") + (fraction ? "." + fraction : "") + " " + token;
  const route = [leaving && "outflow from " + leaving + "-labeled address",
                 entering && "inflow to " + entering + "-labeled address"].filter(Boolean).join(" and ");
  const summary = flow ? quantity + " " + route : token + " " + action + " of " + quantity;
  return [{
    source, kind: flow || removed ? "report" : "measurement", category: flow ? "flows" : movement ? "whale" : "stablecoin",
    headline: (removed ? "Ethereum reorganization removed log • " : "Ethereum • ") + summary,
    url: explorer + "/tx/" + tx + "?tab=logs", publishedAt, assets:[token,"ETH"],
    externalId: "eth:" + tx.toLowerCase() + ":" + index + (removed ? ":removed" : ""),
    detail: removed ? "A previously reported log was removed. Its transaction may be included again."
      : flow ? "Blockscout labels are provisional. This may be internal and does not prove a purchase or sale."
      : "Observed Ethereum event, subject to reorganization. The purpose of the transaction is unknown.",
  }];
}

type Log = { address:string; data:string; logIndex:string; transactionHash:string; topics:string[];
             timeStamp?:string; blockTimestamp?:string; removed?:boolean };

function decode(log:Log, source:string): Signal[] {
  const token = (Object.keys(contracts) as Token[]).find(t => contracts[t] === log.address.toLowerCase());
  check(token && hash.test(log.data) && hex.test(log.logIndex) && Array.isArray(log.topics));
  const signature = log.topics[0];
  const match = supply.find(([asset,,topic]) => asset === token && signature === topic);
  check(match || signature === transfer);
  const time = log.timeStamp ?? log.blockTimestamp;
  if (time !== undefined) check(hex.test(time));
  const publishedAt = !time || log.removed ? null : timestamp(new Date(Number(time)*1000).toISOString(), 3_600_000);
  function party(value:string) {
    check(/^0x0{24}[\da-f]{40}$/i.test(value));
    return "0x" + value.slice(-40).toLowerCase();
  }
  return tokenEvent(source,token,log.transactionHash,Number(log.logIndex),BigInt(log.data),publishedAt,
    match ? match[1] : "transfer",match ? "" : party(log.topics[1]),match ? "" : party(log.topics[2]),log.removed);
}

export function chainStreams(): Stream[] {
  const name = "PublicNode • Ethereum logs";
  const wallets = Object.keys(labels).map(key => "0x" + key.slice(2).padStart(64,"0"));
  const filters = [[supply.map(row => row[2])],[transfer,wallets],[transfer,null,wallets]];
  return [{
    name, url:"wss://ethereum-rpc.publicnode.com",
    subscribe: filters.map((topics,i) => JSON.stringify({
      jsonrpc:"2.0", id:i+1, method:"eth_subscribe", params:["logs",{address:Object.values(contracts),topics}],
    })),
    ping: JSON.stringify({jsonrpc:"2.0",id:4,method:"eth_blockNumber",params:[]}),
    parse(data) {
      const msg = JSON.parse(data);
      check(msg.jsonrpc === "2.0" && !msg.error);
      if (msg.method === "eth_subscription") return {signals:decode(msg.params.result,name)};
      check(msg.method===undefined && [1,2,3,4].includes(msg.id) && typeof msg.result==="string" && /^0x[\da-f]+$/i.test(msg.result));
      // ID 4 checks the node's head. It cannot confirm any of the log filters.
      return msg.id===4 ? {} : {ack:msg.id};
    },
  }];
}

type Provider = "dRPC"|"PublicNode";
const endpoints = {dRPC:"https://eth.drpc.org",PublicNode:"https://ethereum-rpc.publicnode.com"};
const quantity = /^0x(?:0|[1-9a-f][0-9a-f]{0,12})$/;
const encoded = (n:number) => "0x"+n.toString(16);
function integer(raw:unknown) {
  check(typeof raw==="string" && quantity.test(raw) && Number.isSafeInteger(Number(raw)));
  return Number(raw);
}
function rpcReader(read:Read,provider:Provider){
  let id=0;
  return async(method:"eth_chainId"|"eth_blockNumber"|"eth_getBlockByNumber"|"eth_getLogs",params:unknown[]=[])=>{
    const body=JSON.stringify({jsonrpc:"2.0",id:++id,method,params});
    const result=JSON.parse(await read(endpoints[provider],{"Content-Type":"application/json"},body));
    check(result?.jsonrpc==="2.0" && result.id===id && !result.error && result.result!=null);
    return result.result;
  };
}

async function header(rpc:ReturnType<typeof rpcReader>,height:number|"latest"){
  const row=await rpc("eth_getBlockByNumber",[height==="latest"?height:encoded(height),false]);
  const number=integer(row.number);
  check(number>96 && (height==="latest"||height===number) && hash.test(row.hash) && hash.test(row.parentHash));
  const seconds=integer(row.timestamp);
  const at=timestamp(new Date(seconds*1000).toISOString(),180_000);
  check(Array.isArray(row.transactions) && row.transactions.every((tx:unknown)=>typeof tx==="string"&&hash.test(tx)));
  return {number,seconds,at,hash:row.hash as string,parent:row.parentHash as string,transactions:row.transactions as string[]};
}

type Header = Awaited<ReturnType<typeof header>>;
function verifiedTransfers(logs:unknown,blocks:Map<number,Header>,source:string,asset?:Token) {
  check(Array.isArray(logs) && logs.length<=2000);
  const signals:Signal[]=[];
  const indexes=new Set<string>();
  for (const log of logs) {
    const height=integer(log.blockNumber);
    const block=blocks.get(height);
    const key=height+":"+integer(log.logIndex);
    check(block && log.removed===false && log.blockHash===block.hash && !indexes.has(key));
    check(hash.test(log.transactionHash) && block.transactions[integer(log.transactionIndex)]===log.transactionHash);
    for(const stamp of [log.timeStamp,log.blockTimestamp]){
      if(stamp!==undefined)check(integer(stamp)===block.seconds);
    }
    check(hash.test(log.data) && address.test(log.address) &&
      (asset ? contracts[asset]===log.address.toLowerCase() : Object.values(contracts).includes(log.address.toLowerCase())) &&
      Array.isArray(log.topics) && log.topics.length===3 && log.topics[0]===transfer &&
      log.topics.slice(1).every((v:unknown)=>typeof v==="string" && /^0x0{24}[\da-f]{40}$/i.test(v)));
    indexes.add(key);
    // Mints and burns belong to the separate supply feed. A matching
    // canonical header supplies the time when the RPC omits it on the log.
    if (!log.topics.slice(1).some((v:string)=>/^0x0{64}$/.test(v)))
      signals.push(...decode({...log,blockTimestamp:encoded(block.seconds)},source));
  }
  return signals;
}

// Keep the token-specific windows separate from the independent two-token
// sample. These are recent observations, not a continuous Ethereum ledger.
function recentTransfers(asset?:Token):Poller {
  const name="PublicNode • "+(asset ? asset+" transfers" : "Ethereum transfer sample");
  return {
    name, storageKey:asset ? "Blockscout • "+asset+" transfers" : "dRPC • Ethereum transfer sample",
    intervalSec:asset?240:360,conserveSec:asset?360:480,
    async poll(read){
      const rpc=rpcReader(read,"PublicNode");
      check(await rpc("eth_chainId")==="0x1");
      const head=integer(await rpc("eth_blockNumber"));
      check(head>101);
      const toBlock=head-(asset?3:2), fromBlock=asset?toBlock-1:toBlock;
      const blocks=new Map<number,Header>();
      for(let height=fromBlock;height<=toBlock;height++){
        const current=await header(rpc,height);
        const previous=blocks.get(height-1);
        if(previous)check(current.parent===previous.hash && current.seconds>previous.seconds);
        blocks.set(height,current);
      }
      const latest=blocks.get(toBlock)!;
      const logs=await rpc("eth_getLogs",[{
        address:asset?contracts[asset]:Object.values(contracts),topics:[transfer],
        fromBlock:encoded(fromBlock),toBlock:encoded(toBlock)
      }]);
      const signals=verifiedTransfers(logs,blocks,name,asset);
      timestamp(latest.at,120_000);
      return {signals,chainRead:{provider:"PublicNode",records:logs.length,fromBlock,toBlock,at:latest.at}};
    },
  };
}

async function readSupply(read:Read,provider:Provider){
  const rpc=rpcReader(read,provider);
  check(await rpc("eth_chainId")==="0x1");
  const latest=await header(rpc,"latest");
  const toBlock=latest.number,fromBlock=toBlock-95;
  const logs=await rpc("eth_getLogs",[{
    address:Object.values(contracts),topics:[supply.map(row=>row[2])],
    fromBlock:encoded(fromBlock),toBlock:encoded(toBlock)
  }]);
  check(Array.isArray(logs) && logs.length<=2000);
  const signals:Signal[]=[];
  for(const log of logs){
    const number=integer(log.blockNumber);
    check(number>=fromBlock && number<=toBlock && !log.removed && hash.test(log.blockHash) && log.topics[0]!==transfer);
    if(number===toBlock)check(log.blockHash===latest.hash);
    signals.push(...decode(log,provider+" • stablecoin supply"));
  }
  timestamp(latest.at,120_000);
  return {signals,chainRead:{provider,records:logs.length,fromBlock,toBlock,at:latest.at}};
}
function supplyRecovery():Poller {
  return {
    name:"Ethereum • stablecoin supply",storageKey:"dRPC • stablecoin supply",samePrimary:true,intervalSec:360,
    async poll(read){
      try{return await readSupply(read,"dRPC");}
      catch(e){
        // Keep the dRPC host cooldown. Never retry a rejected payload,
        // budget exhaustion or a retired worker on another endpoint.
        if(!(e instanceof Problem) || !["HTTP 429","HTTP 503","Provider cooldown"].includes(e.label))throw e;
        const backup=await readSupply(read,"PublicNode");
        return {...backup,chainRead:{...backup.chainRead,fallback:"dRPC "+e.label}};
      }
    },
  };
}

async function explorerTransfers(asset:Token,read:Read) {
  const path = "/api/v2/tokens/" + contracts[asset] + "/transfers";
  const key = process.env.INTELLIGENCE_BLOCKSCOUT_API_KEY?.trim();
  if (!key) throw new Error("Blockscout key required");
  // The universal REST API uses the Ethereum chain ID and query authentication.
  // Never reuse its request URL for a public event, diagnostics or cache entry.
  if (!/^[\w.-]{16,160}$/.test(key)) throw new Error("Invalid Blockscout configuration");
  try {
    return JSON.parse(await read("https://api.blockscout.com/1"+path+"?apikey="+encodeURIComponent(key)));
  } catch (error) {
    if (error instanceof Problem) throw error;
    throw new Error("Blockscout data unavailable");
  }
}

function transfers(asset:Token): Poller {
  if(!process.env.INTELLIGENCE_BLOCKSCOUT_API_KEY?.trim())return recentTransfers(asset);
  const name = "Blockscout • " + asset + " transfers";
  return {
    name, intervalSec:240,
    async poll(read) {
      const {items} = await explorerTransfers(asset,read);
      check(Array.isArray(items) && items.length);
      const signals:Signal[] = [];
      for (const item of items) {
        check(item.token.address_hash.toLowerCase() === contracts[asset] && item.total.decimals === "6" &&
          /^\d{1,78}$/.test(item.total.value) && address.test(item.from.hash) && address.test(item.to.hash));
        // Issuer events use the separate canonical supply log, never a zero-address transfer.
        if ([item.from.hash,item.to.hash].some(x => /^0x0{40}$/.test(x))) continue;
        signals.push(...tokenEvent(name,asset,item.transaction_hash,item.log_index,BigInt(item.total.value),
          timestamp(item.timestamp,600_000),"transfer",item.from.hash.toLowerCase(),item.to.hash.toLowerCase()));
      }
      return {signals,chainRead:{provider:"Blockscout",records:items.length}};
    },
  };
}

function bitcoin(): Poller {
  const name = "mempool.space • BTC sample";
  return {
    name, intervalSec:30,
    async poll(read) {
      const rows = JSON.parse(await read("https://mempool.space/api/mempool/recent"));
      check(Array.isArray(rows) && rows.length);
      const signals:Signal[] = [];
      for (const {txid,value} of rows) {
        check(/^[\da-f]{64}$/.test(txid) && Number.isSafeInteger(value) && value >= 0 && value <= 21e14);
        if (value >= 100e8) signals.push({
          source:name, externalId:"btc:" + txid, category:"whale", kind:"report", assets:["BTC"], publishedAt:null,
          url:"https://mempool.space/tx/" + txid,
          headline:"Unconfirmed BTC transaction • " + (value / 1e8).toFixed(8) + " BTC in gross outputs",
          detail:"Mempool sample. Gross outputs can include change to the same holder. This is not a verified payment.",
        });
      }
      return {signals};
    },
  };
}

type XbrlFact = { accn:string; end:string; start:string; val:number };

function filingPoller(agent:string, cik:string, ticker:string, asset:string):Poller {
  const name = "SEC EDGAR • " + ticker;
  const headers = {"User-Agent":agent};
  const etf = ticker !== "MSTR";
  return {
    name, intervalSec:etf ? 1800 : 600,
    async poll(read) {
      const company = JSON.parse(await read("https://data.sec.gov/submissions/CIK" + cik + ".json", headers));
      check(company.cik === cik && company.tickers.includes(ticker));
      const rows = company.filings.recent;
      check(Array.isArray(rows.form) && rows.form.length);
      const signals:Signal[] = [];
      for (let i=0; i<Math.min(rows.form.length,40); i++) {
        const form = rows.form[i];
        if (!/^(?:8-K|10-Q|10-K)(?:\/A)?$/.test(form)) continue;
        const accepted = rows.acceptanceDateTime[i];
        if (Date.parse(accepted) < Date.now()-7*86400_000) continue;
        const publishedAt = timestamp(accepted, 8*86400_000);
        const accn = rows.accessionNumber[i];
        const doc = rows.primaryDocument[i];
        check(/^\d{10}-\d{2}-\d{6}$/.test(accn) && /^[a-z\d_.-]+\.html?$/i.test(doc));
        const filing:Signal = {
          source:name, externalId:accn, kind:"official", category:"flows", publishedAt, assets:[ticker,asset],
          url:"https://www.sec.gov/Archives/edgar/data/" + Number(cik) + "/" + accn.replaceAll("-","") + "/" + doc,
          headline:(etf ? ticker + " ETF" : "Strategy Inc") + " • Form " + form + " filed (" + accn + ")",
          detail:"A regulatory filing is available. The filing type alone does not establish a trade.",
        };
        signals.push(filing);
      }
      const periodic = etf && signals.find(s => s.headline.includes("Form 10-"));
      if (periodic) {
        const facts = JSON.parse(await read("https://data.sec.gov/api/xbrl/companyfacts/CIK" + cik + ".json",headers));
        check(facts.cik === cik && facts.facts["us-gaap"]);
        const gaap = facts.facts["us-gaap"];
        const shares:XbrlFact[] = gaap.StockIssuedDuringPeriodSharesPeriodIncreaseDecrease?.units.shares ?? [];
        // A filing often includes comparative periods. Use only its latest period and
        // match both boundaries before joining a separately disclosed gross purchase.
        const fact = shares.filter(x => x.accn === periodic.externalId)
          .sort((a,b) => b.end.localeCompare(a.end) || b.start.localeCompare(a.start))[0];
        if (fact) {
          check(/^\d{4}-\d\d-\d\d$/.test(fact.start) && /^\d{4}-\d\d-\d\d$/.test(fact.end) &&
            fact.start <= fact.end && Number.isSafeInteger(fact.val));
          const purchases:XbrlFact[] = gaap.CryptoAssetPurchase?.units.USD ?? [];
          const gross = purchases.find(x => x.accn === fact.accn && x.start === fact.start && x.end === fact.end);
          signals.push({
            ...periodic, externalId:periodic.externalId + ":shares",
            headline:ticker + " ETF • net shares issued " + fact.val.toLocaleString("en-US") + " (" + fact.start + " to " + fact.end + ")",
            detail:"Reported share change for the filing period, not daily cash flow." +
              (gross && Number.isSafeInteger(gross.val) && gross.val >= 0
                ? " Gross crypto asset purchases of $" + gross.val.toLocaleString("en-US") + " for the same period." : ""),
          });
        }
      }
      return {signals};
    },
  };
}

export function chainPollers():Poller[] {
  const pollers = [bitcoin(),transfers("USDC"),transfers("USDT"),supplyRecovery(),recentTransfers()];
  const agent = process.env.INTELLIGENCE_SEC_USER_AGENT?.trim();
  if (agent && /^[\x20-\x7e]{8,180}$/.test(agent) && /\S+@\S+\.\S+/.test(agent)) {
    pollers.push(filingPoller(agent,"0001050446","MSTR","BTC"),
      filingPoller(agent,"0001980994","IBIT","BTC"), filingPoller(agent,"0002000638","ETHA","ETH"));
  }
  return pollers;
}
