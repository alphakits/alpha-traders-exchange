import { expect, it, vi } from "vitest";
import { checkoutWalletAddress } from "./commission-checkout-destination";
import { CANONICAL_BEP20_COMMISSION_WALLET, CANONICAL_TRC20_COMMISSION_WALLET, OFFICIAL_TRON_USDT_CONTRACT } from "./commission-config";

const { fixtureRecipient } = vi.hoisted(() => ({ fixtureRecipient: "TJRabPrwbZy45sbavfcjinPJC18kjpRTv8" }));
vi.mock("./commission-config", async importOriginal => ({
  ...await importOriginal<typeof import("./commission-config")>(),
  APPROVED_TRON_CHECKOUT_RECIPIENTS: [fixtureRecipient],
}));

it("uses the original wallet for both historical networks", () => {
  expect(checkoutWalletAddress({ network: "TRC20" })).toBe(CANONICAL_TRC20_COMMISSION_WALLET);
  expect(checkoutWalletAddress({ network: "BEP20" })).toBe(CANONICAL_BEP20_COMMISSION_WALLET);
});

it("renders the approved address pinned to the issued TRON invoice", () => {
  const onchainRoute = { version: 2, network: "TRC20", recipient: fixtureRecipient };
  expect(checkoutWalletAddress({ network: "TRC20", onchainRoute })).toBe(fixtureRecipient);
  expect(checkoutWalletAddress({ network: "BEP20", onchainRoute })).toBeNull();
});

it.each([null, {}, { version: 3, network: "TRC20", recipient: fixtureRecipient },
  { version: 2, network: "ERC20", recipient: fixtureRecipient },
  ...[CANONICAL_TRC20_COMMISSION_WALLET, OFFICIAL_TRON_USDT_CONTRACT, fixtureRecipient + "1", "",
    "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE"].map(recipient => ({ version: 2, network: "TRC20", recipient })),
])("withholds instructions when a saved route is invalid or unapproved", onchainRoute => {
  expect(checkoutWalletAddress({ network: "TRC20", onchainRoute })).toBeNull();
});

const treasury = "0x0392a8E26894FA0cF6fAC4E74b8009E3860cf4FF";
const evm = { version: 3, network: "ERC20", chainId: 1, decimals: 6, recipient: treasury,
  tokenContract: "0xdac17f958d2ee523a2206206994597c13d831ec7", fromBlock: 27886675, fromBlockHash: "0x" + "a".repeat(64) };
const bsc = { ...evm, network: "BEP20", chainId: 56, decimals: 18, tokenContract: "0x55d398326f99059ff775485246999027b3197955" };
it.each([evm, bsc])("displays the shared address only for the matching USDT chain, token and invoice", route => {
  expect(checkoutWalletAddress({ network: route.network, onchainRoute: route })).toBe(treasury);
  for (const change of [{ chainId: 999 }, { recipient: CANONICAL_BEP20_COMMISSION_WALLET }, { tokenContract: treasury },
    { decimals: 8 }, { fromBlock: -1 }, { fromBlockHash: "" }]) {
    expect(checkoutWalletAddress({ network: route.network, onchainRoute: { ...route, ...change } })).toBeNull();
  }
  expect(checkoutWalletAddress({ network: route === evm ? "BEP20" : "ERC20", onchainRoute: route })).toBeNull();
});
