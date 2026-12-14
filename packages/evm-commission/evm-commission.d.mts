export type EvmNetwork = "BEP20" | "ERC20";
export interface EvmRoute {
  version: 3;
  network: EvmNetwork;
  chainId: 1 | 56;
  tokenContract: string;
  decimals: 6 | 18;
  recipient: string;
  fromBlock: number;
  fromBlockHash: string;
}
export interface EvmRpc {
  operator: string;
  host: string;
  request(method: string, params: readonly unknown[]): Promise<unknown>;
}
export interface EvmCursor { scope: string; nextBlock: number; previousHash: string }
export interface EvmCoverage { scope: string; throughBlock: number; throughHash: string }
export interface EvmObservation {
  network: EvmNetwork; chainId: 1 | 56; tokenContract: string; recipient: string;
  signature: string; receiptKey: string; logIndices: number[]; eventKeys: string[];
  blockNumber: number; blockHash: string; timestamp: number; amountMicros: number;
}
export type ScanPage =
  | { status: "complete"; staged: EvmObservation[]; cursor: EvmCursor; coverage: EvmCoverage }
  | { status: "partial"; staged: EvmObservation[]; cursor: EvmCursor; coverage: null }
  | { status: "unavailable"; staged: []; cursor: null; coverage: null };
export type EvmProof = { verified: true; pending: false; transfer: EvmObservation }
  | { verified: false; pending: boolean };
export const APPROVED_EVM_RECIPIENT: string;
export function validEvmRoute(value: unknown): value is EvmRoute;
export function httpsEvmRpc(operator: string, endpoint: string, headers?: Readonly<Record<string,string>>): EvmRpc;
export function createEvmCommissionAdapter(primary: EvmRpc, witness: EvmRpc, options?: { now?: () => number }): {
  issueRoute(network: EvmNetwork): Promise<EvmRoute>;
  scanPage(route: EvmRoute, cursor?: EvmCursor | null, maxBlocks?: number): Promise<ScanPage>;
  verify(route: EvmRoute, observation: EvmObservation, coverage: EvmCoverage | null, expectedMicros: number, earliestMs: number): Promise<EvmProof>;
};
