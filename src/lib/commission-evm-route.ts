import { PLATFORM_RECEIVING_ADDRESSES } from "./platform-receiving-addresses";
import { BSC_USDT_CONTRACT } from "./commission-config";

export const EVM_USDT_CHECKOUT_NETWORKS = {
  BEP20: { chainId: 56, decimals: 18, tokenContract: BSC_USDT_CONTRACT },
  ERC20: { chainId: 1, decimals: 6, tokenContract: "0xdac17f958d2ee523a2206206994597c13d831ec7" },
} as const;

export type ApprovedEvmCheckoutRoute = {
  version: 3; network: keyof typeof EVM_USDT_CHECKOUT_NETWORKS; chainId: 1 | 56;
  recipient: string; tokenContract: string; decimals: 6 | 18; fromBlock: number; fromBlockHash: string;
};

export function isApprovedEvmCheckoutRoute(value: unknown): value is ApprovedEvmCheckoutRoute {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const route = value as Partial<ApprovedEvmCheckoutRoute>;
  if (route.version !== 3 || (route.network !== "BEP20" && route.network !== "ERC20")) return false;
  const chain = EVM_USDT_CHECKOUT_NETWORKS[route.network];
  return route.recipient === PLATFORM_RECEIVING_ADDRESSES[route.network] && route.chainId === chain.chainId
    && route.tokenContract === chain.tokenContract && route.decimals === chain.decimals
    && typeof route.fromBlock === "number" && Number.isSafeInteger(route.fromBlock) && route.fromBlock >= 0
    && typeof route.fromBlockHash === "string" && /^0x[0-9a-f]{64}$/.test(route.fromBlockHash);
}
