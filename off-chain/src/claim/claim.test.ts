import { vestingDatumToData, vestingScriptAddress, type VestingDatum } from "@contracts-library/meshjs";
import { serializeData, type UTxO } from "@meshsdk/core";
import { describe, expect, it } from "vitest";
import { MIN_UTXO_LOVELACE, rowToDatum } from "../funding/mapping.js";
import { addressToCredential } from "../plan/address.js";
import type { PlanRow } from "../plan/types.js";
import { computeAccrual, NothingToClaimError } from "./accrual.js";
import { findGrantUtxo, planClaim } from "./claim.js";
import { decodeVestingDatum, sameDatum } from "./datum.js";

const LOCKER = "addr_test1qpqfwec80qr2gtpymtaue8c9rgw39sy6xcm70znjma2hmwazw5cu08ns697d7lm4ue98lew8ypcttgt65stuadrzwjtqxp0qvy";
const BEN1 = "addr_test1qqdtt3jenaa2qwvz4n8kesfmfrzy5juklz47h6dcmqttvxgsg520apnvl45qgdru9q6p408ychg8szz7z3eq8qtknk2sy848c4";
const BEN2 = "addr_test1qpcvjpf5q77pn4vltmxhst3hfrhch6mmarprvvxh0dm5e4ajweljede7y4cnm77jj32jq5828q79d03a28cw9mxsa0sq4lktqm";
const ADA = { policyId: "", assetName: "" };
const MIN = MIN_UTXO_LOVELACE;
const S = 1_000_000;
const E = 2_000_000;

const row = (id: string, ben: string, amount: string, over: Partial<PlanRow> = {}): PlanRow => ({
  id, beneficiary: addressToCredential(ben), locker: addressToCredential(LOCKER), asset: ADA, amount,
  startTime: S, endTime: E, recoveryTime: 3_000_000, ...over,
});
const datumFor = (total: bigint, over: Partial<VestingDatum> = {}): VestingDatum => ({
  beneficiary: addressToCredential(BEN1), locker: addressToCredential(LOCKER),
  vesting: [{ policyId: "", assetName: "", total }], startTime: S, endTime: E, recoveryTime: 3_000_000, ...over,
});
const cborOf = (d: VestingDatum) => serializeData(vestingDatumToData(d), "Mesh");
const utxo = (d: VestingDatum, lovelace: bigint, ix = 0, extra: { unit: string; quantity: string }[] = [], address = vestingScriptAddress(0)): UTxO => ({
  input: { txHash: "aa".repeat(32), outputIndex: ix },
  output: { address, amount: [{ unit: "lovelace", quantity: lovelace.toString() }, ...extra], plutusData: cborOf(d) },
});

