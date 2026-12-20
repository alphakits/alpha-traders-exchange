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

type RecoveryHead = { block?: { height:number; observedAt:number } };
function supplyRecovery(shared:RecoveryHead): Poller {
  // Independent of the live WebSocket and Blockscout's transfer API. A single
  // bounded topic filter covers all four supply events. Do not retry in this
  // adapter. Propagate transport failures, including provider Retry-After.
  const name = "dRPC • stablecoin supply";
  return {
    name, intervalSec:360,
    async poll(read) {
      let id = 0;
      async function rpc(method:"eth_chainId"|"eth_blockNumber"|"eth_getLogs",params:unknown[] = []) {
        const body = JSON.stringify({jsonrpc:"2.0",id:++id,method,params});
        const response = JSON.parse(await read("https://eth.drpc.org",{"Content-Type":"application/json"},body));
        check(response.jsonrpc === "2.0" && response.id === id && !response.error);
        return response.result;
      }
      check(await rpc("eth_chainId") === "0x1");
      const head = await rpc("eth_blockNumber");
      check(typeof head==="string" && hex.test(head) && Number.isSafeInteger(Number(head)) && Number(head)>96);
      const observedAt=Date.now();
      const first = Number(head)-95;
      const logs = await rpc("eth_getLogs",[{
        address:Object.values(contracts), topics:[supply.map(row => row[2])],
        fromBlock:"0x"+first.toString(16),toBlock:head,
      }]);
      check(Array.isArray(logs) && logs.length <= 2000);
      const signals:Signal[] = [];
      for (const log of logs) {
        check(hex.test(log.blockNumber) && Number(log.blockNumber) >= first && Number(log.blockNumber) <= Number(head));
        check(!log.removed && hash.test(log.blockHash) && log.topics[0] !== transfer);
        signals.push(...decode(log,name));
      }
      // Expose the verified mainnet height only after the supply read has
      // succeeded and its batch is durable under the active worker lease.
      return {signals,onSaved(){shared.block={height:Number(head),observedAt};}};
    },
  };
}

// One additional read per verified supply poll at most. Two blocks of
// confirmation reduce reorg noise. This is not a continuous transfer ledger.
function transferSample(shared:RecoveryHead): Poller {
  const name = "dRPC • Ethereum transfer sample";
  return {
    name, intervalSec:360,
    async poll(read) {
      const head=shared.block;
      shared.block=undefined;
      const age=head ? Date.now()-head.observedAt : -1;
      if(!head || age<0 || age>90_000)throw new Problem("Waiting for verified block",15_000);
      const block = "0x"+(head.height-2).toString(16);
      const body=JSON.stringify({jsonrpc:"2.0",id:1,method:"eth_getLogs",params:[
        {address:Object.values(contracts),topics:[transfer],fromBlock:block,toBlock:block}
      ]});
      const data=JSON.parse(await read("https://eth.drpc.org",{"Content-Type":"application/json"},body));
      check(data.jsonrpc==="2.0" && data.id===1 && !data.error);
      const logs=data.result;
      check(Array.isArray(logs) && logs.length<=2000);
      const signals:Signal[]=[];
      const indexes=new Set<number>();
      for (const log of logs) {
        check(log.removed===false && log.blockNumber===block && hash.test(log.blockHash) &&
          log.blockHash===logs[0].blockHash && log.blockTimestamp===logs[0].blockTimestamp &&
          hex.test(log.blockTimestamp) && log.timeStamp===undefined && hash.test(log.transactionHash) &&
          hex.test(log.logIndex) && Number.isSafeInteger(Number(log.logIndex)) &&
          !indexes.has(Number(log.logIndex)) && hash.test(log.data) && address.test(log.address) &&
          Object.values(contracts).includes(log.address.toLowerCase()) && Array.isArray(log.topics) &&
          log.topics.length===3 && log.topics[0]===transfer && log.topics.slice(1).every((v:unknown)=>
            typeof v==="string" && /^0x0{24}[\da-f]{40}$/i.test(v)));
        indexes.add(Number(log.logIndex));
        // A zero address is an issuer event covered by supplyRecovery.
        const decoded=decode(log,name);
        if (!log.topics.slice(1).some((v:string)=>/^0x0{64}$/.test(v))) signals.push(...decoded);
      }
      return {signals};
    },
  };
}

async function explorerTransfers(asset:Token,read:Read) {
  const path = "/api/v2/tokens/" + contracts[asset] + "/transfers";
  const key = process.env.INTELLIGENCE_BLOCKSCOUT_API_KEY?.trim();
  if (!key) return JSON.parse(await read(explorer + path));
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
      return {signals};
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
  const shared:RecoveryHead={};
  const pollers = [bitcoin(),transfers("USDC"),transfers("USDT"),supplyRecovery(shared),transferSample(shared)];
  const agent = process.env.INTELLIGENCE_SEC_USER_AGENT?.trim();
  if (agent && /^[\x20-\x7e]{8,180}$/.test(agent) && /\S+@\S+\.\S+/.test(agent)) {
    pollers.push(filingPoller(agent,"0001050446","MSTR","BTC"),
      filingPoller(agent,"0001980994","IBIT","BTC"), filingPoller(agent,"0002000638","ETHA","ETH"));
  }
  return pollers;
}
