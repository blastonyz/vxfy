// Receipt ledger: the bound parameters of the policy (seed included) and every mint tx hash tried.
// The seed is chosen ONCE and then frozen: it is part of the policy id, so changing it would be another
// policy (and a second receipt for the same plan). The tx hash is stored BEFORE sending.
import type { LedgerStore } from "../funding/ledger.js";
import { assertReceiptParams, ReceiptError, type ReceiptParams, type SeedRef } from "./params.js";

export interface ReceiptLedgerData {
  version: 1;
  planHash: string;
  /** Bound parameters (bigint stored as a decimal string). Absent until the first attempt. */
  params?: { issuer: string; feeAddress: string; feeLovelace: string; seed: SeedRef };
  /** Every mint tx hash tried, oldest first. */
  attempts: string[];
  lastAttemptAt?: number;
}

const sameSeed = (a: SeedRef, b: SeedRef) => a.txHash === b.txHash && a.outputIndex === b.outputIndex;

export class ReceiptLedger {
  private constructor(private store: LedgerStore, private data: ReceiptLedgerData) {}

  /** Loads the stored ledger; refuses one that belongs to a different plan. */
  static open(store: LedgerStore, planHash: string): ReceiptLedger {
    const raw = store.read();
    let data: ReceiptLedgerData;
    if (raw === null) data = { version: 1, planHash, attempts: [] };
    else {
      data = JSON.parse(raw) as ReceiptLedgerData;
      if (data.version !== 1) throw new ReceiptError("receipt ledger: unsupported version");
      if (data.planHash !== planHash) throw new ReceiptError(`receipt ledger: belongs to plan ${data.planHash}, not ${planHash}. Never reuse it for another plan.`);
    }
    const l = new ReceiptLedger(store, data);
    l.save();
    return l;
  }

  private save() { this.store.write(JSON.stringify(this.data, null, 2)); }
  get snapshot(): ReceiptLedgerData { return JSON.parse(JSON.stringify(this.data)); }
  get attempts(): string[] { return [...this.data.attempts]; }
  get lastAttemptAt(): number | undefined { return this.data.lastAttemptAt; }

  /** The bound params, or null before the first attempt. */
  get params(): ReceiptParams | null {
    const p = this.data.params;
    return p ? { issuer: p.issuer, feeAddress: p.feeAddress, feeLovelace: BigInt(p.feeLovelace), seed: { ...p.seed } } : null;
  }

  /** Freezes the params. Once bound they cannot change: a second, different set is refused. */
  bind(p: ReceiptParams) {
    assertReceiptParams(p);
    const cur = this.params;
    if (cur) {
      if (cur.issuer !== p.issuer || cur.feeAddress !== p.feeAddress || cur.feeLovelace !== p.feeLovelace || !sameSeed(cur.seed, p.seed)) {
        throw new ReceiptError("receipt ledger: parameters are already bound to a different policy (issuer, fee address, fee or seed differ); never change them after the first attempt");
      }
      return;
    }
    this.data.params = { issuer: p.issuer, feeAddress: p.feeAddress, feeLovelace: p.feeLovelace.toString(), seed: { ...p.seed } };
    this.save();
  }

  /** Call BEFORE sending. Requires bound params; the hash is persisted first. */
  recordAttempt(txHash: string, now: number) {
    if (!this.data.params) throw new ReceiptError("receipt ledger: bind the parameters before recording an attempt");
    if (!this.data.attempts.includes(txHash)) this.data.attempts.push(txHash);
    this.data.lastAttemptAt = now;
    this.save();
  }
}
