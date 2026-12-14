import "server-only";
import { createHmac } from "node:crypto";
import { scanAlchemyBep20Deposits, type AlchemyScanProgress } from "./bep20-alchemy-discovery";
import {
  BSC_USDT_CONTRACT, CANONICAL_BEP20_COMMISSION_WALLET,
  CANONICAL_TRC20_COMMISSION_WALLET, OFFICIAL_TRON_USDT_CONTRACT,
  type CommissionNetworkId,
} from "@/lib/commission-config";

export interface CommissionDeposit {
  network: CommissionNetworkId;
  signature: string;
  payer: string;
  /** Only present for recipient-bound on-chain checkout observations. */
  recipient?: string;
  amountMicros: number;
  timestamp: number;
}

export interface DepositScan {
  deposits: CommissionDeposit[];
  pages: number;
  complete: boolean;
  configured: boolean;
  continuation?: DepositScanProgress;
  /** Fixed counters and timestamps only; never raw receiving-account records. */
  diagnostics?: BinanceDepositDiagnostics;
}

export type BinanceDepositRejectionReason =
  | "malformed_record" | "asset_mismatch"
  | "status_pending" | "status_rejected" | "status_credited_locked"
  | "status_wrong_deposit" | "status_waiting_confirmation" | "invalid_status"
  | "unsupported_transfer_type" | "travel_rule_not_cleared" | "unsupported_network"
  | "destination_mismatch" | "invalid_amount" | "invalid_timestamp"
  | "before_scan_window" | "invalid_reference";

export interface BinanceDepositDiagnostics {
  observedRows: number;
  acceptedRows: number;
  rejectedRows: number;
  observedAt: number;
  recentWindowMs: number;
  recentObservedRows: number;
  recentAcceptedRows: number;
  recentRejectedRows: number;
  rejectedReasons: Partial<Record<BinanceDepositRejectionReason, number>>;
  recentRejectedReasons: Partial<Record<BinanceDepositRejectionReason, number>>;
  latestObservedTimestamp: number | null;
  latestAcceptedTimestamp: number | null;
  latestRejectedAtByReason: Partial<Record<BinanceDepositRejectionReason, number>>;
}

/** Only server-created progress is persisted; no provider URL or credentials. */
export interface DepositScanProgress {
  until: number;
  alchemy?: AlchemyScanProgress;
  fingerprint?: string;
  page?: number;
  endBlock?: string;
  windowEnd?: number;
  offset?: number;
}

const PAGE_SIZE = 200;
const MAX_PAGES = 5;
const SCAN_TIMEOUT_MS = 12_000;
const BINANCE_WINDOW_MS = 89 * 24 * 60 * 60_000;
const BINANCE_DIAGNOSTIC_RECENT_WINDOW_MS = 15 * 60_000;

function integerMicros(raw: unknown, decimals: number) {
  if (typeof raw !== "string" || !/^\d{1,80}$/.test(raw)) return null;
  const units = BigInt(raw);
  const divisor = BigInt(10) ** BigInt(decimals - 6);
  if (units % divisor !== BigInt(0)) return null;
  const micros = units / divisor;
  return micros > BigInt(0) && micros <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(micros) : null;
}

function decimalMicros(raw: unknown) {
  if (typeof raw !== "string" || !/^\d{1,12}(?:\.\d{1,18})?$/.test(raw)) return null;
  const [whole, fraction = ""] = raw.split(".");
  if (/[1-9]/.test(fraction.slice(6))) return null;
  return integerMicros(`${whole}${fraction.slice(0, 6).padEnd(6, "0")}`, 6);
}

function validTimestamp(value: number, min: number) {
  return Number.isSafeInteger(value) && value >= min && value <= Date.now() + 5 * 60_000;
}

