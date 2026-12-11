import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MockProvider, mockFundTxHash } from "./mockProvider";
import { parsePlan, planHash } from "./plan";
import { findStrays, verifyFromRefs, verifyPlan } from "./verifier";
import type { Plan } from "./types";
import demo from "../public/demo-plan.json";

function fakeWindow() {
  const store = new Map<string, string>();
  return {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
  };
}

const plan: Plan = parsePlan(demo);

async function reports(p: MockProvider) {
  const recs = await p.getFundingRecords();
  const outputs = [];
  const inflight: Record<string, string> = {};
  for (const r of recs) {
    if (r.status === "pending") inflight[r.rowId] = r.txHash;
    else outputs.push(...((await p.getTxOutputs(r.txHash)) ?? []));
  }
  return verifyPlan(plan, outputs, { lockAddress: p.lockAddress, complete: true, inflight });
}

describe("MockProvider (demo plan)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("window", fakeWindow());
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("starts with 2 confirmed + 1 never funded", async () => {
    const r = await reports(new MockProvider(plan));
    expect(r.map((x) => x.status)).toEqual(["confirmed", "confirmed", "pending"]);
  });

  it("funds only the pending row, survives a reload, never duplicates", async () => {
    const a = new MockProvider(plan);
    const row3 = plan.allocations[2];
    const first = await a.submitFunding(row3);
    const again = await a.submitFunding(row3); // double click
    expect(again.txHash).toBe(first.txHash);
    expect((await a.getFundingRecords()).length).toBe(3);

    // "reload": new provider instance, same storage
    const b = new MockProvider(plan);
    const mid = await reports(b);
    expect(mid[2]).toMatchObject({ status: "pending", substatus: "tx_submitted" });
    expect((await b.submitFunding(row3)).txHash).toBe(first.txHash);
    expect((await b.getFundingRecords()).length).toBe(3);

    vi.advanceTimersByTime(5000);
    const done = await reports(new MockProvider(plan));
    expect(done.every((x) => x.status === "confirmed")).toBe(true);
  });

  it("withdrawal: pending -> confirmed, never above what vested", async () => {
    const p = new MockProvider(plan);
    const row = plan.allocations[0];
    const mid = row.startTime + (row.endTime - row.startTime) / 2;
    await expect(p.submitWithdrawal(row, 600_000_000n, mid)).rejects.toThrow(/exceeds/);
    await p.submitWithdrawal(row, 100_000_000n, mid);
    expect((await p.getVestingPosition(row)).pending?.amount).toBe(100_000_000n);
    await expect(p.submitWithdrawal(row, 1n, mid)).rejects.toThrow(/pending/);
    vi.advanceTimersByTime(5000);
    const pos = await p.getVestingPosition(row);
    expect(pos.pending).toBeUndefined();
    expect(pos.withdrawn).toBe(100_000_000n);
  });

  it("public view reads no local state and shows the never-funded row as pending", async () => {
    const h = planHash(plan);
    const refs = plan.allocations.slice(0, 2).map((r) => ({ txHash: mockFundTxHash(h, r.id), outputIndex: 0 }));
    const r = await verifyFromRefs(plan, new MockProvider(plan, { publicView: true }), refs);
    expect(r.map((x) => x.status)).toEqual(["confirmed", "confirmed", "pending"]);
    expect((globalThis as unknown as { window: ReturnType<typeof fakeWindow> }).window.localStorage.getItem("vxfy.mock.v1")).toBeNull();
  });
});

describe("MockProvider wrong-schedule scenario (demo v2)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("window", fakeWindow());
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  async function outputsOf(p: MockProvider) {
    const outputs = [];
    for (const r of await p.getFundingRecords()) outputs.push(...((await p.getTxOutputs(r.txHash)) ?? []));
    return outputs;
  }

  it("the last grant is funded with another calendar: row pending with a reason, stray flagged with its recovery date", async () => {
    const p = new MockProvider(plan, { scenario: "wrong-schedule" });
    const outputs = await outputsOf(p);
    const rep = verifyPlan(plan, outputs, { lockAddress: p.lockAddress, complete: true });
    const last = plan.allocations[plan.allocations.length - 1];
    expect(rep.map((r) => r.status)).toEqual(["confirmed", "confirmed", "pending"]);
    expect(rep[2].reason).toContain("schedule dates differ");
    const strays = findStrays(plan, outputs, p.lockAddress);
    expect(strays).toHaveLength(1);
    expect(strays[0].rowId).toBe(last.id);
    expect(strays[0].recoveryTime).toBe(last.recoveryTime);
  });

  it("funding the correct grant confirms the row once (no duplicate) and the wrong lock stays stray", async () => {
    const p = new MockProvider(plan, { scenario: "wrong-schedule" });
    const last = plan.allocations[plan.allocations.length - 1];
    const a = await p.submitFunding(last);
    const b = await p.submitFunding(last);
    expect(b.txHash).toBe(a.txHash);
    vi.advanceTimersByTime(5000);
    const outputs = await outputsOf(p);
    const rep = verifyPlan(plan, outputs, { lockAddress: p.lockAddress, complete: true });
    expect(rep.map((r) => r.status)).toEqual(["confirmed", "confirmed", "confirmed"]);
    expect(outputs).toHaveLength(plan.allocations.length + 1);
    expect(findStrays(plan, outputs, p.lockAddress)).toHaveLength(1);
  });
});
