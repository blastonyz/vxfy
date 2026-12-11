import { afterEach, describe, expect, it, vi } from "vitest";
import { ChainReadProvider } from "./chainProvider";
import { fakeChain, LOCK_ADDRESS, lockOutput, PLAN_HASH, PREPROD_PLAN_TEXT, TX_G01, TX_G02, wireTx } from "./chainFixtures";
import { parseAndHashPlan } from "./plan";
import { parseTxRefs, verifyFromRefsDetailed } from "./verifier";
import type { PlanRow } from "./types";

const { plan, hash } = parseAndHashPlan(PREPROD_PLAN_TEXT);
const [g01, g02] = plan.allocations;
const provider = (table: Parameters<typeof fakeChain>[0]) => new ChainReadProvider(plan, { lockAddress: LOCK_ADDRESS, fetchImpl: fakeChain(table) });
const verify = (p: ChainReadProvider, refs: string) => verifyFromRefsDetailed(plan, p, parseTxRefs(refs).refs);
const statuses = (r: Awaited<ReturnType<typeof verify>>) => r.reports.map((x) => `${x.rowId}:${x.status}`);
const REFS = `${TX_G01}#0,${TX_G02}#0`;
const good = { [TX_G01]: wireTx(TX_G01, [lockOutput(g01)]), [TX_G02]: wireTx(TX_G02, [lockOutput(g02)]) };

describe("evidence of the first preprod run", () => {
  it("the committed plan hashes to the plan hash that was funded", () => {
    expect(hash).toBe(PLAN_HASH);
  });
});