export async function scanTronCommissionDeposits(minTimestamp: number, progress?: DepositScanProgress, trustedRecipient?: string): Promise<DepositScan> {
  const recipient = trustedRecipient ?? CANONICAL_TRC20_COMMISSION_WALLET;
  const base = (process.env.ALPHA_EXCHANGE_TRONGRID_API_URL?.trim() || "https://api.trongrid.io").replace(/\/+$/, "");
  const url = new URL(`${base}/v1/accounts/${encodeURIComponent(recipient)}/transactions/trc20`);
  url.search = new URLSearchParams({ only_confirmed: "true", only_to: "true", limit: String(PAGE_SIZE),
    order_by: "block_timestamp,desc", contract_address: OFFICIAL_TRON_USDT_CONTRACT,
    min_timestamp: String(Math.max(0, Math.floor(minTimestamp))), max_timestamp: String(progress?.until ?? Date.now()),
  }).toString();
  if (progress?.fingerprint) url.searchParams.set("fingerprint", progress.fingerprint);
  const headers: Record<string, string> = { Accept: "application/json" };
  const key = process.env.ALPHA_EXCHANGE_TRONGRID_API_KEY?.trim();
  if (key) headers["TRON-PRO-API-KEY"] = key;
  const signal = AbortSignal.timeout(SCAN_TIMEOUT_MS);
  const scan: DepositScan = { deposits: [], pages: 0, complete: false, configured: true };
  const fingerprints = new Set<string>();
  if (progress?.fingerprint) fingerprints.add(progress.fingerprint);
  while (scan.pages < MAX_PAGES) {
    const response = await fetch(url, { headers, cache: "no-store", signal, redirect: "error" });
    if (!response.ok) throw new Error(`tron_http_${response.status}`);
    const payload = await response.json();
    if (payload.success === false || !Array.isArray(payload.data)) throw new Error("tron_invalid_response");
    scan.pages++;
    for (const row of payload.data) {
      if (!row || typeof row !== "object") continue;
      const amountMicros = row.token_info?.decimals === 6 ? integerMicros(row.value, 6) : null;
      const timestamp = Number(row.block_timestamp);
      if (row.to !== recipient || row.type !== "Transfer"
        || row.token_info?.address !== OFFICIAL_TRON_USDT_CONTRACT || amountMicros === null
        || !/^[a-f0-9]{64}$/i.test(row.transaction_id ?? "") || !validTimestamp(timestamp, minTimestamp)) continue;
      scan.deposits.push({ network: "TRC20", signature: row.transaction_id, payer: String(row.from ?? ""), amountMicros, timestamp,
        ...(trustedRecipient ? { recipient } : {}) });
    }
    const fingerprint = payload.meta?.fingerprint;
    if (typeof fingerprint !== "string" || !fingerprint) { scan.complete = true; break; }
    if (fingerprints.has(fingerprint)) throw new Error("tron_repeated_cursor");
    fingerprints.add(fingerprint);
    // Never follow a provider-supplied URL with our API key.
    url.searchParams.set("fingerprint", fingerprint);
  }
  if (progress && !scan.complete) scan.continuation = { until: progress.until, fingerprint: url.searchParams.get("fingerprint")! };
  return scan;
}

function bep20IndexFailure(payload: unknown, fallback: "bep20_index_block_unavailable" | "bep20_index_unavailable") {
  const reason = payload && typeof payload === "object" && "result" in payload && typeof payload.result === "string"
    ? payload.result : "";
  // Both lookup stages return only fixed codes, never provider bodies or keys.
  // A shared quota can mention an upgrade too; keep it distinct from plan access.
  if (/community free api limit reached/i.test(reason)) return new Error("bep20_index_quota_exhausted");
  if (/paid plan|free api access.*not supported|upgrade.*plan/i.test(reason)) return new Error("bep20_index_plan_unsupported");
  if (/invalid api key|missing.*api key/i.test(reason)) return new Error("bep20_index_key_invalid");
  if (/rate limit/i.test(reason)) return new Error("bep20_index_rate_limited");
  if (/query timeout|timeout occurred|server too busy/i.test(reason)) return new Error("bep20_index_query_timeout");
  return new Error(fallback);
}