describe("computeAccrual (ADA, 50 ADA over [1_000_000, 2_000_000] ms)", () => {
  const d = datumFor(50_000_000n);
  const held = { lovelace: 50_000_000n };
  it("before the start and exactly at the start nothing is vested", () => {
    for (const t of [0, S - 1, S]) {
      const a = computeAccrual(d, held, t, MIN);
      expect(a.vested.lovelace).toBe(0n);
      expect(a.nothingToClaim).toBe(true);
      expect(a.claimable).toEqual({});
    }
  });
  it("halfway: 25 ADA vested, 25 stays locked, 25 claimable", () => {
    const a = computeAccrual(d, held, 1_500_000, MIN);
    expect(a.vested.lovelace).toBe(25_000_000n);
    expect(a.locked.lovelace).toBe(25_000_000n);
    expect(a.claimable.lovelace).toBe(25_000_000n);
    expect(a.fullyVested).toBe(false);
  });
  it("at the end and after it everything is claimable and no lock remains", () => {
    for (const t of [E, E + 1, E + 10_000_000]) {
      const a = computeAccrual(d, held, t, MIN);
      expect(a.fullyVested).toBe(true);
      expect(a.locked).toEqual({});
      expect(a.claimable.lovelace).toBe(50_000_000n);
    }
  });
  it("rounds down: the beneficiary never gets a lovelace more than the formula", () => {
    // 10_000_001 * 1/3 = 3_333_333.67 -> 3_333_333 vested; the remainder keeps the extra lovelace.
    const odd = datumFor(10_000_001n, { startTime: 0, endTime: 3_000 });
    const a = computeAccrual(odd, { lovelace: 10_000_001n }, 1_000, MIN);
    expect(a.vested.lovelace).toBe(3_333_333n);
    expect(a.locked.lovelace).toBe(6_666_668n);
    expect(a.claimable.lovelace).toBe(3_333_333n);
  });
  it("a second claim only pays the increment since the first", () => {
    const first = computeAccrual(d, held, 1_500_000, MIN);
    const afterFirst = { lovelace: first.locked.lovelace };
    const second = computeAccrual(d, afterFirst, 1_750_000, MIN);
    expect(second.vested.lovelace).toBe(37_500_000n);
    expect(second.claimable.lovelace).toBe(12_500_000n);
    // asking again at the same time: nothing new
    expect(computeAccrual(d, { lovelace: second.locked.lovelace }, 1_750_000, MIN).nothingToClaim).toBe(true);
  });
  it("min-ADA floor: a remainder under the floor stays locked at the floor until fully vested", () => {
    const small = datumFor(3_000_000n);
    // 83.3% vested -> remainder 500_000 < 2 ADA floor -> locked at 2 ADA, only 1 ADA claimable
    const a = computeAccrual(small, { lovelace: 3_000_000n }, 1_000_000 + 833_334, MIN);
    expect(a.locked.lovelace).toBe(MIN);
    expect(a.claimable.lovelace).toBe(1_000_000n);
  });
  it("rejects a UTxO that holds less than the required remainder", () => {
    expect(() => computeAccrual(d, { lovelace: 10_000_000n }, S, MIN)).toThrow(/requires/);
  });
  it("rejects a schedule that is not start < end", () => {
    expect(() => computeAccrual(datumFor(1n, { startTime: E, endTime: S }), { lovelace: 1n }, S, MIN)).toThrow(/startTime/);
  });
});

describe("computeAccrual with a token", () => {
  const POLICY = "ab".repeat(28);
  const NAME = "546f6b656e";
  const unit = POLICY + NAME;
  const d = datumFor(0n, { vesting: [{ policyId: "", assetName: "", total: 5_000_000n }, { policyId: POLICY, assetName: NAME, total: 1_000n }] });
  it("vests ADA and the token independently and keeps min-ADA with the token lock", () => {
    const held = { lovelace: 5_000_000n, [unit]: 1_000n };
    const mid = computeAccrual(d, held, 1_500_000, MIN);
    expect(mid.vested[unit]).toBe(500n);
    expect(mid.claimable[unit]).toBe(500n);
    expect(mid.locked.lovelace).toBe(2_500_000n); // remainder is above the floor: no floor needed
    expect(mid.claimable.lovelace).toBe(2_500_000n);
    // near the end the ADA remainder (0.5 ADA) drops under the floor while the token still has a lock
    const late = computeAccrual(d, held, 1_900_000, MIN);
    expect(late.locked.lovelace).toBe(MIN);
    expect(late.claimable.lovelace).toBe(3_000_000n);
    expect(late.locked[unit]).toBe(100n);
  });
  it("rejects an asset the schedule does not list", () => {
    expect(() => computeAccrual(datumFor(5_000_000n), { lovelace: 5_000_000n, [unit]: 1n }, E, MIN)).toThrow(/does not list/);
  });
});

describe("datum decoding", () => {
  it("round-trips the datum a lock writes (key credentials, bigint totals)", () => {
    const d = rowToDatum(row("g01", BEN1, "50000000"));
    expect(decodeVestingDatum(cborOf(d))).toEqual(d);
  });
  it("sameDatum notices any single changed field", () => {
    const d = rowToDatum(row("g01", BEN1, "50000000"));
    expect(sameDatum(d, { ...d })).toBe(true);
    expect(sameDatum(d, { ...d, endTime: d.endTime - 1 })).toBe(false);
    expect(sameDatum(d, { ...d, beneficiary: addressToCredential(BEN2) })).toBe(false);
    expect(sameDatum(d, { ...d, vesting: [{ ...d.vesting[0], total: d.vesting[0].total + 1n }] })).toBe(false);
  });
  it("rejects a datum with the wrong shape", () => {
    expect(() => decodeVestingDatum(serializeData({ alternative: 0, fields: [1] } as never, "Mesh"))).toThrow(/unexpected shape/);
  });
});

