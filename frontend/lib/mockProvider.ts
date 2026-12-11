import type { ChainOutput, Plan, PlanRow } from "./types";
import type { ChainProvider, FundingRecord, PendingWithdrawal, ProviderOptions, VestingPosition } from "./provider";
import { blake2b256HexOfString } from "./hash";
import { planHash } from "./plan";
import { availableToWithdraw } from "./vesting";

/**
 * MOCK PROVIDER. Simulated chain, no network, no wallet.
 *
 * State lives in localStorage ONLY as a convenience so the demo survives a page
 * reload. The real implementation cannot depend on browser storage (another
 * device, cleared storage or an expired tx would duplicate funding): it must
 * reconcile against the chain. See TODO(real) in provider.ts.
 *
 * Simulated rules:
 *  - On first sight of a plan, all rows except the LAST (by id) are already funded
 *    and confirmed; the last row was never funded.
 *  - A submitted tx becomes "confirmed" CONFIRM_MS after submission (time-based,
 *    so it also progresses across reloads).
 *  - Funding tx hashes are deterministic (hash of plan hash + row id), so the public
 *    /verify page can "read" them without any local state.
 */
export const MOCK_LOCK_ADDRESS = "addr_test1_MOCK_vesting_script_with_stake_credential";
const CONFIRM_MS = 4000;
const STORAGE_KEY = "vxfy.mock.v1";

interface FundRec { txHash: string; submittedAt: number }
interface WdRec {
  confirmed: string;
  pending?: { txHash: string; amount: string; submittedAt: number };
  last?: { txHash: string; amount: string };
}
interface State {
  funding: Record<string, Record<string, FundRec>>;
  withdrawals: Record<string, Record<string, WdRec>>;
}

export function mockFundTxHash(planHashHex: string, rowId: string): string {
  return blake2b256HexOfString(`vxfy.mock.fund/${planHashHex}/${rowId}`);
}

/** Tx hash of the wrongly funded lock (demo v2): deterministic, so /verify can read it without local state. */
export function mockStrayTxHash(planHashHex: string, rowId: string): string {
  return blake2b256HexOfString(`vxfy.mock.stray/${planHashHex}/${rowId}`);
}

export function resetMockState(): void {
  if (typeof window !== "undefined") window.localStorage.removeItem(STORAGE_KEY);
}

/** Ready-made public verification link for the rows funded in the mock. */
export function mockVerifyPath(plan: Plan, rowIds: string[]): string {
  const h = planHash(plan);
  const refs = rowIds.map((id) => `${mockFundTxHash(h, id)}#0`).join(",");
  return `/verify?plan=${h}&tx=${refs}`;
}

export class MockProvider implements ChainProvider {
  readonly kind = "mock" as const;
  readonly lockAddress = MOCK_LOCK_ADDRESS;
  private hash: string;
  private mem: State = { funding: {}, withdrawals: {} };

  constructor(private plan: Plan, private opts: ProviderOptions = {}) {
    this.hash = planHash(plan);
  }

  /** Wrong-schedule scenario: the LAST row was funded with another calendar and is therefore a stray lock. */
  private strayRow(): PlanRow | undefined {
    return (this.opts.scenario ?? "partial") === "wrong-schedule" ? this.plan.allocations[this.plan.allocations.length - 1] : undefined;
  }

