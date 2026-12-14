import { CANONICAL_BEP20_COMMISSION_WALLET, CANONICAL_TRC20_COMMISSION_WALLET } from "./commission-config";

type Network = "TRC20" | "BEP20" | "ERC20";
type Rail = { network: Network; recipient: string | null };
const networks = new Set<Network>(["TRC20", "BEP20", "ERC20"]);
const object = (value: unknown): Record<string, unknown> | null => value !== null && typeof value === "object" && !Array.isArray(value)
  ? value as Record<string, unknown> : null;
const network = (value: unknown): Network | null => typeof value === "string" && networks.has(value as Network) ? value as Network : null;
function recipient(value: unknown, rail: Network): string | null {
  if (typeof value !== "string") return null;
  if (rail === "TRC20") return /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(value) ? value : null;
  return /^0x[0-9a-f]{40}$/i.test(value) ? value.toLowerCase() : null;
}
function legacyRecipient(rail: Network): string | null {
  return rail === "TRC20" ? CANONICAL_TRC20_COMMISSION_WALLET : rail === "BEP20" ? CANONICAL_BEP20_COMMISSION_WALLET : null;
}

/** Unknown/malformed instructions remain contenders. Only proven different
 * receiving rails stop reserving one another's payment amounts. */
function receivingRails(value: unknown): Rail[] | null {
  const reference = object(value);
  if (!reference) return null;
  if (reference.onchainRoute !== undefined) {
    const route = object(reference.onchainRoute);
    const rail = network(route?.network);
    const address = rail ? recipient(route?.recipient, rail) : null;
    return rail && address ? [{ network: rail, recipient: address }] : null;
  }
  if (reference.network !== undefined) {
    const rail = network(reference.network);
    return rail ? [{ network: rail, recipient: legacyRecipient(rail) }] : null;
  }
  // An owner-wallet fee without issued checkout instructions can still select
  // any enabled network. Do not infer its destination from unrelated legacy fields.
  if (reference.checkoutPolicy !== undefined && (reference.paymentStatus !== "paid"
    || reference.paymentVerificationStatus !== "verified" || reference.paymentNetwork === undefined)) return null;
  if (reference.paymentNetwork !== undefined && reference.paymentNetwork !== "") {
    const rail = network(reference.paymentNetwork);
    if (!rail) return null;
    const address = reference.recipientWalletAddress;
    return [{ network: rail, recipient: address === undefined || address === "" ? (reference.checkoutPolicy === undefined ? legacyRecipient(rail) : null) : recipient(address, rail) }];
  }
  if (reference.recipientWalletAddress !== undefined && reference.recipientWalletAddress !== "") {
    const tron = recipient(reference.recipientWalletAddress, "TRC20");
    if (tron) return [{ network: "TRC20", recipient: tron }];
    const evm = recipient(reference.recipientWalletAddress, "BEP20");
    return evm ? [{ network: "BEP20", recipient: evm }, { network: "ERC20", recipient: evm }] : null;
  }
  // Unsubmitted legacy instructions can receive only at the two canonical
  // legacy destinations; they cannot claim a Trust Wallet transfer.
  return ["TRC20", "BEP20"].map(value => ({ network: value as Network, recipient: legacyRecipient(value as Network) }));
}

export function commissionReferencesShareReceivingRail(reference: unknown, checkout: unknown): boolean {
  const left = receivingRails(reference), right = receivingRails(checkout);
  if (!left || !right) return true;
  return left.some(a => right.some(b => a.network === b.network && (a.recipient === null || b.recipient === null || a.recipient === b.recipient)));
}
