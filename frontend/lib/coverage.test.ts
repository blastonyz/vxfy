import { describe, expect, it } from "vitest";
import { computeCoverage, formatAmountCoverage, formatRowsCoverage, pctOne } from "./coverage";
import type { Plan, RowReport } from "./types";

const h = (c: string) => c.repeat(56);
const row = (id: string, amount: string, policy = "a") => ({
  id,
  beneficiary: { kind: "key" as const, hash: h("b") },
  locker: { kind: "key" as const, hash: h("c") },
  asset: { policyId: h(policy), assetName: "6d555344" },
  amount,
  startTime: 1,
  endTime: 2,
  recoveryTime: 3,
});
const plan = (rows: ReturnType<typeof row>[]): Plan => ({ schema: "vxfy.plan/1", network: "preprod", issuer: h("d"), allocations: rows });
const rep = (rowId: string, status: RowReport["status"]): RowReport => ({ rowId, status, warnings: [] });

describe("coverage", () => {
  const p = plan([row("g01", "1000000000"), row("g02", "500000000"), row("g03", "500000000")]);
  const reports = [rep("g01", "confirmed"), rep("g02", "confirmed"), rep("g03", "pending")];

  it("2 of 3 rows = 66.7%", () => {
    const c = computeCoverage(p, reports);
    expect(c.rows).toEqual({ confirmed: 2, total: 3, pct: 66.7 });
    expect(formatRowsCoverage(c)).toBe("2 of 3 rows confirmed (66.7%)");
  });

  it("1500 of 2000 = 75% (a different number from the rows one)", () => {
    const c = computeCoverage(p, reports);
    expect(c.amounts).toHaveLength(1);
    expect(c.amounts[0].pct).toBe(75);
    expect(formatAmountCoverage(c.amounts[0], 6)).toBe("75% of committed amount funded (1,500 of 2,000)");
    expect(c.rows.pct).not.toBe(c.amounts[0].pct);
  });

  it("3 of 3 = 100%", () => {
    const c = computeCoverage(p, [rep("g01", "confirmed"), rep("g02", "confirmed"), rep("g03", "confirmed")]);
    expect(formatRowsCoverage(c)).toBe("3 of 3 rows confirmed (100%)");
    expect(c.amounts[0].pct).toBe(100);
  });

  it("never sums different assets", () => {
    const c = computeCoverage(plan([row("g01", "100"), row("g02", "100", "e")]), [rep("g01", "confirmed")]);
    expect(c.amounts.map((a) => a.pct).sort()).toEqual([0, 100]);
  });

  it("pctOne rounds half-up to one decimal", () => {
    expect(pctOne(2n, 3n)).toBe(66.7);
    expect(pctOne(1n, 3n)).toBe(33.3);
    expect(pctOne(0n, 5n)).toBe(0);
  });
});