export async function scanBep20CommissionDeposits(minTimestamp: number, progress?: DepositScanProgress): Promise<DepositScan> {
  const key = process.env.ALPHA_EXCHANGE_ETHERSCAN_API_KEY?.trim();
  const alchemyKey = process.env.ALPHA_EXCHANGE_ALCHEMY_BSC_API_KEY?.trim();
  if (!key && alchemyKey) return scanAlchemyBep20Deposits(alchemyKey, minTimestamp, progress);
  if (progress?.alchemy) progress = { until: progress.until };
  const scan: DepositScan = { deposits: [], pages: 0, complete: false, configured: Boolean(key) };
  if (!key) return scan;
  const signal = AbortSignal.timeout(SCAN_TIMEOUT_MS);
  let endBlock = progress?.endBlock;
  if (progress && !endBlock) {
    const url = new URL("https://api.etherscan.io/v2/api");
    url.search = new URLSearchParams({ chainid: "56", module: "block", action: "getblocknobytime",
      timestamp: String(Math.floor(progress.until / 1000)), closest: "before", apikey: key }).toString();
    const response = await fetch(url, { cache: "no-store", signal, redirect: "error" });
    if (!response.ok) throw new Error(`bep20_index_http_${response.status}`);
    const payload = await response.json();
    if (payload?.status !== "1" || typeof payload.result !== "string" || !/^\d{1,16}$/.test(payload.result)) throw bep20IndexFailure(payload, "bep20_index_block_unavailable");
    endBlock = payload.result;
  }
  let nextPage = progress?.page ?? 1;
  for (; scan.pages < MAX_PAGES; nextPage++) {
    const url = new URL("https://api.etherscan.io/v2/api");
    url.search = new URLSearchParams({ chainid: "56", module: "account", action: "tokentx",
      contractaddress: BSC_USDT_CONTRACT, address: CANONICAL_BEP20_COMMISSION_WALLET,
      page: String(nextPage), offset: String(PAGE_SIZE), sort: "desc", apikey: key,
      ...(endBlock ? { endblock: endBlock } : {}),
    }).toString();
    const response = await fetch(url, { cache: "no-store", signal, redirect: "error" });
    if (!response.ok) throw new Error(`bep20_index_http_${response.status}`);
    const payload = await response.json();
    if (payload?.status === "0" && payload.message === "No transactions found" && Array.isArray(payload.result) && payload.result.length === 0) {
      scan.complete = true; scan.pages++; break;
    }
    if (payload?.status !== "1" || !Array.isArray(payload.result)) {
      throw bep20IndexFailure(payload, "bep20_index_unavailable");
    }
    scan.pages++;
    let reachedLowerBound = false;
    for (const row of payload.result) {
      if (!row || typeof row !== "object") continue;
      const timestamp = Number(row.timeStamp) * 1000;
      if (Number.isSafeInteger(timestamp) && timestamp > 0 && timestamp < minTimestamp) reachedLowerBound = true;
      const amountMicros = String(row.tokenDecimal) === "18" ? integerMicros(row.value, 18) : null;
      if (String(row.to).toLowerCase() !== CANONICAL_BEP20_COMMISSION_WALLET
        || String(row.contractAddress).toLowerCase() !== BSC_USDT_CONTRACT || amountMicros === null
        || !/^0x[a-f0-9]{64}$/i.test(row.hash ?? "") || !validTimestamp(timestamp, minTimestamp)) continue;
      scan.deposits.push({ network: "BEP20", signature: row.hash, payer: String(row.from ?? ""), amountMicros, timestamp });
    }
    if (reachedLowerBound || payload.result.length < PAGE_SIZE) { scan.complete = true; break; }
  }
  if (progress && !scan.complete) scan.continuation = { until: progress.until, page: nextPage, endBlock };
  return scan;
}

export function isBinanceDepositReadConfigured() {
  return Boolean(process.env.ALPHA_EXCHANGE_BINANCE_READ_API_KEY?.trim() && process.env.ALPHA_EXCHANGE_BINANCE_READ_API_SECRET?.trim());
}

async function readBinanceDeposits(start: number, end: number, offset: number, signal: AbortSignal) {
  const key = process.env.ALPHA_EXCHANGE_BINANCE_READ_API_KEY?.trim();
  const secret = process.env.ALPHA_EXCHANGE_BINANCE_READ_API_SECRET?.trim();
  if (!key || !secret) throw new Error("binance_read_not_configured");
  // Binance documents status as optional. Observe non-success/held rows for
  // diagnostics, while parseBinanceDeposit still accepts only numeric status 1.
  const params = new URLSearchParams({ coin: "USDT", startTime: String(Math.floor(start)),
    endTime: String(Math.floor(end)), offset: String(offset), limit: String(PAGE_SIZE),
    recvWindow: "5000", timestamp: String(Date.now()),
  });
  params.set("signature", createHmac("sha256", secret).update(params.toString()).digest("hex"));
  // Read-only, pinned official endpoint. Never log the URL or response body.
  const response = await fetch(`https://api.binance.com/sapi/v1/capital/deposit/hisrec?${params}`, {
    method: "GET", headers: { "X-MBX-APIKEY": key }, cache: "no-store", signal, redirect: "error",
  });
  if (!response.ok) throw new Error(`binance_read_http_${response.status}`);
  const rows: unknown = await response.json();
  if (!Array.isArray(rows)) throw new Error("binance_read_invalid_response");
  return rows;
}

