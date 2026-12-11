import { describe, expect, it } from "vitest";
import { findStrays, mismatch, parseTxRefs, verifyPlan } from "./verifier";
import type { ChainOutput, Plan, PlanRow } from "./types";

const h = (c: string) => c.repeat(56);
const LOCK = "addr_test1_lock";
const row = (id: string, amount = "1000"): PlanRow => ({
  id,
  beneficiary: { kind: "key", hash: h("b") },
  locker: { kind: "key", hash: h("c") },
  asset: { policyId: h("d"), assetName: "6d555344" },
  amount,
  startTime: 1000,
  endTime: 2000,
  recoveryTime: 3000,
});
const plan = (rows: PlanRow[]): Plan => ({ schema: "vxfy.plan/1", network: "preprod", issuer: h("a"), allocations: rows });
const out = (r: PlanRow, n: number, patch: Partial<ChainOutput> = {}): ChainOutput => ({
  txHash: String(n).repeat(64),
  outputIndex: 0,
  address: LOCK,
  quantity: r.amount,
  datum: { beneficiary: r.beneficiary, locker: r.locker, asset: r.asset, total: r.amount, startTime: r.startTime, endTime: r.endTime, recoveryTime: r.recoveryTime },
  ...patch,
});
const opts = { lockAddress: LOCK, complete: true };

describe("verifyPlan", () => {
  it("partial batch: 2 confirmed + 1 pending (never funded)", () => {
    const rows = [row("g01"), row("g02", "500"), row("g03", "500")];
    const r = verifyPlan(plan(rows), [out(rows[0], 1), out(rows[1], 2)], opts);
    expect(r.map((x) => x.status)).toEqual(["confirmed", "confirmed", "pending"]);
    expect(r[0].evidence).toEqual({ txHash: "1".repeat(64), outputIndex: 0 });
    expect(r[2].substatus).toBe("pending_funding");
  });

  it("two identical rows need two outputs (no double counting)", () => {
    const rows = [row("g01"), row("g02")];
    const r = verifyPlan(plan(rows), [out(rows[0], 1)], opts);
    expect(r.map((x) => x.status)).toEqual(["confirmed", "pending"]);
  });

  it("decoy at a wrong lock address is not confirmed", () => {
    const r = verifyPlan(plan([row("g01")]), [out(row("g01"), 1, { address: "addr_test1_attacker" })], opts);
    expect(r[0].status).not.toBe("confirmed");
  });

  it("wrong asset, wrong dates, surplus quantity are not confirmed and say why", () => {
    const g = row("g01");
    const wrongAsset = out(g, 1); wrongAsset.datum!.asset = { policyId: h("e"), assetName: "00" };
    const wrongDates = out(g, 2); wrongDates.datum!.endTime = 1999;
    const surplus = out(g, 3, { quantity: "1001" });
    expect(mismatch(g, wrongAsset, LOCK)).toBe("asset differs");
    expect(mismatch(g, wrongDates, LOCK)).toBe("schedule dates differ");
    expect(mismatch(g, surplus, LOCK)).toMatch(/surplus/);
    for (const o of [wrongAsset, wrongDates, surplus]) {
      const r = verifyPlan(plan([g]), [o], opts)[0];
      expect(r.status).toBe("pending");
      expect(r.reason).toMatch(/Output found but/);
    }
  });

  it("in-flight tx -> pending / tx_submitted", () => {
    const r = verifyPlan(plan([row("g01")]), [], { ...opts, inflight: { g01: "9".repeat(64) } });
    expect(r[0]).toMatchObject({ status: "pending", substatus: "tx_submitted" });
  });

  it("unresolved refs or no refs -> insufficient data", () => {
    const p = plan([row("g01")]);
    expect(verifyPlan(p, [], { ...opts, unresolvedRefs: ["x"] })[0].status).toBe("insufficient");
    expect(verifyPlan(p, [], { lockAddress: LOCK, complete: false })[0].status).toBe("insufficient");
  });

  it("undecodable datum -> insufficient", () => {
    const g = row("g01");
    expect(verifyPlan(plan([g]), [out(g, 1, { datum: null })], opts)[0].status).toBe("insufficient");
  });
});

describe("parseTxRefs", () => {
  it("accepts hashes with or without #index and reports invalid tokens", () => {
    const a = "a".repeat(64), b = "b".repeat(64);
    const { refs, invalid } = parseTxRefs(`${a}#1, ${b} nope`);
    expect(refs).toEqual([{ txHash: a, outputIndex: 1 }, { txHash: b, outputIndex: undefined }]);
    expect(invalid).toEqual(["nope"]);
  });
});

describe("findStrays", () => {
  it("flags an output funded with another schedule and reports its recovery date", () => {
    const rows = [row("g01"), row("g02", "500")];
    const wrong = out(rows[1], 2, { datum: { ...out(rows[1], 2).datum!, endTime: 1500 } });
    const s = findStrays(plan(rows), [out(rows[0], 1), wrong], LOCK);
    expect(s).toHaveLength(1);
    expect(s[0].evidence).toEqual({ txHash: "2".repeat(64), outputIndex: 0 });
    expect(s[0].reason).toContain("schedule dates differ");
    expect(s[0].recoveryTime).toBe(3000);
  });

  it("flags a duplicate funding of an already covered row", () => {
    const rows = [row("g01")];
    const s = findStrays(plan(rows), [out(rows[0], 1), out(rows[0], 2)], LOCK);
    expect(s).toHaveLength(1);
    expect(s[0].reason).toContain("duplicate funding");
  });

  it("returns nothing when every output matches a row", () => {
    const rows = [row("g01"), row("g02", "500")];
    expect(findStrays(plan(rows), [out(rows[0], 1), out(rows[1], 2)], LOCK)).toEqual([]);
  });
});

describe("provider outage never reads as 'missing'", () => {
  it("a near-miss output plus an unreadable ref is 'insufficient', not 'pending'", () => {
    // r1 is processed first: the only free output belongs to r2 (a near-miss for r1), and one ref was unreadable.
    const r1 = { ...row("r1"), beneficiary: { kind: "key" as const, hash: h("1") } };
    const r2 = { ...row("r2", "500"), beneficiary: { kind: "key" as const, hash: h("2") } };
    const r = verifyPlan(plan([r1, r2]), [out(r2, 2)], { ...opts, unresolvedRefs: ["ab".repeat(32)] });
    expect(r.map((x) => x.status)).toEqual(["insufficient", "confirmed"]);
  });
});
