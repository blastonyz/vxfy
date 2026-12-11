import { describe, expect, it } from "vitest";
import { decodeVestingDatum } from "./datum";
import { cBytes, cConstr, cInt, cList, datumHex, PREPROD_PLAN_TEXT } from "./chainFixtures";
import { parseAndHashPlan } from "./plan";

const { plan } = parseAndHashPlan(PREPROD_PLAN_TEXT);
const g01 = plan.allocations[0];

describe("decodeVestingDatum", () => {
  it("decodes the datum of a plan row (indefinite and definite encodings)", () => {
    for (const ind of [true, false]) {
      expect(decodeVestingDatum(datumHex(g01, ind))).toEqual({
        beneficiary: g01.beneficiary,
        locker: g01.locker,
        asset: { policyId: "", assetName: "" },
        total: "50000000",
        startTime: g01.startTime,
        endTime: g01.endTime,
        recoveryTime: g01.recoveryTime,
      });
    }
  });
  it("decodes a script credential and a native asset", () => {
    const row = { ...g01, beneficiary: { kind: "script" as const, hash: "ab".repeat(28) }, asset: { policyId: "cd".repeat(28), assetName: "4d555344" } };
    const d = decodeVestingDatum(datumHex(row));
    expect(d?.beneficiary).toEqual(row.beneficiary);
    expect(d?.asset).toEqual(row.asset);
  });
  it("returns null (never a guess) for anything that is not a single-asset VestingDatum", () => {
    expect(decodeVestingDatum("zz")).toBeNull();
    expect(decodeVestingDatum(cConstr(0, [cInt(1)], true))).toBeNull();
    // two assets in the bundle
    const a = cConstr(0, [cBytes(""), cBytes(""), cInt(1)], true);
    const cred = cConstr(0, [cBytes("11".repeat(28))], true);
    const two = cConstr(0, [cred, cred, cList([a, a], true), cInt(1), cInt(2), cInt(3)], true);
    expect(decodeVestingDatum(two)).toBeNull();
    // credential hash of the wrong length
    const short = cConstr(0, [cConstr(0, [cBytes("11")], true), cred, cList([a], true), cInt(1), cInt(2), cInt(3)], true);
    expect(decodeVestingDatum(short)).toBeNull();
    // negative total
    const neg = cConstr(0, [cred, cred, cList([cConstr(0, [cBytes(""), cBytes(""), "20"], true)], true), cInt(1), cInt(2), cInt(3)], true);
    expect(decodeVestingDatum(neg)).toBeNull();
  });
});