type ParsedBinanceDeposit = { deposit: CommissionDeposit } | { reason: BinanceDepositRejectionReason };
function parseBinanceDeposit(value: unknown, min: number): ParsedBinanceDeposit {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { reason: "malformed_record" };
  const row = value as Record<string, unknown>;
  if (row.coin !== "USDT") return { reason: "asset_mismatch" };
  if (row.status !== 1) {
    const reason = row.status === 0 ? "status_pending" : row.status === 2 ? "status_rejected"
      : row.status === 6 ? "status_credited_locked" : row.status === 7 ? "status_wrong_deposit"
      : row.status === 8 ? "status_waiting_confirmation" : "invalid_status";
    return { reason };
  }
  if (row.transferType !== 0 && row.transferType !== 1) return { reason: "unsupported_transfer_type" };
  if (row.travelRuleStatus !== undefined && row.travelRuleStatus !== 0) return { reason: "travel_rule_not_cleared" };
  const network = row.network === "TRX" ? "TRC20" : row.network === "BSC" ? "BEP20" : null;
  if (!network) return { reason: "unsupported_network" };
  const recipient = network === "TRC20" ? CANONICAL_TRC20_COMMISSION_WALLET : CANONICAL_BEP20_COMMISSION_WALLET;
  const address = String(row.address ?? "");
  if ((network === "BEP20" ? address.toLowerCase() : address) !== recipient) return { reason: "destination_mismatch" };
  const amountMicros = decimalMicros(row.amount);
  const timestamp = Number(row.insertTime);
  if (amountMicros === null) return { reason: "invalid_amount" };
  if (!validTimestamp(timestamp, 0)) return { reason: "invalid_timestamp" };
  if (timestamp < min) return { reason: "before_scan_window" };
  const txId = String(row.txId ?? "");
  // Public deposits keep the SAME chain reference across all providers. They
  // still pass the chain receipt verifier and cannot gain a second ID alias.
  if (/^(?:0x)?[a-f0-9]{64}$/i.test(txId)) {
    const hash = txId.replace(/^0x/i, "").toLowerCase();
    return { deposit: { network, signature: network === "BEP20" ? `0x${hash}` : hash, payer: "", amountMicros, timestamp } };
  }
  if (row.transferType !== 1 || typeof row.id !== "string" || !/^\d{1,64}$/.test(row.id)) return { reason: "invalid_reference" };
  return { deposit: { network, signature: `binance-deposit:${row.id}`, payer: "", amountMicros, timestamp } };
}

function observeBinanceDeposit(diagnostics: BinanceDepositDiagnostics, value: unknown, parsed: ParsedBinanceDeposit) {
  const rawTime = value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>).insertTime : undefined;
  const timestamp = typeof rawTime === "number" || (typeof rawTime === "string" && rawTime.trim()) ? Number(rawTime) : NaN;
  const validTime = Number.isSafeInteger(timestamp) && timestamp >= 0 && timestamp <= diagnostics.observedAt + 5 * 60_000;
  // Recent means relative to this invocation, never a historical paging horizon.
  // Malformed and future timestamps cannot inflate the recent counters.
  const recent = validTime && timestamp >= diagnostics.observedAt - diagnostics.recentWindowMs && timestamp <= diagnostics.observedAt;
  diagnostics.observedRows++;
  if (recent) diagnostics.recentObservedRows++;
  if (validTime) diagnostics.latestObservedTimestamp = Math.max(diagnostics.latestObservedTimestamp ?? 0, timestamp);
  if ("deposit" in parsed) {
    diagnostics.acceptedRows++;
    if (recent) diagnostics.recentAcceptedRows++;
    if (validTime) diagnostics.latestAcceptedTimestamp = Math.max(diagnostics.latestAcceptedTimestamp ?? 0, timestamp);
  } else {
    diagnostics.rejectedRows++;
    const reason = parsed.reason;
    diagnostics.rejectedReasons[reason] = (diagnostics.rejectedReasons[reason] ?? 0) + 1;
    if (recent) {
      diagnostics.recentRejectedRows++;
      diagnostics.recentRejectedReasons[reason] = (diagnostics.recentRejectedReasons[reason] ?? 0) + 1;
    }
    if (validTime) diagnostics.latestRejectedAtByReason[reason] = Math.max(diagnostics.latestRejectedAtByReason[reason] ?? 0, timestamp);
  }
}

