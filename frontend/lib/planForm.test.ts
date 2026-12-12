import { describe, expect, it } from "vitest";
import { DemoApi } from "./demoClient";
import { checkServerPlan, DEFAULT_FORM, validateForm, type FormState } from "./planForm";
import { fakeDemoServer } from "./testing/fakeDemoServer";

const form = (patch: Partial<FormState> = {}): FormState => ({ ...DEFAULT_FORM, ...patch });
const ADDR = "addr_test1qz6lg9hlsvxql266yq6ldf4tj64yp9kk7kupvjaty607p9cf3ad3q7z88u530qq90yqyjdh6y9x0ascnzy9ctt5kld4qvlrcfj";

describe("validateForm", () => {
  it("builds the request from the default form (b1 1 min, b2 2 min) with fixed row ids", () => {
    const v = validateForm(DEFAULT_FORM);
    expect(v).toEqual({
      ok: true,
      request: {
        rows: [
          { id: "g01", beneficiary: "b1", unit: "ada", amount: "40", endsAfterMin: 1 },
          { id: "g02", beneficiary: "b2", unit: "ada", amount: "30", endsAfterMin: 2 },
        ],
        startInMin: 4,
        recoveryAfterMin: 20,
      },
    });
  });
  it("accepts a preprod address and a tUSDM row", () => {
    const v = validateForm(form({ rows: [{ beneficiary: ADDR, unit: "tusdm", amount: "3000000", endsAfterMin: "1" }] }));
    expect(v.ok).toBe(true);
  });
  it("rejects bad beneficiary, mainnet address, duplicate beneficiary", () => {
    const bad = validateForm(form({ rows: [
      { beneficiary: "bob", unit: "ada", amount: "5", endsAfterMin: "1" },
      { beneficiary: "addr1" + "q".repeat(50), unit: "ada", amount: "5", endsAfterMin: "1" },
      { beneficiary: "b1", unit: "ada", amount: "5", endsAfterMin: "1" },
      { beneficiary: "b1", unit: "ada", amount: "5", endsAfterMin: "1" },
    ] }));
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.errors.filter((e) => /beneficiary must be/.test(e))).toHaveLength(2);
      expect(bad.errors.some((e) => /already has a row/.test(e))).toBe(true);
    }
  });
  it("rejects bad amounts and times", () => {
    const bad = validateForm(form({ startInMin: "-1", recoveryAfterMin: "0", rows: [
      { beneficiary: "b1", unit: "ada", amount: "1", endsAfterMin: "1" },
      { beneficiary: "b2", unit: "ada", amount: "1.1234567", endsAfterMin: "0" },
    ] }));
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.errors.join("|")).toMatch(/at least 2 ADA[\s\S]*6 decimals|6 decimals[\s\S]*at least 2 ADA|Start in[\s\S]*Recovery/);
    const tok = validateForm(form({ rows: [{ beneficiary: "b1", unit: "tusdm", amount: "1.5", endsAfterMin: "1" }] }));
    expect(tok.ok).toBe(false);
  });
  it("needs at least one row", () => {
    expect(validateForm(form({ rows: [] })).ok).toBe(false);
  });
});

describe("checkServerPlan (against a fake server)", () => {
  it("recomputes the hash and gives back a downloadable file", async () => {
    const s = fakeDemoServer();
    const v = validateForm(DEFAULT_FORM);
    if (!v.ok) throw new Error("form");
    const resp = await new DemoApi(s.fetchImpl).createPlan(v.request);
    const checked = checkServerPlan(resp);
    expect(checked.hash).toBe(resp.hash);
    expect(checked.warnings).toEqual([]);
    expect(JSON.parse(checked.file)).toEqual(resp.plan);
    expect(checked.plan.allocations.map((r) => r.id)).toEqual(["g01", "g02"]);
  });
  it("refuses a server that lies about the hash", async () => {
    const s = fakeDemoServer({ lieAboutHash: "0".repeat(64) });
    const v = validateForm(DEFAULT_FORM);
    if (!v.ok) throw new Error("form");
    const resp = await new DemoApi(s.fetchImpl).createPlan(v.request);
    expect(() => checkServerPlan(resp)).toThrow(/does not match/);
  });
  it("refuses an incomplete answer and an invalid plan", () => {
    expect(() => checkServerPlan({ hash: "a", plan: null, canonical: "" })).toThrow(/incomplete/);
    expect(() => checkServerPlan({ hash: "a".repeat(64), plan: { schema: "nope" }, canonical: "" })).toThrow();
  });
});