  private load(): State {
    if (this.opts.publicView || typeof window === "undefined") return this.mem;
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      const s: State = raw ? JSON.parse(raw) : { funding: {}, withdrawals: {} };
      if (!s.funding[this.hash]) {
        const rows = this.plan.allocations;
        s.funding[this.hash] = {};
        for (const r of rows.slice(0, -1)) s.funding[this.hash][r.id] = { txHash: mockFundTxHash(this.hash, r.id), submittedAt: 0 };
        this.save(s);
      }
      return s;
    } catch {
      return { funding: {}, withdrawals: {} };
    }
  }

  private save(s: State) {
    if (this.opts.publicView || typeof window === "undefined") return;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
  }

  private statusOf(rec: { submittedAt: number }) {
    return Date.now() - rec.submittedAt >= CONFIRM_MS ? ("confirmed" as const) : ("pending" as const);
  }

  async getTxOutputs(txHash: string): Promise<ChainOutput[] | null> {
    const stray = this.strayRow();
    if (stray && mockStrayTxHash(this.hash, stray.id) === txHash) {
      // Funded with the schedule cut in half: start < end < recovery still holds, so the lock is valid on-chain but wrong.
      const end = stray.startTime + Math.floor((stray.endTime - stray.startTime) / 2);
      return [
        {
          txHash,
          outputIndex: 0,
          address: MOCK_LOCK_ADDRESS,
          quantity: stray.amount,
          datum: { beneficiary: stray.beneficiary, locker: stray.locker, asset: stray.asset, total: stray.amount, startTime: stray.startTime, endTime: end, recoveryTime: stray.recoveryTime },
        },
      ];
    }
    const row = this.plan.allocations.find((r) => mockFundTxHash(this.hash, r.id) === txHash);
    if (!row) return null;
    if (!this.opts.publicView) {
      const rec = this.load().funding[this.hash]?.[row.id];
      if (rec && this.statusOf(rec) !== "confirmed") return null;
    }
    // Simulated public chain: the output exists exactly as the plan expects.
    return [
      {
        txHash,
        outputIndex: 0,
        address: MOCK_LOCK_ADDRESS,
        quantity: row.amount,
        datum: {
          beneficiary: row.beneficiary,
          locker: row.locker,
          asset: row.asset,
          total: row.amount,
          startTime: row.startTime,
          endTime: row.endTime,
          recoveryTime: row.recoveryTime,
        },
      },
    ];
  }

  async getFundingRecords(): Promise<FundingRecord[]> {
    const recs = this.load().funding[this.hash] ?? {};
    const list: FundingRecord[] = Object.entries(recs).map(([rowId, r]) => ({ rowId, txHash: r.txHash, status: this.statusOf(r) }));
    const stray = this.strayRow();
    if (stray) list.push({ rowId: stray.id, txHash: mockStrayTxHash(this.hash, stray.id), status: "confirmed" });
    return list;
  }

  async submitFunding(row: PlanRow): Promise<FundingRecord> {
    const s = this.load();
    const rows = (s.funding[this.hash] ??= {});
    // Idempotent: a row with a recorded tx is never funded twice.
    const existing = rows[row.id];
    if (existing) return { rowId: row.id, txHash: existing.txHash, status: this.statusOf(existing) };
    const rec = { txHash: mockFundTxHash(this.hash, row.id), submittedAt: Date.now() };
    rows[row.id] = rec;
    this.save(s);
    return { rowId: row.id, txHash: rec.txHash, status: "pending" };
  }

  private wd(s: State, rowId: string): WdRec {
    const m = (s.withdrawals[this.hash] ??= {});
    return (m[rowId] ??= { confirmed: "0" });
  }

  async getVestingPosition(row: PlanRow): Promise<VestingPosition> {
    const s = this.load();
    const fund = s.funding[this.hash]?.[row.id];
    const w = this.wd(s, row.id);
    if (w.pending && this.statusOf(w.pending) === "confirmed") {
      w.confirmed = (BigInt(w.confirmed) + BigInt(w.pending.amount)).toString();
      w.last = { txHash: w.pending.txHash, amount: w.pending.amount };
      delete w.pending;
      this.save(s);
    }
    return {
      funded: !!fund && this.statusOf(fund) === "confirmed",
      total: BigInt(row.amount),
      withdrawn: BigInt(w.confirmed),
      pending: w.pending ? { txHash: w.pending.txHash, amount: BigInt(w.pending.amount) } : undefined,
      last: w.last ? { txHash: w.last.txHash, amount: BigInt(w.last.amount) } : undefined,
    };
  }

  async submitWithdrawal(row: PlanRow, amount: bigint, now: number): Promise<PendingWithdrawal> {
    const pos = await this.getVestingPosition(row);
    if (!pos.funded) throw new Error("This grant is not funded yet.");
    if (pos.pending) throw new Error("A withdrawal is already pending. Wait for confirmation.");
    const available = availableToWithdraw(pos.total, pos.withdrawn, row.startTime, row.endTime, now);
    if (amount <= 0n) throw new Error("Nothing to withdraw.");
    if (amount > available) throw new Error("Amount exceeds what has vested.");
    const s = this.load();
    const w = this.wd(s, row.id);
    const submittedAt = Date.now();
    const txHash = blake2b256HexOfString(`vxfy.mock.withdraw/${this.hash}/${row.id}/${submittedAt}/${amount}`);
    w.pending = { txHash, amount: amount.toString(), submittedAt };
    this.save(s);
    return { txHash, amount };
  }
}
