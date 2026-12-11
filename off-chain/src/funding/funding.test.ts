import { vestingScriptAddress } from "@contracts-library/meshjs";
import { describe, expect, it } from "vitest";
import { addressToCredential } from "../plan/address.js";
import { parsePlan } from "../plan/plan.js";
import type { PlanRow } from "../plan/types.js";
import { FundingLedger, MemoryStore } from "./ledger.js";
import { lockPartsForRow, rowToDatum } from "./mapping.js";
import { reconcileRow, type ChainReader } from "./reconcile.js";

const LOCKER = "addr_test1qpqfwec80qr2gtpymtaue8c9rgw39sy6xcm70znjma2hmwazw5cu08ns697d7lm4ue98lew8ypcttgt65stuadrzwjtqxp0qvy";
const BEN1 = "addr_test1qqdtt3jenaa2qwvz4n8kesfmfrzy5juklz47h6dcmqttvxgsg520apnvl45qgdru9q6p408ychg8szz7z3eq8qtknk2sy848c4";
const BEN2 = "addr_test1qpcvjpf5q77pn4vltmxhst3hfrhch6mmarprvvxh0dm5e4ajweljede7y4cnm77jj32jq5828q79d03a28cw9mxsa0sq4lktqm";
const ADA = { policyId: "", assetName: "" };
const row = (id: string, ben: string, amount: string, over: Partial<PlanRow> = {}): PlanRow => ({
  id, beneficiary: addressToCredential(ben), locker: addressToCredential(LOCKER), asset: ADA, amount,
  startTime: 1_000, endTime: 2_000, recoveryTime: 3_000, ...over,
});
const plan = parsePlan({
  schema: "vxfy.plan/1", network: "preprod", issuer: addressToCredential(LOCKER).hash,
  allocations: [row("g01", BEN1, "50000000"), row("g02", BEN2, "30000000")],
});
const PH = "ab".repeat(32);
const ref = (n: number, i = 0) => ({ txHash: String(n).repeat(64), outputIndex: i });

