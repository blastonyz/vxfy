import type { ChainOutput, Plan, PlanRow } from "./types";
import { CHAIN_API_BASE, LOCK_ADDRESS, MOCK_SCENARIO, PROVIDER_KIND, RECEIPT_POLICY_ID } from "./config";
import { ChainReadProvider } from "./chainProvider";
import { MockProvider } from "./mockProvider";

export type SimpleStatus = "pending" | "confirmed";

/** Raw answer of a receipt lookup, before interpretation (see verifyReceipt). ok:false = provider problem. */
export type ReceiptLookup =
  | { ok: true; exists: false; unit: string }
  | { ok: true; exists: true; unit: string; quantity: string; mintTxHash?: string }
  | { ok: false; error: string };

export interface FundingRecord {
  rowId: string;
  txHash: string;
  status: SimpleStatus;
}

export interface PendingWithdrawal {
  txHash: string;
  amount: bigint;
}

export interface VestingPosition {
  /** A confirmed funding output exists for this row. */
  funded: boolean;
  total: bigint;
  /** Already withdrawn AND confirmed. */
  withdrawn: bigint;
  pending?: PendingWithdrawal;
  last?: { txHash: string; amount: bigint };
}

/**
 * Everything the UI needs from "the chain". The mock implements it over
 * localStorage + deterministic fixtures; the real one will use Blockfrost/Koios
 * (read) and a CIP-30 wallet + off-chain tx builders (write).
 *
 * The matching logic (lib/verifier.ts) is provider-independent: a provider only
 * has to return decoded outputs.
 */
export interface ChainProvider {
  readonly kind: "mock" | "blockfrost" | "koios";
  /** Full expected address of the vesting script (payment + stake credential). */
  readonly lockAddress: string;

  /**
   * READ, public. Outputs of a CONFIRMED tx at the vesting script, datum decoded.
   * null = tx not found / not confirmed yet.
   * TODO(real) Blockfrost: GET /txs/{hash}/utxos (outputs[].inline_datum, amount[]),
   *   GET /txs/{hash} for block/confirmations. Koios: POST /tx_utxos (_tx_hashes).
   *   Decode inline datum CBOR with Mesh deserializeDatum and normalize to DecodedDatum.
   *   Define "confirmed" = N blocks deep (PRD: pending decision).
   */
  getTxOutputs(txHash: string): Promise<ChainOutput[] | null>;

  /**
   * READ, public, optional. Looks up the receipt asset (policy id of this deployment + plan hash as asset name).
   * null = this provider cannot look it up (not configured). The mock does not implement it.
   */
  getReceipt?(planHash: string): Promise<ReceiptLookup | null>;

  /**
   * READ, per-batch. Funding txs this client knows about for the plan (submitted or confirmed).
   * Mock: localStorage (a convenience ONLY - the real flow cannot depend on it).
   * TODO(real): reconcile against the chain before rebuilding anything: reserve one input
   *   per row BEFORE sending (a duplicate then fails by double spend), persist the txHash,
   *   and check tx status (Blockfrost GET /txs/{hash}; mempool is NOT in Blockfrost
   *   free tier: fall back to waiting for TTL) before offering "Retry".
   *   Also GET /addresses/{lockAddress}/utxos to see live outputs. Needs consumed_by_tx
   *   (Koios /tx_utxos or Blockfrost /txs/{hash}/utxos) to follow claim -> continuation.
   */
  getFundingRecords(): Promise<FundingRecord[]>;

  /**
   * WRITE. Fund one row (one lock per tx). Must be idempotent per row.
   * TODO(real): needs wallet (CIP-30 BrowserWallet.signTx) + lockParts() from
   *   @contracts-library/meshjs with explicit minUtxoLovelace; submit via provider
   *   (Blockfrost POST /tx/submit). Never sign without an explicit user click.
   */
  submitFunding(row: PlanRow): Promise<FundingRecord>;

  /**
   * READ. Vesting position of a row: funded?, withdrawn so far, pending withdrawal.
   * TODO(real): live UTxO at lockAddress with the row's datum; remaining =
   *   quantity_of(asset); withdrawn = total - remaining (follow continuation chain).
   *   If it cannot be followed unambiguously: "funded (historic)" + "balance: insufficient data".
   */
  getVestingPosition(row: PlanRow): Promise<VestingPosition>;

  /**
   * WRITE. Partial withdrawal (claim). `now` is the clock the UI shows.
   * TODO(real): claimParts() with the continuation output for the remainder,
   *   validity interval from the real clock; the payout reaches the wallet on confirmation.
   */
  submitWithdrawal(row: PlanRow, amount: bigint, now: number): Promise<PendingWithdrawal>;
}

export interface ProviderOptions {
  /** Public view (/verify): never read or write local state. */
  publicView?: boolean;
  /** Mock only. Default for the MockProvider class is "partial"; createProvider passes MOCK_SCENARIO. */
  scenario?: "partial" | "wrong-schedule";
  /** Real provider only: receipt policy ID (56 hex) from the link, overriding NEXT_PUBLIC_RECEIPT_POLICY_ID. */
  receiptPolicyId?: string;
}

export function createProvider(plan: Plan, opts: ProviderOptions = {}): ChainProvider {
  switch (PROVIDER_KIND) {
    case "mock":
      return new MockProvider(plan, { scenario: MOCK_SCENARIO, ...opts });
    case "blockfrost":
      // Read path only (/verify). The key stays on the server: see app/api/chain/tx/[hash]/route.ts.
      return new ChainReadProvider(plan, { baseUrl: CHAIN_API_BASE, lockAddress: LOCK_ADDRESS, receiptPolicyId: opts.receiptPolicyId ?? RECEIPT_POLICY_ID });
    // TODO(real): case "koios": return new KoiosProvider(...)  (https://preprod.koios.rest/api/v1)
    default:
      throw new Error(`Provider "${PROVIDER_KIND}" is not implemented yet (use "mock" or "blockfrost").`);
  }
}
