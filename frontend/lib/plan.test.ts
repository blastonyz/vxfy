import { describe, expect, it } from "vitest";
import { canonicalizePlan, parseAndHashPlan, parsePlan, planHash, PlanError } from "./plan";
import { blake2b256HexOfString } from "./hash";

const h = (c: string) => c.repeat(56);
const base = () => ({
  schema: "vxfy.plan/1",
  network: "preprod",
  issuer: h("a"),
  allocations: [
    {
      id: "g01",
      beneficiary: { kind: "key", hash: h("b") },
      locker: { kind: "key", hash: h("c") },
      asset: { policyId: h("d"), assetName: "6d555344" },
      amount: "1000",
      startTime: 1000,
      endTime: 2000,
      recoveryTime: 3000,
    },
    {
      id: "g02",
      beneficiary: { kind: "key", hash: h("e") },
      locker: { kind: "key", hash: h("c") },
      asset: { policyId: h("d"), assetName: "6d555344" },
      amount: "500",
      startTime: 1000,
      endTime: 2000,
      recoveryTime: 3000,
    },
  ],
});

describe("plan hash", () => {
  it("is stable and 64 hex chars", () => {
    const a = planHash(parsePlan(base()));
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(planHash(parsePlan(base()))).toBe(a);
  });

  it("hashes exactly 'vxfy.plan/1\\n' + canonical JSON", () => {
    const p = parsePlan(base());
    expect(planHash(p)).toBe(blake2b256HexOfString("vxfy.plan/1\n" + canonicalizePlan(p)));
  });

  it("canonical form has no whitespace and sorted keys", () => {
    const c = canonicalizePlan(parsePlan(base()));
    expect(c).not.toMatch(/\s/);
    expect(c.startsWith('{"allocations":[{"amount":"1000","asset":')).toBe(true);
  });

  it("ignores key order and row order", () => {
    const reordered = JSON.parse(JSON.stringify(base()));
    reordered.allocations.reverse();
    const shuffled = {
      allocations: reordered.allocations.map((r: Record<string, unknown>) => Object.fromEntries(Object.entries(r).reverse())),
      issuer: reordered.issuer,
      network: reordered.network,
      schema: reordered.schema,
    };
    expect(planHash(parsePlan(shuffled))).toBe(planHash(parsePlan(base())));
  });

  it("ignores whitespace in the source file", () => {
    const pretty = JSON.stringify(base(), null, 4);
    expect(parseAndHashPlan(pretty).hash).toBe(planHash(parsePlan(base())));
  });

  it("changes with a minimal change", () => {
    const ref = planHash(parsePlan(base()));
    const a = base(); a.allocations[0].amount = "1001";
    const b = base(); b.allocations[1].endTime = 2001;
    const c = base(); c.allocations[0].beneficiary.hash = h("f");
    for (const p of [a, b, c]) expect(planHash(parsePlan(p))).not.toBe(ref);
  });
});

describe("plan validation", () => {
  const issues = (p: unknown) => {
    try { parsePlan(p); return []; } catch (e) { return (e as PlanError).issues; }
  };

  it("rejects duplicate row ids", () => {
    const p = base(); p.allocations[1].id = "g01";
    expect(issues(p).join("|")).toMatch(/duplicate row id/);
  });

  it("rejects invalid calendars (start<end<recovery)", () => {
    const a = base(); a.allocations[0].startTime = 2000;
    const b = base(); b.allocations[0].recoveryTime = 2000;
    const c = base(); c.allocations[0].endTime = 500;
    for (const p of [a, b, c]) expect(issues(p).join("|")).toMatch(/startTime < endTime < recoveryTime/);
  });

  it("rejects unknown keys (e.g. identity labels)", () => {
    const p = base() as Record<string, unknown>;
    (p.allocations as Record<string, unknown>[])[0].label = "founder";
    expect(issues(p).join("|")).toMatch(/unknown key "label"/);
  });

  it("rejects floats, null, bad hex, bad amounts, other networks", () => {
    const f = base() as any; f.allocations[0].startTime = 1000.5;
    const n = base() as any; n.allocations[0].amount = null;
    const x = base() as any; x.allocations[0].beneficiary.hash = "ZZ";
    const z = base() as any; z.allocations[0].amount = "0100";
    const m = base() as any; m.network = "mainnet";
    for (const p of [f, n, x, z, m]) expect(issues(p).length).toBeGreaterThan(0);
  });

  it("normalizes row order by id", () => {
    const p = base(); p.allocations.reverse();
    expect(parsePlan(p).allocations.map((r) => r.id)).toEqual(["g01", "g02"]);
  });
});
