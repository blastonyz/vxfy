import type { ChainOutput, Plan, PlanRow, RowReport, StrayOutput } from "./types";
import type { ChainProvider } from "./provider";

export interface TxRef {
  txHash: string;
  /** undefined = every output of the tx. */
  outputIndex?: number;
}

const TX_HASH = /^[0-9a-f]{64}$/;

/** Parses "h1,h2#0 h3" (commas or whitespace). */
export function parseTxRefs(text: string): { refs: TxRef[]; invalid: string[] } {
  const refs: TxRef[] = [];
  const invalid: string[] = [];
  for (const tok of text.split(/[\s,]+/).filter(Boolean)) {
    const [h, ix, extra] = tok.toLowerCase().split("#");
    if (!TX_HASH.test(h) || extra !== undefined || (ix !== undefined && !/^\d+$/.test(ix))) invalid.push(tok);
    else refs.push({ txHash: h, outputIndex: ix === undefined ? undefined : Number(ix) });
  }
  return { refs, invalid };
}

const sameCred = (a: { kind: string; hash: string }, b: { kind: string; hash: string }) => a.kind === b.kind && a.hash === b.hash;

/** First difference between what the plan expects and an output, or null if it matches exactly. */
export function mismatch(row: PlanRow, out: ChainOutput, lockAddress: string): string | null {
  if (out.address !== lockAddress) return "output is not at the expected lock address";
  const d = out.datum;
  if (!d) return "inline datum missing or not decodable";
  if (!sameCred(d.beneficiary, row.beneficiary)) return "beneficiary differs";
  if (!sameCred(d.locker, row.locker)) return "locker differs";
  if (d.asset.policyId !== row.asset.policyId || d.asset.assetName !== row.asset.assetName) return "asset differs";
  if (d.total !== row.amount) return "datum total differs";
  if (d.startTime !== row.startTime || d.endTime !== row.endTime || d.recoveryTime !== row.recoveryTime) return "schedule dates differ";
  const q = BigInt(out.quantity), want = BigInt(row.amount);
  if (q > want) return "quantity differs (surplus; exact match required)";
  if (q < want) return "quantity differs (short)";
  return null;
}

export interface VerifyOptions {
  /** Expected full address of the vesting script (payment + stake credential). */
  lockAddress: string;
  /** Tx refs that the provider could not resolve. */
  unresolvedRefs?: string[];
  /** true = the refs are declared to cover the whole campaign, so "no match" means "not funded". */
  complete: boolean;
  /** rowId -> txHash of a funding tx submitted but not yet seen confirmed. */
  inflight?: Record<string, string>;
}

/**
 * Pure matcher: each row gets at most ONE distinct output (no double counting:
 * two identical rows need two outputs). Status per row:
 *  - confirmed: an unused output matches exactly (address, datum, exact quantity)
 *  - pending: scan complete and nothing matches (or a near-miss, with reason);
 *    substatus tx_submitted when we know of an in-flight tx
 *  - insufficient: cannot tell (unresolved tx refs, undecodable datum, no refs)
 */
export function verifyPlan(plan: Plan, outputs: ChainOutput[], opts: VerifyOptions): RowReport[] {
  const used = new Set<string>();
  const key = (o: ChainOutput) => `${o.txHash}#${o.outputIndex}`;
  const unresolved = opts.unresolvedRefs ?? [];

  return plan.allocations.map((row): RowReport => {
    const hit = outputs.find((o) => !used.has(key(o)) && mismatch(row, o, opts.lockAddress) === null);
    if (hit) {
      used.add(key(hit));
      return { rowId: row.id, status: "confirmed", evidence: { txHash: hit.txHash, outputIndex: hit.outputIndex }, warnings: [] };
    }
    const inflightTx = opts.inflight?.[row.id];
    if (inflightTx) {
      return { rowId: row.id, status: "pending", substatus: "tx_submitted", reason: "Tx submitted, waiting confirmation", evidence: undefined, warnings: [] };
    }
    // Unreadable refs (provider down, tx not found yet) mean we cannot tell: an unreadable tx may hold this
    // row's real output, so a near-miss on ANOTHER output must not be reported as "pending" / "missing".
    if (unresolved.length > 0) {
      return { rowId: row.id, status: "insufficient", reason: `Could not read ${unresolved.length} referenced tx/output(s)`, warnings: [] };
    }
    const free = outputs.filter((o) => !used.has(key(o)));
    const near = free.find((o) => o.datum && sameCred(o.datum.beneficiary, row.beneficiary)) ?? free.find((o) => o.datum);
    if (near) {
      return { rowId: row.id, status: "pending", substatus: "pending_funding", reason: `Output found but ${mismatch(row, near, opts.lockAddress)}`, warnings: [] };
    }
    if (outputs.length === 0 && unresolved.length === 0 && !opts.complete) {
      return { rowId: row.id, status: "insufficient", reason: "No tx references provided", warnings: [] };
    }
    if (free.some((o) => !o.datum)) {
      return { rowId: row.id, status: "insufficient", reason: "An output has no readable inline datum", warnings: [] };
    }
    if (!opts.complete) {
      return { rowId: row.id, status: "insufficient", reason: "Scan not complete", warnings: [] };
    }
    return { rowId: row.id, status: "pending", substatus: "pending_funding", reason: "No funding output yet", warnings: [] };
  });
}