export async function scanBinanceCommissionDeposits(minTimestamp: number, progress?: DepositScanProgress): Promise<DepositScan> {
  const observedAt = Date.now();
  const diagnostics: BinanceDepositDiagnostics = { observedRows: 0, acceptedRows: 0, rejectedRows: 0,
    observedAt, recentWindowMs: BINANCE_DIAGNOSTIC_RECENT_WINDOW_MS,
    recentObservedRows: 0, recentAcceptedRows: 0, recentRejectedRows: 0,
    rejectedReasons: {}, recentRejectedReasons: {}, latestObservedTimestamp: null,
    latestAcceptedTimestamp: null, latestRejectedAtByReason: {} };
  const scan: DepositScan = { deposits: [], pages: 0, complete: false, configured: isBinanceDepositReadConfigured(), diagnostics };
  if (!scan.configured) return scan;
  const signal = AbortSignal.timeout(SCAN_TIMEOUT_MS);
  let end = progress?.windowEnd ?? progress?.until ?? observedAt;
  let offset = progress?.offset ?? 0;
  while (end >= minTimestamp && scan.pages < MAX_PAGES) {
    const start = Math.max(minTimestamp, end - BINANCE_WINDOW_MS);
    for (; scan.pages < MAX_PAGES; offset += PAGE_SIZE) {
      const rows = await readBinanceDeposits(start, end, offset, signal);
      scan.pages++;
      for (const row of rows) {
        const parsed = parseBinanceDeposit(row, minTimestamp);
        observeBinanceDeposit(diagnostics, row, parsed);
        if ("deposit" in parsed) scan.deposits.push(parsed.deposit);
      }
      if (rows.length < PAGE_SIZE) { end = start - 1; offset = 0; break; }
    }
  }
  scan.complete = end < minTimestamp;
  if (progress && !scan.complete) scan.continuation = { until: progress.until, windowEnd: end, offset };
  return scan;
}

/** Re-read the credited deposit on the server; a caller-supplied ID is never proof. */
export async function verifyBinanceInternalCommissionDeposit(input: {
  signature: string; network: string; recipient: string; amount: number; earliestTimestamp: number;
  depositTimestamp?: number;
  beforeTimestamp?: number;
}) {
  const result = (verified: boolean, notes: string, pending = false) => ({ verified, notes, pending, reference: input.signature });
  if (!/^binance-deposit:\d{1,64}$/.test(input.signature) || !Number.isFinite(input.earliestTimestamp)
    || !Number.isFinite(input.amount) || input.amount <= 0) return result(false, "Invalid Binance deposit reference or commission intent.");
  const recipient = input.network === "TRC20" ? CANONICAL_TRC20_COMMISSION_WALLET : input.network === "BEP20" ? CANONICAL_BEP20_COMMISSION_WALLET : null;
  if (!recipient || input.recipient !== recipient) return result(false, "Incorrect Binance commission destination.");
  try {
    // Discovery supplies a search hint, never proof. Re-read the receiving
    // account around that timestamp and independently validate the original ID.
    const hint = input.depositTimestamp;
    const useHint = Number.isSafeInteger(hint) && hint! >= input.earliestTimestamp && hint! <= Date.now() + 5 * 60_000;
    const scan = await scanBinanceCommissionDeposits(useHint ? Math.max(input.earliestTimestamp, hint! - 1) : input.earliestTimestamp,
      useHint ? { until: hint! + 1 } : undefined);
    if (!scan.configured) return result(false, "Binance deposit verification is not connected.", true);
    const matches = scan.deposits.filter((deposit) => deposit.signature === input.signature);
    if (matches.length !== 1) return result(false, "The credited Binance deposit could not be verified. Retrying automatically.", true);
    const deposit = matches[0];
    if (input.beforeTimestamp !== undefined && deposit.timestamp >= input.beforeTimestamp) return result(false, "Historical receipt needs support review.");
    if (deposit.network !== input.network || deposit.amountMicros !== Math.round(input.amount * 1_000_000)) {
      return result(false, "The Binance deposit does not match this commission's exact amount and network.");
    }
    return result(true, `Verified: ${input.amount.toFixed(6)} USDT credited by Binance as an internal deposit.`);
  } catch {
    return result(false, "Binance deposit verification is temporarily unavailable. Retrying automatically.", true);
  }
}
