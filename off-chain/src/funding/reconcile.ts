import type { RowEntry } from "./ledger.js";

/** What reconcile needs from a Mesh provider (IFetcher subset). */
export interface ChainReader {
  fetchUTxOs(txHash: string): Promise<
    {
      input: { txHash: string; outputIndex: number };
      output: { address: string; plutusData?: string; amount?: { unit: string; quantity: string }[] };
    }[]
  >;
  fetchAddressUTxOs(address: string): Promise<{ input: { txHash: string; outputIndex: number } }[]>;
}

export type RowState =
  | { kind: "unfunded" }
  | { kind: "confirmed"; evidence: { txHash: string; outputIndex: number } }
  | { kind: "pending"; txHash: string }
  /** No tx landed and the reserved input is still unspent: rebuilding (same input) is safe. */
  | { kind: "retry"; reason: string }
  /** Cannot tell. NEVER rebuild on this: show "insufficient data". */
  | { kind: "unknown"; reason: string };

export const DEFAULT_GRACE_MS = 10 * 60_000;

/** The asset and exact quantity the lock output of a row must hold: unit = "lovelace" or policyId + assetName (hex). */
export interface ExpectedLock {
  unit: string;
  quantity: bigint;
}

const quantityOf = (amount: { unit: string; quantity: string }[], unit: string): bigint =>
  amount.filter((a) => a.unit.toLowerCase() === unit.toLowerCase()).reduce((s, a) => s + BigInt(a.quantity), 0n);

export async function reconcileRow(args: {
  entry: RowEntry;
  chain: ChainReader;
  ownAddress: string;
  vestingAddress: string;
  now: number;
  graceMs?: number;
  /**
   * When given, a lock output only counts as CONFIRMED if it holds exactly this quantity of this unit
   * (lovelace for an ADA row, the token for a token row). A lock with another quantity is "unknown", never
   * "confirmed" and never rebuilt.
   */
  expected?: ExpectedLock;
}): Promise<RowState> {
  const { entry, chain, ownAddress, vestingAddress, now, expected } = args;
  const grace = args.graceMs ?? DEFAULT_GRACE_MS;
  if (entry.attempts.length === 0) return { kind: "unfunded" };

  // 1. Did any attempt land? (A provider error is NOT "not found".)
  for (const txHash of entry.attempts) {
    try {
      const outs = await chain.fetchUTxOs(txHash);
      if (outs.length > 0) {
        const locks = outs.filter((u) => u.output.address === vestingAddress && u.output.plutusData !== undefined);
        if (locks.length === 0) return { kind: "unknown", reason: `tx ${txHash} is on chain but has no lock output at the vesting address` };
        if (!expected) return { kind: "confirmed", evidence: { txHash, outputIndex: locks[0].input.outputIndex } };
        const exact = locks.find((u) => u.output.amount !== undefined && quantityOf(u.output.amount, expected.unit) === expected.quantity);
        if (exact) return { kind: "confirmed", evidence: { txHash, outputIndex: exact.input.outputIndex } };
        const first = locks[0].output.amount;
        const held = first === undefined ? "unreadable (the provider returned no amounts)" : String(quantityOf(first, expected.unit));
        return { kind: "unknown", reason: `tx ${txHash} has a lock output holding ${held} of ${expected.unit}, the plan says ${expected.quantity}` };
      }
    } catch {
      // Providers differ: some throw on unknown tx. Treated below as "not seen", but only if the second read works.
    }
  }

  // 2. Nothing landed. Is the reserved input still unspent?
  const waited = now - (entry.lastAttemptAt ?? 0);
  if (!entry.reserved) return { kind: "unknown", reason: "attempts exist but no reserved input recorded" };
  let own;
  try {
    own = await chain.fetchAddressUTxOs(ownAddress);
  } catch (e) {
    return { kind: "unknown", reason: `could not read wallet UTxOs: ${e instanceof Error ? e.message : String(e)}` };
  }
  const unspent = own.some((u) => u.input.txHash === entry.reserved!.txHash && u.input.outputIndex === entry.reserved!.outputIndex);
  const last = entry.attempts[entry.attempts.length - 1];
  if (waited < grace) return { kind: "pending", txHash: last };
  if (unspent) return { kind: "retry", reason: "no funding tx seen after the grace period and the reserved input is still unspent" };
  return { kind: "unknown", reason: "reserved input was spent but no funding output is visible (indexer lag or spent elsewhere)" };
}