/**
 * Fetches the referenced txs through the provider and matches them to the plan.
 * Used by the public /verify page (no wallet, no local state).
 */
export async function verifyFromRefsDetailed(
  plan: Plan,
  provider: ChainProvider,
  refs: TxRef[],
  inflight?: Record<string, string>,
): Promise<{ reports: RowReport[]; strays: StrayOutput[] }> {
  const outputs: ChainOutput[] = [];
  const unresolved: string[] = [];
  for (const txHash of [...new Set(refs.map((r) => r.txHash))]) {
    const wanted = refs.filter((r) => r.txHash === txHash);
    const outs = await provider.getTxOutputs(txHash);
    if (!outs) {
      unresolved.push(txHash);
      continue;
    }
    if (wanted.some((w) => w.outputIndex === undefined)) {
      outputs.push(...outs);
      continue;
    }
    for (const w of wanted) {
      const o = outs.find((x) => x.outputIndex === w.outputIndex);
      if (o) outputs.push(o);
      else unresolved.push(`${txHash}#${w.outputIndex}`);
    }
  }
  const reports = verifyPlan(plan, outputs, {
    lockAddress: provider.lockAddress,
    unresolvedRefs: unresolved,
    complete: refs.length > 0,
    inflight,
  });
  return { reports, strays: findStrays(plan, outputs, provider.lockAddress) };
}

/** Same as verifyFromRefsDetailed, rows only. */
export async function verifyFromRefs(
  plan: Plan,
  provider: ChainProvider,
  refs: TxRef[],
  inflight?: Record<string, string>,
): Promise<RowReport[]> {
  return (await verifyFromRefsDetailed(plan, provider, refs, inflight)).reports;
}

/**
 * Outputs that no row accounts for, using the SAME one-output-per-row assignment as verifyPlan.
 * Typical cases: a lock funded with another schedule (it stays locked until its recovery time:
 * the vesting contract does not validate a lock when it is created) or a duplicate funding.
 */
export function findStrays(plan: Plan, outputs: ChainOutput[], lockAddress: string): StrayOutput[] {
  const used = new Set<string>();
  const covered = new Set<string>();
  const key = (o: ChainOutput) => `${o.txHash}#${o.outputIndex}`;
  for (const row of plan.allocations) {
    const hit = outputs.find((o) => !used.has(key(o)) && mismatch(row, o, lockAddress) === null);
    if (hit) {
      used.add(key(hit));
      covered.add(row.id);
    }
  }
  return outputs
    .filter((o) => !used.has(key(o)))
    .map((o): StrayOutput => {
      const d = o.datum;
      // Prefer a row nobody covers yet (rows may share a beneficiary), then any row with that beneficiary.
      const sameBen = d ? plan.allocations.filter((r) => sameCred(r.beneficiary, d.beneficiary)) : [];
      const near = sameBen.find((r) => !covered.has(r.id)) ?? sameBen[0];
      const reason = near
        ? (mismatch(near, o, lockAddress) ?? "duplicate funding: this row is already covered by another output")
        : d
          ? "no plan row has this beneficiary"
          : "inline datum missing or not decodable";
      return { evidence: { txHash: o.txHash, outputIndex: o.outputIndex }, rowId: near?.id, reason, recoveryTime: d?.recoveryTime };
    });
}
