import type { AssetCoverage, Coverage, Plan, RowReport } from "./types";

/** Percent with one decimal, half-up, from integers (no float drift on bigint). */
export function pctOne(numerator: bigint, denominator: bigint): number {
  if (denominator === 0n) return 0;
  const tenths = (numerator * 2000n + denominator) / (2n * denominator);
  return Number(tenths) / 10;
}

/**
 * Two measures from the same data (PRD decision 5):
 *  - rows: "N of M rows confirmed"
 *  - amounts: confirmed amount / committed amount, per asset (never summed across assets)
 */
export function computeCoverage(plan: Plan, reports: RowReport[]): Coverage {
  const confirmedIds = new Set(reports.filter((r) => r.status === "confirmed").map((r) => r.rowId));
  const total = plan.allocations.length;
  const confirmed = plan.allocations.filter((r) => confirmedIds.has(r.id)).length;

  const byAsset = new Map<string, AssetCoverage>();
  for (const row of plan.allocations) {
    const key = `${row.asset.policyId}.${row.asset.assetName}`;
    const cur = byAsset.get(key) ?? { asset: row.asset, funded: 0n, committed: 0n, pct: 0 };
    cur.committed += BigInt(row.amount);
    if (confirmedIds.has(row.id)) cur.funded += BigInt(row.amount);
    byAsset.set(key, cur);
  }
  const amounts = [...byAsset.values()].map((a) => ({ ...a, pct: pctOne(a.funded, a.committed) }));

  return { rows: { confirmed, total, pct: pctOne(BigInt(confirmed), BigInt(total)) }, amounts };
}

export function formatPct(p: number): string {
  return Number.isInteger(p) ? `${p}%` : `${p.toFixed(1)}%`;
}

export function groupInt(n: bigint): string {
  return n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** Whole units (drops the decimals part): 1500000000, 6 -> "1,500". */
export function wholeUnits(base: bigint, decimals: number): string {
  return groupInt(base / 10n ** BigInt(decimals));
}

export function formatRowsCoverage(c: Coverage): string {
  return `${c.rows.confirmed} of ${c.rows.total} rows confirmed (${formatPct(c.rows.pct)})`;
}

export function formatAmountCoverage(a: AssetCoverage, decimals: number): string {
  return `${formatPct(a.pct)} of committed amount funded (${wholeUnits(a.funded, decimals)} of ${wholeUnits(a.committed, decimals)})`;
}
