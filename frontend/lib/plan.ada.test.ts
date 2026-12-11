import { describe, expect, it } from "vitest";
import { addressToCredential } from "./address";
import { PlanError, parsePlan, planHash } from "./plan";

const LOCKER = "addr_test1qpqfwec80qr2gtpymtaue8c9rgw39sy6xcm70znjma2hmwazw5cu08ns697d7lm4ue98lew8ypcttgt65stuadrzwjtqxp0qvy";
const BEN1 = "addr_test1qqdtt3jenaa2qwvz4n8kesfmfrzy5juklz47h6dcmqttvxgsg520apnvl45qgdru9q6p408ychg8szz7z3eq8qtknk2sy848c4";
const raw = (asset: object) => ({
  schema: "vxfy.plan/1",
  network: "preprod",
  issuer: addressToCredential(LOCKER).hash,
  allocations: [{ id: "g01", beneficiary: addressToCredential(BEN1), locker: addressToCredential(LOCKER), asset, amount: "50000000", startTime: 1000, endTime: 2000, recoveryTime: 3000 }],
});

describe("ADA plans", () => {
  it("accepts ADA = empty policyId and assetName, with a stable 64-hex hash", () => {
    const p = parsePlan(raw({ policyId: "", assetName: "" }));
    expect(p.allocations[0].asset).toEqual({ policyId: "", assetName: "" });
    expect(planHash(p)).toMatch(/^[0-9a-f]{64}$/);
    expect(planHash(p)).toBe(planHash(parsePlan(raw({ assetName: "", policyId: "" }))));
  });
  it("GOLDEN VECTOR: front and off-chain must compute exactly this hash", () => {
    const p = parsePlan(raw({ policyId: "", assetName: "" }));
    expect(planHash(p)).toBe("92f6618d99106ed139ff0fe990944abc0abb22daf38f22f8099bdb3c3707c9d4");
  });
  it("rejects ADA with a non-empty asset name and malformed policy ids", () => {
    expect(() => parsePlan(raw({ policyId: "", assetName: "6d" }))).toThrow(PlanError);
    expect(() => parsePlan(raw({ policyId: "abc", assetName: "" }))).toThrow(/policyId/);
  });
});
