// What the server needs from the outside world, as an interface: the real implementation talks to preprod
// (ports.real.ts); tests plug in fakes. The server itself holds no keys and imports no wallet code.
import type { DemoWalletKey } from "./plan-builder.js";
import type { Plan } from "../plan/types.js";

export type JobLogFn = (text: string) => void;

export interface WalletInfo {
  address: string;
  lovelace: string;
  tokens: { unit: string; quantity: string }[];
}

export interface FundRowResult {
  id: string;
  /** confirmed | pending | retry | unknown | unfunded (RowState kind) */
  state: string;
  txHash?: string;
  outputIndex?: number;
  reason?: string;
}

export interface ReceiptResult {
  policyId: string;
  txHash: string;
  outputIndex: number;
}

export interface ClaimResult {
  nothingToClaim?: boolean;
  txHash?: string;
  /** unit -> base units claimed (before the fee) */
  amount?: Record<string, string>;
}

export interface TopupOutput {
  who: "b1" | "b2";
  lovelace: bigint;
}

export interface FlowPorts {
  readonly network: "preprod";
  /** Static addresses of the three demo wallets. */
  readonly addresses: Record<DemoWalletKey, string>;
  wallets(): Promise<Record<DemoWalletKey, WalletInfo>>;
  /** Idempotent: reconciles with the chain first, never funds a row twice. */
  fund(a: { plan: Plan; hash: string; ledgerPath: string; log: JobLogFn }): Promise<FundRowResult[]>;
  /** Idempotent: never mints a second receipt for a plan. */
  mintReceipt(a: { plan: Plan; hash: string; ledgerPath: string; log: JobLogFn }): Promise<ReceiptResult>;
  /** Only for b1 / b2. */
  claim(a: { plan: Plan; hash: string; rowId: string; who: "b1" | "b2"; log: JobLogFn }): Promise<ClaimResult>;
  /**
   * Builds ONE tx from the funder paying `lovelace` to each listed demo wallet (and nobody else), calls `onBuilt(txHash)`
   * BEFORE it is sent (the caller records the attempt), then signs, submits and waits until the tx is confirmed and
   * visible at every target address and at the funder.
   */
  topup(a: { outputs: TopupOutput[]; onBuilt: (txHash: string) => void; log: JobLogFn }): Promise<{ txHash: string }>;
  /** Waits for an earlier top-up tx to be confirmed and visible. Throws when it is not confirmed in time. */
  awaitTopup(a: { txHash: string; who: ("b1" | "b2")[]; log: JobLogFn }): Promise<void>;
}
