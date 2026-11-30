import { CANONICAL_TRC20_COMMISSION_WALLET, OFFICIAL_TRON_USDT_CONTRACT } from "./commission-config";
import { tronAddressToHex } from "./wallet-address";
import { approvedTronCheckoutRecipient } from "./commission-checkout-destination";
import type { CommissionRecord, OnchainCommissionRoute } from "@/types/alpha-exchange";

export interface NewTronRoute {
  recipient: string;
  activatedAt: string;
}

function isNewTronRecipient(address: unknown): address is string {
  if (typeof address !== "string" || !/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(address)) return false;
  const hex = tronAddressToHex(address);
  return Boolean(approvedTronCheckoutRecipient(address) && hex && hex !== "41" + "0".repeat(40)
    && address !== CANONICAL_TRC20_COMMISSION_WALLET && address !== OFFICIAL_TRON_USDT_CONTRACT);
}

export function isOnchainCommissionRoute(value: unknown): value is OnchainCommissionRoute {
  if (!value || typeof value !== "object") return false;
  const route = value as Partial<OnchainCommissionRoute>;
  return route.version === 2 && route.network === "TRC20" && isNewTronRecipient(route.recipient);
}

export function readNewTronRoute(env: Readonly<Record<string, string | undefined>>): NewTronRoute | undefined {
  const recipient = env.ALPHA_EXCHANGE_TRUST_WALLET_TRC20_RECEIVE_ADDRESS;
  const activatedAt = env.ALPHA_EXCHANGE_TRUST_WALLET_TRC20_ACTIVATED_AT;
  if (!recipient && !activatedAt) return undefined;
  if (!isNewTronRecipient(recipient) || !activatedAt
    || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(activatedAt)
    || !Number.isFinite(Date.parse(activatedAt))
    || new Date(activatedAt).toISOString() !== (activatedAt.includes(".") ? activatedAt : activatedAt.slice(0, -1) + ".000Z")) {
    throw new Error("Invalid new commission receiving route");
  }
  return { recipient, activatedAt };
}

export function routeForNewTrade(createdAt: string, config: NewTronRoute | undefined): OnchainCommissionRoute | undefined {
  if (!config || !(Date.parse(createdAt) > Date.parse(config.activatedAt))) return undefined;
  return { version: 2, network: "TRC20", recipient: config.recipient };
}

/** A group with different recipients or an unrecognised route must never be reissued. */
export function checkoutRouteForRecords(records: readonly CommissionRecord[]) {
  const routes = records.map(record => record.onchainRoute);
  if (routes.every(route => route === undefined)) return undefined;
  const first = routes[0];
  if (!isOnchainCommissionRoute(first) || routes.some(route => !isOnchainCommissionRoute(route)
    || route.recipient !== first.recipient)) return null;
  return first;
}
