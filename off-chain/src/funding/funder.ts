import { vestingScriptAddress } from "@contracts-library/meshjs";
import { output, spend, TxBuilder, type BuiltTx, type IFetcher, type ISubmitter, type NetworkInput, type TxWallet } from "@meshsdk/core";
import type { Plan, PlanRow } from "../plan/types.js";
import type { FundingLedger, InputRef } from "./ledger.js";
import { lockPartsForRow } from "./mapping.js";
import { reconcileRow, type RowState } from "./reconcile.js";

/** Lovelace added to each reservation on top of the amount: covers the lock's fee and change min-UTxO, so no other input is needed. */
export const RESERVE_BUFFER = 5_000_000n;

const sameRef = (a: InputRef, b: { txHash: string; outputIndex: number }) => a.txHash === b.txHash && a.outputIndex === b.outputIndex;
const unitOf = (r: PlanRow) => r.asset.policyId + r.asset.assetName;
const isAda = (r: PlanRow) => r.asset.policyId === "" && r.asset.assetName === "";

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
      const value = isAda(r) ? { lovelace: BigInt(r.amount) + RESERVE_BUFFER } : { lovelace: RESERVE_BUFFER, [unitOf(r)]: BigInt(r.amount) };
      return output({ address: changeAddress, value, label: `reserve:${id}` });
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
    return reconcileRow({
      entry: this.input.ledger.entry(rowId),
      chain: this.input.provider,
      ownAddress: changeAddress,
      vestingAddress: this.vestingAddress,
      now,
      graceMs: this.input.graceMs,
    });
  }

  /** Builds (not sends) the lock tx of one row from its reserved input. */
  async buildRowTx(rowId: string): Promise<BuiltTx> {
    const row = this.row(rowId);
    const reserved = this.input.ledger.entry(rowId).reserved;
    if (!reserved) throw new Error(`${rowId}: no reserved input yet (run the reservation tx first)`);
    const payer = await this.builder.readPayer(this.input.wallet);
    const utxo = payer.utxos.find((u) => sameRef(reserved, u));
    if (!utxo) throw new Error(`${rowId}: reserved input ${reserved.txHash}#${reserved.outputIndex} is not visible in the wallet (not confirmed yet, or already spent)`);

    const parts = [spend.pubKey({ utxo, label: `reserved:${rowId}` }), ...lockPartsForRow(row, this.input.networkId ?? 0)];
    const built = await this.builder.build(parts, { payer: this.input.wallet });

    // Guards BEFORE anything is signed or stored.
    const others = this.input.ledger.othersReserved(rowId);
    if (built.inputs.some((i) => others.some((o) => sameRef(o, i)))) throw new Error(`${rowId}: tx would spend another row's reserved input`);
    if (!built.inputs.some((i) => sameRef(reserved, i))) throw new Error(`${rowId}: tx does not spend the row's reserved input`);
    const locks = built.outputs.filter((o) => o.address === this.vestingAddress);
    if (locks.length !== 1) throw new Error(`${rowId}: expected exactly one lock output, got ${locks.length}`);
    if (isAda(row) && locks[0].value.lovelace !== BigInt(row.amount)) throw new Error(`${rowId}: lock holds ${locks[0].value.lovelace} lovelace, plan says ${row.amount}`);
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
