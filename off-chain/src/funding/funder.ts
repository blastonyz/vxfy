import { vestingScriptAddress } from "@contracts-library/meshjs";
import { output, spend, TxBuilder, type BuiltTx, type IFetcher, type ISubmitter, type NetworkInput, type TxWallet } from "@meshsdk/core";
import type { Plan, PlanRow } from "../plan/types.js";
import type { FundingLedger, InputRef } from "./ledger.js";
import { isAdaRow, lockPartsForRow, TOKEN_LOCK_LOVELACE, unitOfRow } from "./mapping.js";
import { reconcileRow, type RowState } from "./reconcile.js";

/** Lovelace added to each reservation on top of the amount: covers the lock's fee and change min-UTxO, so no other input is needed. */
export const RESERVE_BUFFER = 5_000_000n;

const sameRef = (a: InputRef, b: { txHash: string; outputIndex: number }) => a.txHash === b.txHash && a.outputIndex === b.outputIndex;

/**
 * Value of the reservation output of a row.
 *  - ADA row: amount + RESERVE_BUFFER lovelace.
 *  - Token row: the EXACT token amount + RESERVE_BUFFER lovelace (covers the lock's 2 ADA min-UTxO, the fee and the change).
 */
export function reserveValue(row: PlanRow): Record<string, bigint> & { lovelace: bigint } {
  return isAdaRow(row) ? { lovelace: BigInt(row.amount) + RESERVE_BUFFER } : { lovelace: RESERVE_BUFFER, [unitOfRow(row)]: BigInt(row.amount) };
}

/** The slice of a built tx that the pre-signature guards read. */
export interface BuiltTxLike {
  inputs: { txHash: string; outputIndex: number }[];
  outputs: { address: string; value: Record<string, bigint> }[];
}

/**
 * Guards BEFORE anything is signed or stored. Throws when the tx would:
 *  - spend another row's reserved input, or not spend this row's own;
 *  - not have exactly ONE lock output at the vesting address;
 *  - lock another quantity than the plan says: ADA row = `amount` lovelace; token row = exactly `amount` of the
 *    token, TOKEN_LOCK_LOVELACE lovelace and no other asset.
 */
export function assertRowTx(args: { row: PlanRow; built: BuiltTxLike; reserved: InputRef; othersReserved: InputRef[]; vestingAddress: string }): void {
  const { row, built, reserved, othersReserved, vestingAddress } = args;
  if (built.inputs.some((i) => othersReserved.some((o) => sameRef(o, i)))) throw new Error(`${row.id}: tx would spend another row's reserved input`);
  if (!built.inputs.some((i) => sameRef(reserved, i))) throw new Error(`${row.id}: tx does not spend the row's reserved input`);
  const locks = built.outputs.filter((o) => o.address === vestingAddress);
  if (locks.length !== 1) throw new Error(`${row.id}: expected exactly one lock output, got ${locks.length}`);
  const value = locks[0].value;
  const want = BigInt(row.amount);
  if (isAdaRow(row)) {
    if (value.lovelace !== want) throw new Error(`${row.id}: lock holds ${value.lovelace} lovelace, plan says ${row.amount}`);
    return;
  }
  const unit = unitOfRow(row);
  const held = value[unit] ?? 0n;
  if (held !== want) throw new Error(`${row.id}: lock holds ${held} of ${unit}, plan says ${row.amount}`);
  const foreign = Object.keys(value).filter((k) => k !== "lovelace" && k !== unit && value[k] > 0n);
  if (foreign.length > 0) throw new Error(`${row.id}: lock holds assets the plan does not list (${foreign.join(", ")})`);
  if (value.lovelace !== TOKEN_LOCK_LOVELACE) throw new Error(`${row.id}: token lock holds ${value.lovelace} lovelace, expected exactly ${TOKEN_LOCK_LOVELACE} (min-UTxO floor the claim path assumes)`);
}

export interface FunderInput {
  provider: IFetcher & ISubmitter;
  network: NetworkInput;
  wallet: TxWallet;
  plan: Plan;
  ledger: FundingLedger;
  /** 0 = testnets (preprod). */
  networkId?: 0 | 1;
  /** Pending window before a missing tx is treated as lost (ms). */
  graceMs?: number;
  /** Extra reads (waiting visibilityDelayMs between them) before giving up on a reserved input the provider does not show yet. Default 0 = fail at once. Only reads: it never builds or sends while waiting. */
  visibilityRetries?: number;
  visibilityDelayMs?: number;
}

export interface FundResult {
  rowId: string;
  state: RowState;
  /** Set when a tx was built and handed to the submitter in this call. */
  sentTx?: string;
  submitError?: string;
}