describe("findGrantUtxo", () => {
  const g1 = row("g01", BEN1, "50000000");
  const g2 = row("g02", BEN2, "30000000");
  const mk = (utxos: UTxO[]) => ({ fetchAddressUTxOs: async () => utxos });
  it("selects the UTxO with this row's exact terms and ignores other grants and strays", async () => {
    const mine = utxo(rowToDatum(g1), 50_000_000n, 0);
    const other = utxo(rowToDatum(g2), 30_000_000n, 1);
    const stray = utxo(datumFor(50_000_000n, { endTime: E / 2 }), 50_000_000n, 2);
    const noDatum: UTxO = { input: { txHash: "bb".repeat(32), outputIndex: 0 }, output: { address: vestingScriptAddress(0), amount: [{ unit: "lovelace", quantity: "5000000" }] } };
    expect((await findGrantUtxo(mk([other, stray, noDatum, mine]), g1)).input).toEqual(mine.input);
  });
  it("throws when nothing matches (not funded yet, or already fully claimed)", async () => {
    await expect(findGrantUtxo(mk([utxo(rowToDatum(g2), 30_000_000n)]), g1)).rejects.toThrow(/no unspent vesting UTxO/);
  });
  it("two identical grants are ambiguous unless a ref is given; a wrong ref is rejected", async () => {
    const a = utxo(rowToDatum(g1), 50_000_000n, 0);
    const b = { ...utxo(rowToDatum(g1), 50_000_000n, 1) };
    await expect(findGrantUtxo(mk([a, b]), g1)).rejects.toThrow(/match/);
    expect((await findGrantUtxo(mk([a, b]), g1, 0, b.input)).input).toEqual(b.input);
    await expect(findGrantUtxo(mk([a]), g1, 0, { txHash: "cc".repeat(32), outputIndex: 0 })).rejects.toThrow(/not an unspent/);
  });
});

describe("planClaim", () => {
  const g1 = row("g01", BEN1, "50000000");
  const held = utxo(rowToDatum(g1), 50_000_000n);
  it("builds the claim parts at the half-way point", () => {
    const p = planClaim({ row: g1, utxo: held, validFrom: 1_500_000 });
    expect(p.accrual.claimable.lovelace).toBe(25_000_000n);
    expect(p.parts.length).toBeGreaterThan(0);
    const json = JSON.stringify(p.parts, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
    expect(json).toContain(vestingScriptAddress(0));
    expect(json).toContain("25000000"); // the continuing lock
  });
  it("rejects when nothing has vested, with a typed error", () => {
    expect(() => planClaim({ row: g1, utxo: held, validFrom: S })).toThrow(NothingToClaimError);
  });
  it("rejects a UTxO that is not the row's: wrong address, wrong datum, no datum", () => {
    expect(() => planClaim({ row: g1, utxo: utxo(rowToDatum(g1), 50_000_000n, 0, [], LOCKER), validFrom: 1_500_000 })).toThrow(/vesting script address/);
    expect(() => planClaim({ row: g1, utxo: utxo(datumFor(50_000_000n, { endTime: E + 1 }), 50_000_000n), validFrom: 1_500_000 })).toThrow(/differs from the plan row/);
    const bare = { ...held, output: { ...held.output, plutusData: undefined } };
    expect(() => planClaim({ row: g1, utxo: bare, validFrom: 1_500_000 })).toThrow(/no inline datum/);
  });
  it("rejects script beneficiaries (no authorizer here)", () => {
    const scriptRow: PlanRow = { ...g1, beneficiary: { kind: "script", hash: "11".repeat(28) } };
    expect(() => planClaim({ row: scriptRow, utxo: utxo(rowToDatum(scriptRow), 50_000_000n), validFrom: 1_500_000 })).toThrow(/script beneficiaries/);
  });
});