describe("mapping", () => {
  it("maps a row to the vesting datum (ADA = empty policy and name)", () => {
    const d = rowToDatum(plan.allocations[0]);
    expect(d.vesting).toEqual([{ policyId: "", assetName: "", total: 50_000_000n }]);
    expect(d.beneficiary).toEqual(addressToCredential(BEN1));
    expect(d.locker).toEqual(addressToCredential(LOCKER));
    expect([d.startTime, d.endTime, d.recoveryTime]).toEqual([1000, 2000, 3000]);
  });
  it("lock parts send the full amount to the vesting script address with an inline datum", () => {
    const parts = lockPartsForRow(plan.allocations[0], 0);
    expect(parts.length).toBeGreaterThan(0);
    const json = JSON.stringify(parts, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
    expect(json).toContain(vestingScriptAddress(0));
    expect(json).toContain("50000000");
  });
  it("rejects ADA below the min-UTxO floor and bad calendars before any signature", () => {
    expect(() => lockPartsForRow(row("x", BEN1, "1000000"), 0)).toThrow(/at least/);
    expect(() => lockPartsForRow(row("x", BEN1, "5000000", { endTime: 500 }), 0)).toThrow(/calendar/);
  });
});

describe("FundingLedger", () => {
  const ids = ["g01", "g02"];
  it("refuses a ledger that belongs to another plan", () => {
    const s = new MemoryStore();
    FundingLedger.open(s, PH, ids);
    expect(() => FundingLedger.open(s, "cd".repeat(32), ids)).toThrow(/Never reuse/);
  });
  it("one input serves one row; reserving twice for different rows throws", () => {
    const l = FundingLedger.open(new MemoryStore(), PH, ids);
    l.reserve("g01", ref(1, 0));
    expect(() => l.reserve("g02", ref(1, 0))).toThrow(/already reserved/);
    l.reserve("g02", ref(1, 1));
    expect(l.rowsWithoutReservation()).toEqual([]);
  });
  it("requires a reservation before an attempt, and persists the hash (survives reload)", () => {
    const s = new MemoryStore();
    const l = FundingLedger.open(s, PH, ids);
    expect(() => l.recordAttempt("g01", "aa".repeat(32), 1)).toThrow(/reserve first/);
    l.reserve("g01", ref(1, 0));
    l.recordAttempt("g01", "aa".repeat(32), 5);
    const reopened = FundingLedger.open(s, PH, ids); // "page reload"
    expect(reopened.entry("g01").attempts).toEqual(["aa".repeat(32)]);
    expect(reopened.entry("g01").lastAttemptAt).toBe(5);
  });
  it("a row with attempts keeps its reserved input, and lists the OTHER rows' inputs", () => {
    const l = FundingLedger.open(new MemoryStore(), PH, ids);
    l.reserve("g01", ref(1, 0)); l.reserve("g02", ref(1, 1));
    l.recordAttempt("g01", "aa".repeat(32), 1);
    expect(() => l.reserve("g01", ref(2, 0))).toThrow(/cannot change/);
    expect(l.othersReserved("g01")).toEqual([ref(1, 1)]);
  });
});

describe("reconcileRow", () => {
  const VEST = vestingScriptAddress(0);
  const OWN = "addr_test1_own";
  const reader = (o: { tx?: Record<string, { address: string; plutusData?: string; i?: number }[]>; own?: { txHash: string; outputIndex: number }[]; failTx?: boolean; failOwn?: boolean }): ChainReader => ({
    async fetchUTxOs(h) {
      if (o.failTx) throw new Error("boom");
      return (o.tx?.[h] ?? []).map((x, k) => ({ input: { txHash: h, outputIndex: x.i ?? k }, output: { address: x.address, plutusData: x.plutusData } }));
    },
    async fetchAddressUTxOs() {
      if (o.failOwn) throw new Error("down");
      return (o.own ?? []).map((input) => ({ input }));
    },
  });
  const T = "aa".repeat(32);
  const entry = (last = 0) => ({ reserved: ref(1, 0), attempts: [T], lastAttemptAt: last });
  const base = { ownAddress: OWN, vestingAddress: VEST, graceMs: 1000 };

  it("unfunded when there are no attempts", async () => {
    expect(await reconcileRow({ ...base, entry: { attempts: [] }, chain: reader({}), now: 0 })).toEqual({ kind: "unfunded" });
  });
  it("confirmed with txHash#ix evidence when the lock output is on chain", async () => {
    const chain = reader({ tx: { [T]: [{ address: OWN }, { address: VEST, plutusData: "d8799f" }] } });
    expect(await reconcileRow({ ...base, entry: entry(), chain, now: 10 })).toEqual({ kind: "confirmed", evidence: { txHash: T, outputIndex: 1 } });
  });
  it("pending inside the grace window, even if the input looks unspent", async () => {
    const chain = reader({ own: [ref(1, 0)] });
    expect((await reconcileRow({ ...base, entry: entry(100), chain, now: 500 })).kind).toBe("pending");
  });
  it("retry only after the grace period AND with the reserved input still unspent", async () => {
    const chain = reader({ own: [ref(1, 0)] });
    expect((await reconcileRow({ ...base, entry: entry(0), chain, now: 5000 })).kind).toBe("retry");
  });
  it("unknown (never rebuild) when the reserved input vanished but no lock is visible", async () => {
    expect((await reconcileRow({ ...base, entry: entry(0), chain: reader({ own: [] }), now: 5000 })).kind).toBe("unknown");
  });
  it("a provider error is never read as 'not found'", async () => {
    const r = await reconcileRow({ ...base, entry: entry(0), chain: reader({ failTx: true, failOwn: true }), now: 5000 });
    expect(r.kind).toBe("unknown");
  });
  it("unknown when the attempt is on chain without a lock output", async () => {
    const chain = reader({ tx: { [T]: [{ address: OWN }] } });
    expect((await reconcileRow({ ...base, entry: entry(), chain, now: 5000 })).kind).toBe("unknown");
  });
  it("any earlier attempt that landed wins over later ones", async () => {
    const T2 = "bb".repeat(32);
    const chain = reader({ tx: { [T]: [{ address: VEST, plutusData: "d8799f" }] } });
    const r = await reconcileRow({ ...base, entry: { reserved: ref(1, 0), attempts: [T, T2], lastAttemptAt: 0 }, chain, now: 5000 });
    expect(r).toEqual({ kind: "confirmed", evidence: { txHash: T, outputIndex: 0 } });
  });
});