describe("ChainReadProvider + verifier", () => {
  it("confirmed: both grants match, with txHash#ix evidence", async () => {
    const r = await verify(provider(good), REFS);
    expect(statuses(r)).toEqual(["g01:confirmed", "g02:confirmed"]);
    expect(r.reports.map((x) => x.evidence)).toEqual([
      { txHash: TX_G01, outputIndex: 0 },
      { txHash: TX_G02, outputIndex: 0 },
    ]);
    expect(r.strays).toEqual([]);
  });

  it("missing: tx exists but only one grant is there -> the other is pending ('no funding output yet'), not confirmed", async () => {
    const r = await verify(provider({ [TX_G01]: good[TX_G01] }), TX_G01 + "#0");
    expect(statuses(r)).toEqual(["g01:confirmed", "g02:pending"]);
    expect(r.reports[1].reason).toMatch(/No funding output/);
  });

  const wrong = (name: string, mutate: (row: PlanRow) => PlanRow, reason: RegExp) =>
    it(`wrong ${name}: not confirmed, with a reason`, async () => {
      const table = { ...good, [TX_G02]: wireTx(TX_G02, [lockOutput(mutate(g02))]) };
      const r = await verify(provider(table), REFS);
      expect(statuses(r)).toEqual(["g01:confirmed", "g02:pending"]);
      expect(r.reports[1].reason).toMatch(reason);
      expect(r.strays).toHaveLength(1);
      expect(r.strays[0].evidence).toEqual({ txHash: TX_G02, outputIndex: 0 });
    });
  wrong("amount (datum total)", (r) => ({ ...r, amount: "29000000" }), /datum total differs/);
  wrong("calendar", (r) => ({ ...r, endTime: r.endTime - 60_000 }), /schedule dates differ/);
  wrong("asset", (r) => ({ ...r, asset: { policyId: "cd".repeat(28), assetName: "4d555344" } }), /asset differs/);
  wrong("recipient", (r) => ({ ...r, beneficiary: { kind: "key", hash: "11".repeat(28) } }), /beneficiary differs/);

  it("wrong quantity: datum says 30 ADA but the output holds more -> not confirmed", async () => {
    const table = { ...good, [TX_G02]: wireTx(TX_G02, [lockOutput(g02, { lovelace: "31000000" })]) };
    const r = await verify(provider(table), REFS);
    expect(r.reports[1].status).toBe("pending");
    expect(r.reports[1].reason).toMatch(/quantity differs/);
  });

  it("wrong lock address: not confirmed", async () => {
    const table = { ...good, [TX_G02]: wireTx(TX_G02, [lockOutput(g02, { address: "addr_test1qqsomewhereelse" })]) };
    const r = await verify(provider(table), REFS);
    expect(r.reports[1].status).toBe("pending");
    expect(r.reports[1].reason).toMatch(/lock address/);
  });

  it("undecodable datum is 'insufficient' (cannot tell), never 'confirmed' or 'missing'", async () => {
    const table = { ...good, [TX_G02]: wireTx(TX_G02, [lockOutput(g02, { inlineDatum: "d87980" })]) };
    const r = await verify(provider(table), REFS);
    expect(r.reports[1].status).toBe("insufficient");
  });

  it("duplicate evidence: the same output cited twice counts once", async () => {
    const r = await verify(provider(good), `${TX_G01}#0,${TX_G01}#0`);
    expect(statuses(r)).toEqual(["g01:confirmed", "g02:pending"]);
    expect(r.reports[0].evidence).toEqual({ txHash: TX_G01, outputIndex: 0 });
  });

  it("duplicate funding of one grant in another tx: the second output is a stray, the row is confirmed once", async () => {
    const dup = "ab".repeat(32);
    const table = { ...good, [dup]: wireTx(dup, [lockOutput(g01)]) };
    const r = await verify(provider(table), `${REFS},${dup}#0`);
    expect(statuses(r)).toEqual(["g01:confirmed", "g02:confirmed"]);
    expect(r.strays.map((s) => s.evidence.txHash)).toEqual([dup]);
    expect(r.strays[0].reason).toMatch(/duplicate/);
  });

  describe("provider down => unknown ('insufficient'), never 'missing'", () => {
    const allInsufficient = (r: Awaited<ReturnType<typeof verify>>) => expect(statuses(r)).toEqual(["g01:insufficient", "g02:insufficient"]);
    it("network error", async () => {
      const p = provider({ [TX_G01]: "throw", [TX_G02]: "throw" });
      allInsufficient(await verify(p, REFS));
      expect(p.lastError).toMatch(/unreachable/);
    });
    it("502 / 503 / 500 from the proxy", async () => {
      for (const code of [500, 502, 503]) {
        const p = provider({ [TX_G01]: code, [TX_G02]: code });
        allInsufficient(await verify(p, REFS));
        expect(p.lastError).toMatch(String(code));
      }
    });
    it("garbage answer", async () => {
      const p = provider({ [TX_G01]: "garbage", [TX_G02]: "garbage" });
      allInsufficient(await verify(p, REFS));
      expect(p.lastError).toMatch(/bad provider answer/);
    });
    it("answer for another tx hash is rejected", async () => {
      const p = provider({ [TX_G01]: wireTx(TX_G02, [lockOutput(g01)]), [TX_G02]: good[TX_G02] });
      expect(statuses(await verify(p, REFS))).toEqual(["g01:insufficient", "g02:confirmed"]);
    });
    it("one tx down: only the rows that depend on it are unknown, and a later success clears lastError", async () => {
      const p = provider({ [TX_G01]: good[TX_G01], [TX_G02]: 502 });
      const r = await verify(p, REFS);
      expect(r.reports[0].status).toBe("confirmed");
      expect(r.reports[1].status).toBe("insufficient");
      expect(p.lastError).toMatch(/502/);
      expect(await p.getTxOutputs(TX_G01)).not.toBeNull();
      expect(p.lastError).toBeNull();
    });
  });

  it("404 (tx not in a block yet) is also unresolved, not 'missing'", async () => {
    const r = await verify(provider({}), REFS);
    expect(statuses(r)).toEqual(["g01:insufficient", "g02:insufficient"]);
  });

  it("only talks to the same-origin proxy and never sends a key", async () => {
    const f = vi.fn(fakeChain(good));
    const p = new ChainReadProvider(plan, { lockAddress: LOCK_ADDRESS, fetchImpl: f as unknown as typeof fetch });
    await p.getTxOutputs(TX_G01.toUpperCase());
    expect(f).toHaveBeenCalledTimes(1);
    expect(f.mock.calls[0][0]).toBe(`/api/chain/tx/${TX_G01}`);
    expect(JSON.stringify(f.mock.calls[0][1] ?? {})).not.toMatch(/key|project_id/i);
  });

  it("invalid hash never reaches the network", async () => {
    const f = vi.fn();
    const p = new ChainReadProvider(plan, { lockAddress: LOCK_ADDRESS, fetchImpl: f as unknown as typeof fetch });
    expect(await p.getTxOutputs("../x")).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });

  it("requires the lock address", () => {
    expect(() => new ChainReadProvider(plan, { lockAddress: "" })).toThrow(/NEXT_PUBLIC_LOCK_ADDRESS/);
  });
});

describe("createProvider wiring", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });
  it('NEXT_PUBLIC_PROVIDER="blockfrost" builds the chain provider (and refuses to without a lock address)', async () => {
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_PROVIDER", "blockfrost");
    vi.stubEnv("NEXT_PUBLIC_LOCK_ADDRESS", "");
    const { createProvider } = await import("./provider");
    expect(() => createProvider(plan)).toThrow(/NEXT_PUBLIC_LOCK_ADDRESS/);
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_LOCK_ADDRESS", LOCK_ADDRESS);
    const m = await import("./provider");
    const p = m.createProvider(plan, { publicView: true });
    expect(p.kind).toBe("blockfrost");
    expect(p.lockAddress).toBe(LOCK_ADDRESS);
  });
  it("default stays mock", async () => {
    vi.resetModules();
    const { createProvider } = await import("./provider");
    expect(createProvider(plan).kind).toBe("mock");
  });
});
