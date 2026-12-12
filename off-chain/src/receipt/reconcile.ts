// What the chain says about a receipt. Same principle as funding/reconcile: a provider error is NOT "not found",
// and "unknown" never leads to a rebuild.
import type { ReceiptLedger } from "./ledger.js";
import type { SeedRef } from "./params.js";

/** What reconcile needs from a Mesh provider (IFetcher subset). */
export interface ReceiptChainReader {
  fetchUTxOs(txHash: string): Promise<{ input: { txHash: string; outputIndex: number }; output: { address: string; amount: { unit: string; quantity: string }[] } }[]>;
  fetchAddressUTxOs(address: string): Promise<{ input: { txHash: string; outputIndex: number } }[]>;
}

export type ReceiptState =
  | { kind: "unminted" }
  /** evidence = the output that holds the receipt token (txHash#ix). */
  | { kind: "confirmed"; evidence: { txHash: string; outputIndex: number } }
  | { kind: "pending"; txHash: string }
  /** No tx landed and the seed is still unspent: rebuilding (same seed) is safe. */
  | { kind: "retry"; reason: string }
  | { kind: "unknown"; reason: string };

export const DEFAULT_GRACE_MS = 10 * 60_000;

export async function reconcileReceipt(args: {
  ledger: ReceiptLedger;
  /** policyId + assetNameHex */
  unit: string;
  chain: ReceiptChainReader;
  ownAddress: string;
  now: number;
  graceMs?: number;
}): Promise<ReceiptState> {
  const { ledger, unit, chain, ownAddress, now } = args;
  const grace = args.graceMs ?? DEFAULT_GRACE_MS;
  const attempts = ledger.attempts;
  if (attempts.length === 0) return { kind: "unminted" };

  for (const txHash of attempts) {
    try {
      const outs = await chain.fetchUTxOs(txHash);
      if (outs.length > 0) {
        const holder = outs.find((u) => u.output.amount.some((a) => a.unit === unit && a.quantity === "1"));
        if (holder) return { kind: "confirmed", evidence: { txHash, outputIndex: holder.input.outputIndex } };
        return { kind: "unknown", reason: `tx ${txHash} is on chain but no output holds the receipt token` };
      }
    } catch {
      // Providers differ: some throw on an unknown tx. Judged below, only if the wallet read works.
    }
  }

  const seed: SeedRef | undefined = ledger.params?.seed;
  if (!seed) return { kind: "unknown", reason: "attempts exist but no seed is recorded" };
  let own;
  try {
    own = await chain.fetchAddressUTxOs(ownAddress);
  } catch (e) {
    return { kind: "unknown", reason: `could not read wallet UTxOs: ${e instanceof Error ? e.message : String(e)}` };
  }
  const unspent = own.some((u) => u.input.txHash === seed.txHash && u.input.outputIndex === seed.outputIndex);
  const last = attempts[attempts.length - 1];
  const waited = now - (ledger.lastAttemptAt ?? 0);
  if (waited < grace) return { kind: "pending", txHash: last };
  if (unspent) return { kind: "retry", reason: "no mint tx seen after the grace period and the seed is still unspent" };
  return { kind: "unknown", reason: "the seed was spent but no receipt output is visible (indexer lag or spent elsewhere)" };
}
