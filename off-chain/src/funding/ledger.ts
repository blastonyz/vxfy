// Funding ledger: which wallet UTxO is RESERVED for which row, and which tx hashes were tried.
// The reservation is what makes a retry safe: every attempt for a row spends the same input,
// so two attempts can never both land (the second is a double spend). The tx hash is stored
// BEFORE the tx is sent, so a reload / provider timeout never loses track of an attempt.

export interface InputRef { txHash: string; outputIndex: number }
export interface RowEntry {
  reserved?: InputRef;
  /** Every funding tx hash tried for this row, oldest first. */
  attempts: string[];
  /** POSIX ms of the last attempt. */
  lastAttemptAt?: number;
}
export interface LedgerData {
  version: 1;
  planHash: string;
  /** Tx that created the reservation outputs. */
  reservationTx?: string;
  rows: Record<string, RowEntry>;
}

/** Persistence seam: memory in tests, a JSON file in Node, localStorage is NOT acceptable as the only record. */
export interface LedgerStore {
  read(): string | null;
  write(text: string): void;
}
export class MemoryStore implements LedgerStore {
  constructor(private text: string | null = null) {}
  read() { return this.text; }
  write(t: string) { this.text = t; }
}

const same = (a: InputRef, b: InputRef) => a.txHash === b.txHash && a.outputIndex === b.outputIndex;

export class FundingLedger {
  private constructor(private store: LedgerStore, private data: LedgerData) {}

  /** Loads the stored ledger; refuses one that belongs to a different plan. */
  static open(store: LedgerStore, planHash: string, rowIds: string[]): FundingLedger {
    const raw = store.read();
    let data: LedgerData;
    if (raw === null) data = { version: 1, planHash, rows: {} };
    else {
      data = JSON.parse(raw) as LedgerData;
      if (data.version !== 1) throw new Error("ledger: unsupported version");
      if (data.planHash !== planHash) throw new Error(`ledger: belongs to plan ${data.planHash}, not ${planHash}. Never reuse it for another plan.`);
    }
    for (const id of rowIds) data.rows[id] ??= { attempts: [] };
    const l = new FundingLedger(store, data);
    l.save();
    return l;
  }

  private save() { this.store.write(JSON.stringify(this.data, null, 2)); }
  get snapshot(): LedgerData { return JSON.parse(JSON.stringify(this.data)); }
  entry(rowId: string): RowEntry {
    const e = this.data.rows[rowId];
    if (!e) throw new Error(`ledger: unknown row "${rowId}"`);
    return e;
  }
  rowsWithoutReservation(): string[] {
    return Object.entries(this.data.rows).filter(([, e]) => !e.reserved).map(([id]) => id).sort();
  }

  /** Assigns reservations. An input can serve ONE row, and a row never changes its reservation once it has attempts. */
  reserve(rowId: string, input: InputRef, reservationTx?: string) {
    const e = this.entry(rowId);
    if (e.attempts.length > 0 && e.reserved && !same(e.reserved, input)) {
      throw new Error(`ledger: ${rowId} already has attempts; its reserved input cannot change`);
    }
    for (const [id, other] of Object.entries(this.data.rows)) {
      if (id !== rowId && other.reserved && same(other.reserved, input)) throw new Error(`ledger: input ${input.txHash}#${input.outputIndex} is already reserved for ${id}`);
    }
    e.reserved = input;
    if (reservationTx) this.data.reservationTx = reservationTx;
    this.save();
  }

  /** Call BEFORE sending. Requires a reservation; the hash is persisted first. */
  recordAttempt(rowId: string, txHash: string, now: number) {
    const e = this.entry(rowId);
    if (!e.reserved) throw new Error(`ledger: ${rowId} has no reserved input; reserve first`);
    if (!e.attempts.includes(txHash)) e.attempts.push(txHash);
    e.lastAttemptAt = now;
    this.save();
  }

  /** Inputs reserved for rows OTHER than `rowId` (a funding tx must never spend them). */
  othersReserved(rowId: string): InputRef[] {
    return Object.entries(this.data.rows).filter(([id, e]) => id !== rowId && e.reserved).map(([, e]) => e.reserved!);
  }
}