/**
 * Funds the rows of a plan, one lock per tx, safely retryable PER ROW:
 *  1. buildReservationTx: ONE tx that splits the wallet into one dedicated UTxO per row.
 *  2. fundRow: spends that row's reserved UTxO in its lock tx. The tx hash is stored in the
 *     ledger BEFORE sending. A retry spends the SAME input, so two attempts can never both land.
 *  3. Before building anything, fundRow reconciles with the chain: confirmed / pending / unknown
 *     rows are never rebuilt.
 */
export class VestingFunder {
  private readonly builder: TxBuilder;
  readonly vestingAddress: string;

  constructor(private readonly input: FunderInput) {
    this.builder = new TxBuilder({ network: input.network, provider: input.provider });
    this.vestingAddress = vestingScriptAddress(input.networkId ?? 0);
  }

  private get row() {
    const rows = new Map(this.input.plan.allocations.map((r) => [r.id, r]));
    return (id: string) => {
      const r = rows.get(id);
      if (!r) throw new Error(`unknown row "${id}"`);
      return r;
    };
  }

  /** One tx creating one reservation output per row that has none. Records the reservations BEFORE you send it. */
  async buildReservationTx(now = Date.now()): Promise<BuiltTx> {
    const ids = this.input.ledger.rowsWithoutReservation();
    if (ids.length === 0) throw new Error("every row already has a reserved input");
    const { changeAddress } = await this.builder.readPayer(this.input.wallet);
    const parts = ids.map((id) => {
      const r = this.row(id);
      return output({ address: changeAddress, value: reserveValue(r), label: `reserve:${id}` });
    });
    const built = await this.builder.build(parts, { payer: this.input.wallet });
    for (const id of ids) {
      const out = built.outputs.find((o) => o.label === `reserve:${id}`);
      if (!out) throw new Error(`reservation output for ${id} missing from the built tx`);
      this.input.ledger.reserve(id, { txHash: built.txHash, outputIndex: out.outputIndex }, built.txHash);
    }
    void now;
    return built;
  }

  /** Current chain-reconciled state of one row. */
  async state(rowId: string, now = Date.now()): Promise<RowState> {
    const { changeAddress } = await this.builder.readPayer(this.input.wallet);
    const row = this.row(rowId);
    return reconcileRow({
      entry: this.input.ledger.entry(rowId),
      chain: this.input.provider,
      ownAddress: changeAddress,
      vestingAddress: this.vestingAddress,
      now,
      graceMs: this.input.graceMs,
      expected: { unit: unitOfRow(row), quantity: BigInt(row.amount) },
    });
  }

  /** Builds (not sends) the lock tx of one row from its reserved input. */
  async buildRowTx(rowId: string): Promise<BuiltTx> {
    const row = this.row(rowId);
    const reserved = this.input.ledger.entry(rowId).reserved;
    if (!reserved) throw new Error(`${rowId}: no reserved input yet (run the reservation tx first)`);
    let payer = await this.builder.readPayer(this.input.wallet);
    let utxo = payer.utxos.find((u) => sameRef(reserved, u));
    for (let i = 0; !utxo && i < (this.input.visibilityRetries ?? 0); i++) {
      await new Promise((r) => setTimeout(r, this.input.visibilityDelayMs ?? 3000));
      payer = await this.builder.readPayer(this.input.wallet);
      utxo = payer.utxos.find((u) => sameRef(reserved, u));
    }
    if (!utxo) throw new Error(`${rowId}: reserved input ${reserved.txHash}#${reserved.outputIndex} is not visible in the wallet (not confirmed yet, or already spent)`);

    const parts = [spend.pubKey({ utxo, label: `reserved:${rowId}` }), ...lockPartsForRow(row, this.input.networkId ?? 0)];
    const built = await this.builder.build(parts, { payer: this.input.wallet });

    assertRowTx({ row, built, reserved, othersReserved: this.input.ledger.othersReserved(rowId), vestingAddress: this.vestingAddress });
    return built;
  }

  /** Reconcile, then (only if unfunded or safely retryable) build, store the hash, sign and send. */
  async fundRow(rowId: string, now = Date.now()): Promise<FundResult> {
    const state = await this.state(rowId, now);
    if (state.kind !== "unfunded" && state.kind !== "retry") return { rowId, state };
    const built = await this.buildRowTx(rowId);
    this.input.ledger.recordAttempt(rowId, built.txHash, now); // BEFORE sending
    try {
      await built.sign();
      await built.submit();
      return { rowId, state: { kind: "pending", txHash: built.txHash }, sentTx: built.txHash };
    } catch (e) {
      // A timeout is not a failure: the tx may be in the mempool. The ledger has the hash; reconcile decides.
      return { rowId, state: { kind: "pending", txHash: built.txHash }, sentTx: built.txHash, submitError: e instanceof Error ? e.message : String(e) };
    }
  }

  /** Funds every row that needs it, one at a time. */
  async fundAll(now = Date.now()): Promise<FundResult[]> {
    const out: FundResult[] = [];
    for (const r of this.input.plan.allocations) out.push(await this.fundRow(r.id, now));
    return out;
  }
}
