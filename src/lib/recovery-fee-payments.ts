import { PLATFORM_RECEIVING_ADDRESSES } from "@/lib/platform-receiving-addresses";
import type { MarketplaceEnforcementRecord, SupportedNetwork } from "@/types/alpha-exchange";

// A recovery case currently has no shared checkout reservation or cross-workflow receipt claim.
// A commission verifier alone cannot attribute a same-amount transfer to this separate debt.
const verifiedRecoveryNetworks = new Set<SupportedNetwork>();

export const recoveryFeeCollectionAvailable = verifiedRecoveryNetworks.size > 0;

export function canCollectRecoveryFee(network: SupportedNetwork, address: string) {
  return verifiedRecoveryNetworks.has(network) && address === PLATFORM_RECEIVING_ADDRESSES[network];
}

export function sellerRecoveryRecord(record: MarketplaceEnforcementRecord | undefined) {
  if (!record) return undefined;
  const view = { ...record };
  delete view.recoveryWalletAddress;
  delete view.recoveryWalletNetwork;
  delete view.recoveryPaymentQrPayload;
  delete view.recoveryPaymentRail;
  return view;
}
