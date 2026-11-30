import { isApprovedEvmCheckoutRoute } from "./commission-evm-route";
import { getWalletAddressValidationError } from "./wallet-address";
import {
  APPROVED_TRON_CHECKOUT_RECIPIENTS, CANONICAL_TRC20_COMMISSION_WALLET,
  OFFICIAL_TRON_USDT_CONTRACT, resolveCommissionWalletForNetwork,
} from "./commission-config";

export function approvedTronCheckoutRecipient(address: unknown): address is string {
  return typeof address === "string" && address === address.trim()
    && address !== CANONICAL_TRC20_COMMISSION_WALLET && address !== OFFICIAL_TRON_USDT_CONTRACT
    && !getWalletAddressValidationError("TRC20", address) && APPROVED_TRON_CHECKOUT_RECIPIENTS.includes(address);
}

export function checkoutWalletAddress(checkout: { network: string; onchainRoute?: unknown }): string | null {
  if (checkout.onchainRoute === undefined) {
    const original = resolveCommissionWalletForNetwork(checkout.network);
    return original.available ? original.walletAddress : null;
  }
  const route = checkout.onchainRoute;
  if (isApprovedEvmCheckoutRoute(route)) return checkout.network === route.network ? route.recipient : null;
  if (checkout.network !== "TRC20" || !route || typeof route !== "object" || Array.isArray(route)
    || !("version" in route) || route.version !== 2 || !("network" in route) || route.network !== "TRC20"
    || !("recipient" in route) || !approvedTronCheckoutRecipient(route.recipient)) return null;
  return route.recipient;
}
