import { vestingScriptAddress } from "@contracts-library/meshjs";
import { minCoin, type OutputPart } from "@meshsdk/core";
import { describe, expect, it } from "vitest";
import { addressToCredential } from "../plan/address.js";
import { parsePlan } from "../plan/plan.js";
import type { PlanRow } from "../plan/types.js";
import { parseAmountsFlag, parseAssetFlag } from "./demo-flags.js";
import { assertRowTx, RESERVE_BUFFER, reserveValue } from "./funder.js";
import { isAdaRow, lockPartsForRow, MIN_UTXO_LOVELACE, rowToDatum, TOKEN_LOCK_LOVELACE, unitOfRow } from "./mapping.js";
import { describeShortfalls, PREFLIGHT_SLACK_LOVELACE, walletShortfalls } from "./preflight.js";
import { reconcileRow, type ChainReader } from "./reconcile.js";

const LOCKER = "addr_test1qpqfwec80qr2gtpymtaue8c9rgw39sy6xcm70znjma2hmwazw5cu08ns697d7lm4ue98lew8ypcttgt65stuadrzwjtqxp0qvy";
const BEN1 = "addr_test1qqdtt3jenaa2qwvz4n8kesfmfrzy5juklz47h6dcmqttvxgsg520apnvl45qgdru9q6p408ychg8szz7z3eq8qtknk2sy848c4";
const BEN2 = "addr_test1qpcvjpf5q77pn4vltmxhst3hfrhch6mmarprvvxh0dm5e4ajweljede7y4cnm77jj32jq5828q79d03a28cw9mxsa0sq4lktqm";
// PLACEHOLDER policy id for tests (the real tUSDM policy is not needed offline).
const POLICY = "cd".repeat(28);
const NAME = "7455534d4d"; // "tUSDM"
const UNIT = POLICY + NAME;
const ADA = { policyId: "", assetName: "" };
const TOKEN = { policyId: POLICY, assetName: NAME };
const VEST = vestingScriptAddress(0);

const row = (id: string, ben: string, amount: string, asset = TOKEN, over: Partial<PlanRow> = {}): PlanRow => ({
  id, beneficiary: addressToCredential(ben), locker: addressToCredential(LOCKER), asset, amount,
  startTime: 1_000, endTime: 2_000, recoveryTime: 3_000, ...over,
});
const t1 = row("g01", BEN1, "1000");
const t2 = row("g02", BEN2, "500");
const a1 = row("g03", BEN1, "30000000", ADA);
const ref = (n: number, i = 0) => ({ txHash: String(n).repeat(64), outputIndex: i });

const jsonOf = (parts: unknown) => JSON.stringify(parts, (_k, v) => (typeof v === "bigint" ? v.toString() : v));

describe("token rows: mapping", () => {
  it("recognizes ADA vs token and gives the Mesh unit", () => {
    expect(isAdaRow(a1)).toBe(true);
    expect(isAdaRow(t1)).toBe(false);
    expect(unitOfRow(a1)).toBe("lovelace");
    expect(unitOfRow(t1)).toBe(UNIT);
  });
  it("maps a token row to a datum with the token as the vested asset", () => {
    expect(rowToDatum(t1).vesting).toEqual([{ policyId: POLICY, assetName: NAME, total: 1000n }]);
  });
  it("lock parts carry exactly the token amount plus the min-UTxO lovelace, at the vesting address", () => {
    const parts = lockPartsForRow(t1, 0);
    const json = jsonOf(parts);
    expect(json).toContain(VEST);
    expect(json).toContain(POLICY);
    expect(json).toContain(`"${NAME}":"1000"`);
    expect(json).toContain(`"coin":"${TOKEN_LOCK_LOVELACE}"`);
  });
  it("a token amount below 2,000,000 is fine: the ADA floor is for ADA rows only", () => {
    expect(() => lockPartsForRow(row("x", BEN1, "5"), 0)).not.toThrow();
    expect(() => lockPartsForRow(row("x", BEN1, "1000000", ADA), 0)).toThrow(/at least/);
  });
  it("rejects a malformed token or amount before any signature", () => {
    expect(() => lockPartsForRow(row("x", BEN1, "5", { policyId: "CD".repeat(28), assetName: NAME }), 0)).toThrow(/56-hex policyId/);
    expect(() => lockPartsForRow(row("x", BEN1, "5", { policyId: "cd".repeat(27), assetName: NAME }), 0)).toThrow(/56-hex policyId/);
    expect(() => lockPartsForRow(row("x", BEN1, "5", { policyId: POLICY, assetName: "abc" }), 0)).toThrow(/assetName/);
    expect(() => lockPartsForRow(row("x", BEN1, "5", { policyId: POLICY, assetName: "ab".repeat(33) }), 0)).toThrow(/assetName/);
    for (const bad of ["0", "05", "-1", "1.5", ""]) expect(() => lockPartsForRow(row("x", BEN1, bad), 0)).toThrow(/positive integer/);
  });
  it("TOKEN_LOCK_LOVELACE covers the min-UTxO of the lock even with a 32-byte asset name (4310 lovelace/byte)", () => {
    const longName = { policyId: POLICY, assetName: "ab".repeat(32) };
    const parts = lockPartsForRow(row("x", BEN1, "1000", longName), 0);
    const out = parts[0] as unknown as OutputPart;
    const min = minCoin(out, { coinsPerUtxoSize: 4310 });
    expect(min).toBeLessThanOrEqual(TOKEN_LOCK_LOVELACE);
  });
});

describe("token rows: reservation value", () => {
  it("token row reserves the EXACT token amount plus the ADA buffer", () => {
    expect(reserveValue(t1)).toEqual({ lovelace: RESERVE_BUFFER, [UNIT]: 1000n });
  });
  it("ADA row still reserves amount + buffer (unchanged)", () => {
    expect(reserveValue(a1)).toEqual({ lovelace: 30_000_000n + RESERVE_BUFFER });
  });
  it("the buffer covers the lock min-UTxO, a fee and a change output", () => {
    expect(RESERVE_BUFFER).toBeGreaterThanOrEqual(TOKEN_LOCK_LOVELACE + 2_000_000n);
  });
});

describe("assertRowTx (the guards before signing)", () => {
  const reserved = ref(1, 0);
  const others = [ref(1, 1)];
  const lockOut = (value: Record<string, bigint>) => ({ address: VEST, value });
  const built = (over: { inputs?: { txHash: string; outputIndex: number }[]; outputs?: { address: string; value: Record<string, bigint> }[] } = {}) => ({
    inputs: over.inputs ?? [reserved],
    outputs: over.outputs ?? [lockOut({ lovelace: TOKEN_LOCK_LOVELACE, [UNIT]: 1000n }), { address: "addr_test1_change", value: { lovelace: 2_800_000n } }],
  });
  const check = (r: PlanRow, b: ReturnType<typeof built>) => assertRowTx({ row: r, built: b, reserved, othersReserved: others, vestingAddress: VEST });

  it("accepts a correct token lock", () => {
    expect(() => check(t1, built())).not.toThrow();
  });
  it("rejects a token lock with another quantity (short, over, or none)", () => {
    for (const q of [999n, 1001n]) expect(() => check(t1, built({ outputs: [lockOut({ lovelace: TOKEN_LOCK_LOVELACE, [UNIT]: q })] }))).toThrow(/lock holds/);
    expect(() => check(t1, built({ outputs: [lockOut({ lovelace: 30_000_000n })] }))).toThrow(/lock holds 0 of/);
  });
  it("rejects a lock that carries an asset the plan does not list", () => {
    expect(() => check(t1, built({ outputs: [lockOut({ lovelace: TOKEN_LOCK_LOVELACE, [UNIT]: 1000n, ["ee".repeat(28) + "01"]: 1n })] }))).toThrow(/does not list/);
  });
  it("rejects a token lock whose lovelace is not the min-UTxO floor the claim path assumes", () => {
    expect(() => check(t1, built({ outputs: [lockOut({ lovelace: 3_000_000n, [UNIT]: 1000n })] }))).toThrow(/token lock holds 3000000 lovelace/);
  });
  it("rejects zero or two lock outputs", () => {
    expect(() => check(t1, built({ outputs: [] }))).toThrow(/exactly one lock output, got 0/);
    const o = lockOut({ lovelace: TOKEN_LOCK_LOVELACE, [UNIT]: 500n });
    expect(() => check(t1, built({ outputs: [o, o] }))).toThrow(/exactly one lock output, got 2/);
  });
  it("rejects a tx that does not spend its own reservation, or spends another row's", () => {
    expect(() => check(t1, built({ inputs: [ref(9, 0)] }))).toThrow(/does not spend the row's reserved input/);
    expect(() => check(t1, built({ inputs: [reserved, others[0]] }))).toThrow(/another row's reserved input/);
  });
  it("ADA rows keep their original guard (lock lovelace == amount)", () => {
    const ok = built({ outputs: [lockOut({ lovelace: 30_000_000n })] });
    expect(() => check(a1, ok)).not.toThrow();
    expect(() => check(a1, built({ outputs: [lockOut({ lovelace: 29_000_000n })] }))).toThrow(/lock holds 29000000 lovelace, plan says 30000000/);
  });
});

describe("reconcileRow compares the quantity of the row's asset", () => {
  const OWN = "addr_test1_own";
  const T = "aa".repeat(32);
  const reader = (amounts: { unit: string; quantity: string }[] | undefined, extra: { address: string; plutusData?: string; amount?: { unit: string; quantity: string }[] }[] = []): ChainReader => ({
    async fetchUTxOs(h) {
      if (h !== T) return [];
      const outs = [{ address: VEST, plutusData: "d8799f", amount: amounts }, ...extra];
      return outs.map((output, i) => ({ input: { txHash: h, outputIndex: i }, output }));
    },
    async fetchAddressUTxOs() { return []; },
  });
  const entry = { reserved: ref(1, 0), attempts: [T], lastAttemptAt: 0 };
  const base = { entry, ownAddress: OWN, vestingAddress: VEST, now: 10, graceMs: 1000 };
  const tokenLock = (q: string) => [{ unit: "lovelace", quantity: "2000000" }, { unit: UNIT, quantity: q }];

  it("token row: confirmed only when the lock holds exactly the planned token quantity", async () => {
    const r = await reconcileRow({ ...base, chain: reader(tokenLock("1000")), expected: { unit: UNIT, quantity: 1000n } });
    expect(r).toEqual({ kind: "confirmed", evidence: { txHash: T, outputIndex: 0 } });
  });
  it("token row: a lock with a different quantity is UNKNOWN (never confirmed, never rebuilt)", async () => {
    const r = await reconcileRow({ ...base, chain: reader(tokenLock("999")), expected: { unit: UNIT, quantity: 1000n } });
    expect(r.kind).toBe("unknown");
    if (r.kind === "unknown") expect(r.reason).toMatch(/holding 999 of .*the plan says 1000/);
  });
  it("token row: a lock without the token at all is unknown even if it holds 1000+ ADA", async () => {
    const r = await reconcileRow({ ...base, chain: reader([{ unit: "lovelace", quantity: "50000000" }]), expected: { unit: UNIT, quantity: 1000n } });
    expect(r.kind).toBe("unknown");
  });
  it("is unknown (not confirmed) when the provider returns no amounts but a quantity is expected", async () => {
    const r = await reconcileRow({ ...base, chain: reader(undefined), expected: { unit: UNIT, quantity: 1000n } });
    expect(r.kind).toBe("unknown");
    if (r.kind === "unknown") expect(r.reason).toMatch(/unreadable/);
  });
  it("picks the lock output that matches when the tx has several outputs at the vesting address", async () => {
    const chain = reader(tokenLock("1"), [{ address: VEST, plutusData: "d8799f", amount: tokenLock("1000") }]);
    const r = await reconcileRow({ ...base, chain, expected: { unit: UNIT, quantity: 1000n } });
    expect(r).toEqual({ kind: "confirmed", evidence: { txHash: T, outputIndex: 1 } });
  });
  it("ADA row: compares lovelace", async () => {
    const ok = await reconcileRow({ ...base, chain: reader([{ unit: "lovelace", quantity: "30000000" }]), expected: { unit: "lovelace", quantity: 30_000_000n } });
    expect(ok.kind).toBe("confirmed");
    const bad = await reconcileRow({ ...base, chain: reader([{ unit: "lovelace", quantity: "29000000" }]), expected: { unit: "lovelace", quantity: 30_000_000n } });
    expect(bad.kind).toBe("unknown");
  });
  it("units compare case-insensitively (providers differ)", async () => {
    const r = await reconcileRow({ ...base, chain: reader([{ unit: UNIT.toUpperCase(), quantity: "1000" }]), expected: { unit: UNIT, quantity: 1000n } });
    expect(r.kind).toBe("confirmed");
  });
  it("without `expected` the old behaviour is unchanged (any lock output confirms)", async () => {
    const r = await reconcileRow({ ...base, chain: reader(undefined) });
    expect(r.kind).toBe("confirmed");
  });
});

describe("wallet preflight for fund-plan", () => {
  const utxo = (...amount: { unit: string; quantity: string }[]) => ({ output: { amount } });
  const ada = (n: bigint) => ({ unit: "lovelace", quantity: n.toString() });
  const tok = (n: bigint) => ({ unit: UNIT, quantity: n.toString() });

  it("passes when the wallet has the exact tokens and the ADA for buffers + slack", () => {
    const need = 2n * RESERVE_BUFFER + PREFLIGHT_SLACK_LOVELACE;
    expect(walletShortfalls([t1, t2], [utxo(ada(need), tok(1500n))])).toEqual([]);
  });
  it("sums tokens across rows and across wallet UTxOs", () => {
    expect(walletShortfalls([t1, t2], [utxo(ada(100_000_000n), tok(900n)), utxo(tok(600n))])).toEqual([]);
    const s = walletShortfalls([t1, t2], [utxo(ada(100_000_000n), tok(1499n))]);
    expect(s).toEqual([{ unit: UNIT, needed: 1500n, have: 1499n }]);
  });
  it("reports a token the wallet does not hold at all, with a readable message", () => {
    const s = walletShortfalls([t1], [utxo(ada(100_000_000n))]);
    expect(s).toEqual([{ unit: UNIT, needed: 1000n, have: 0n }]);
    expect(describeShortfalls(s)).toContain(`token ${UNIT}: the wallet has 0 but the plan needs 1000`);
  });
  it("mixed ADA + token plan: lovelace need = ADA amount + a buffer per row + slack", () => {
    const needAda = 30_000_000n + 3n * RESERVE_BUFFER + PREFLIGHT_SLACK_LOVELACE;
    expect(walletShortfalls([t1, t2, a1], [utxo(ada(needAda), tok(1500n))])).toEqual([]);
    const s = walletShortfalls([t1, t2, a1], [utxo(ada(needAda - 1n), tok(1500n))]);
    expect(s.map((x) => x.unit)).toEqual(["lovelace"]);
    expect(describeShortfalls(s)).toMatch(/ADA: the wallet has/);
  });
  it("matches units case-insensitively", () => {
    expect(walletShortfalls([t1], [utxo(ada(100_000_000n), { unit: UNIT.toUpperCase(), quantity: "1000" })])).toEqual([]);
  });
});

describe("make-demo-plan flags", () => {
  it("--asset: lowercases, accepts an empty name and the bare policy id", () => {
    expect(parseAssetFlag(`${POLICY.toUpperCase()}.${NAME.toUpperCase()}`)).toEqual({ policyId: POLICY, assetName: NAME });
    expect(parseAssetFlag(`${POLICY}.`)).toEqual({ policyId: POLICY, assetName: "" });
    expect(parseAssetFlag(POLICY)).toEqual({ policyId: POLICY, assetName: "" });
  });
  it("--asset: rejects short policy, non-hex, odd name digits and names over 32 bytes", () => {
    for (const bad of ["", "abc", `${"cd".repeat(27)}.${NAME}`, `${"zz".repeat(28)}.${NAME}`, `${POLICY}.abc`, `${POLICY}.${"ab".repeat(33)}`, `${POLICY}.xyz1`, `${POLICY}.${NAME}.${NAME}`]) {
      expect(() => parseAssetFlag(bad), bad).toThrow(/--asset/);
    }
  });
  it("--amounts for a token: positive integers in base units", () => {
    expect(parseAmountsFlag("1000, 500", "token")).toEqual(["1000", "500"]);
    for (const bad of ["0", "1.5", "-3", "", "10,", "a,b", "01"]) expect(() => parseAmountsFlag(bad, "token"), bad).toThrow(/--amounts/);
  });
  it("--amounts for ADA: lovelace with integer math, min-UTxO floor enforced", () => {
    expect(parseAmountsFlag("50,30", "ada")).toEqual(["50000000", "30000000"]);
    expect(parseAmountsFlag("2.5,0.123456", "ada", 0n)).toEqual(["2500000", "123456"]);
    expect(() => parseAmountsFlag("1", "ada")).toThrow(/min-UTxO/);
    expect(() => parseAmountsFlag("2.1234567", "ada")).toThrow(/--amounts/);
  });
});

describe("mixed ADA + token plan", () => {
  const plan = parsePlan({ schema: "vxfy.plan/1", network: "preprod", issuer: addressToCredential(LOCKER).hash, allocations: [t1, t2, a1] });
  it("parses (the plan schema already allows ADA and tokens in one plan)", () => {
    expect(plan.allocations.map((r) => unitOfRow(r))).toEqual([UNIT, UNIT, "lovelace"]);
  });
  it("every row builds lock parts and a datum of its own asset", () => {
    for (const r of plan.allocations) {
      expect(() => lockPartsForRow(r, 0)).not.toThrow();
      expect(rowToDatum(r).vesting[0].policyId).toBe(r.asset.policyId);
    }
  });
  it("the reservations sum per unit: tokens by amount, lovelace by buffers + ADA amounts", () => {
    const totals = new Map<string, bigint>();
    for (const r of plan.allocations) for (const [u, q] of Object.entries(reserveValue(r))) totals.set(u, (totals.get(u) ?? 0n) + q);
    expect(totals.get(UNIT)).toBe(1500n);
    expect(totals.get("lovelace")).toBe(3n * RESERVE_BUFFER + 30_000_000n);
  });
  it("MIN_UTXO_LOVELACE is the floor the token lock reuses", () => {
    expect(TOKEN_LOCK_LOVELACE).toBe(MIN_UTXO_LOVELACE);
  });
});
