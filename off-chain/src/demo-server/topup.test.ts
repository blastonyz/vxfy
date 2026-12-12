import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDemoHandler, type Res } from "./server.js";
import type { JobView } from "./jobs.js";
import type { ClaimResult, FlowPorts, FundRowResult, ReceiptResult, TopupOutput } from "./ports.js";
import { makeRedactor } from "./redact.js";
import { DemoState } from "./state.js";
import { FUNDER_KEEP, TOPUP_AMOUNT, TOPUP_THRESHOLD, type TopupResult } from "./topup.js";

const FUNDER = "addr_test1qpqfwec80qr2gtpymtaue8c9rgw39sy6xcm70znjma2hmwazw5cu08ns697d7lm4ue98lew8ypcttgt65stuadrzwjtqxp0qvy";
const B1 = "addr_test1qqdtt3jenaa2qwvz4n8kesfmfrzy5juklz47h6dcmqttvxgsg520apnvl45qgdru9q6p408ychg8szz7z3eq8qtknk2sy848c4";
const B2 = "addr_test1qpcvjpf5q77pn4vltmxhst3hfrhch6mmarprvvxh0dm5e4ajweljede7y4cnm77jj32jq5828q79d03a28cw9mxsa0sq4lktqm";
const HDR = { host: "127.0.0.1:8787", "content-type": "application/json" };
const TXA = "aa".repeat(32);

/** Balances are mutable so a "confirmed" top-up is visible to the next wallets() call, like on chain. */
class TopupPorts implements FlowPorts {
  readonly network = "preprod" as const;
  readonly addresses = { funder: FUNDER, b1: B1, b2: B2 };
  bal: Record<"funder" | "b1" | "b2", bigint> = { funder: 285_000_000n, b1: 0n, b2: 0n };
  built: { outputs: TopupOutput[]; txHash: string }[] = [];
  awaited: string[] = [];
  /** "land": the tx confirms. "stall": it is built and recorded, then never confirms (throws). */
  mode: "land" | "stall" = "land";
  awaitFails = false;
  async wallets() {
    const w = (address: string, l: bigint) => ({ address, lovelace: l.toString(), tokens: [] });
    return { funder: w(FUNDER, this.bal.funder), b1: w(B1, this.bal.b1), b2: w(B2, this.bal.b2) };
  }
  async topup(a: Parameters<FlowPorts["topup"]>[0]) {
    const txHash = (this.built.length === 0 ? TXA : "bb".repeat(32));
    this.built.push({ outputs: a.outputs, txHash });
    a.onBuilt(txHash);
    if (this.mode === "stall") throw new Error(`tx ${txHash} was not confirmed in time`);
    this.land(a.outputs);
    return { txHash };
  }
  land(outputs: TopupOutput[]) {
    for (const o of outputs) {
      this.bal[o.who] += o.lovelace;
      this.bal.funder -= o.lovelace;
    }
  }
  async awaitTopup(a: Parameters<FlowPorts["awaitTopup"]>[0]) {
    this.awaited.push(a.txHash);
    if (this.awaitFails) throw new Error(`tx ${a.txHash} was not confirmed in time`);
    const b = this.built.find((x) => x.txHash === a.txHash);
    if (b) this.land(b.outputs); // it landed while we were away
  }
  async fund(): Promise<FundRowResult[]> { return []; }
  async mintReceipt(): Promise<ReceiptResult> { throw new Error("n/a"); }
  async claim(): Promise<ClaimResult> { throw new Error("n/a"); }
}

let dir: string;
let ports: TopupPorts;
let h: ReturnType<typeof createDemoHandler>;
const seen: string[] = [];

const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = HDR): Promise<Res> => {
  const r = await h.handle({ method, path, headers, body: body === undefined ? "" : JSON.stringify(body) });
  seen.push(r.text ?? JSON.stringify(r.json));
  return r;
};
const runTopup = async (): Promise<JobView> => {
  const r = await call("POST", "/api/demo/topup", {});
  expect(r.status).toBe(202);
  await h.jobs.idle();
  const id = (r.json as { id: string }).id;
  return (await call("GET", `/api/demo/jobs/${id}`)).json as JobView;
};
const ledger = () => JSON.parse(readFileSync(join(dir, "topup.json"), "utf8")) as { attempts: { txHash: string; state: string; outputs: unknown[] }[] };

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "demo-topup-"));
  ports = new TopupPorts();
  h = createDemoHandler({ ports, state: new DemoState(dir), redact: makeRedactor([]), now: () => 1_800_000_000_000 });
  seen.length = 0;
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("POST /api/demo/topup", () => {
  it("pays 15 ADA to each wallet under 10 ADA, in ONE tx with two outputs", async () => {
    const j = await runTopup();
    expect(j.state).toBe("done");
    const res = j.result as TopupResult;
    expect(res.sent.map((s) => [s.wallet, s.lovelace])).toEqual([["b1", "15000000"], ["b2", "15000000"]]);
    expect(new Set(res.sent.map((s) => s.txHash)).size).toBe(1);
    expect(ports.built).toHaveLength(1);
    expect(ports.built[0].outputs.map((o) => o.who)).toEqual(["b1", "b2"]);
    expect(ledger().attempts).toEqual([expect.objectContaining({ txHash: TXA, state: "confirmed" })]);
  });

  it("only pays the wallet that is under the threshold", async () => {
    ports.bal.b1 = 12_000_000n;
    const j = await runTopup();
    const res = j.result as TopupResult;
    expect(res.sent.map((s) => s.wallet)).toEqual(["b2"]);
    expect(res.skipped).toEqual([{ wallet: "b1", lovelace: "12000000", reason: expect.stringContaining("already holds") }]);
    expect(ports.built[0].outputs).toEqual([{ who: "b2", lovelace: TOPUP_AMOUNT }]);
  });

  it("threshold is exact: 10 ADA is enough, 9.999999 is not", async () => {
    ports.bal.b1 = TOPUP_THRESHOLD;
    ports.bal.b2 = TOPUP_THRESHOLD - 1n;
    const res = (await runTopup()).result as TopupResult;
    expect(res.sent.map((s) => s.wallet)).toEqual(["b2"]);
  });

  it("sends nothing when both wallets already hold enough, and builds no tx", async () => {
    ports.bal.b1 = 50_000_000n;
    ports.bal.b2 = 10_000_000n;
    const j = await runTopup();
    expect(j.state).toBe("done");
    expect((j.result as TopupResult).sent).toEqual([]);
    expect(ports.built).toHaveLength(0);
  });

  it("running it twice never sends twice (balances are re-read)", async () => {
    await runTopup();
    const second = await runTopup();
    expect((second.result as TopupResult).sent).toEqual([]);
    expect(ports.built).toHaveLength(1);
    expect(ports.bal.b1).toBe(15_000_000n);
    expect(ports.bal.b2).toBe(15_000_000n);
  });

  it("fails clearly, sending nothing, when the funder would drop under its floor", async () => {
    ports.bal.funder = FUNDER_KEEP + 29_999_999n; // 2 x 15 ADA = 30 ADA needed
    const j = await runTopup();
    expect(j.state).toBe("error");
    expect(j.error).toMatch(/funder wallet holds/);
    expect(j.error).toMatch(/Nothing was sent/);
    expect(ports.built).toHaveLength(0);
    // exactly at the floor is allowed
    ports.bal.funder = FUNDER_KEEP + 30_000_000n;
    expect((await runTopup()).state).toBe("done");
  });

  it("records the attempt BEFORE it can confirm: a stalled tx is pending on disk and the next run does not send another", async () => {
    ports.mode = "stall";
    const first = await runTopup();
    expect(first.state).toBe("error");
    expect(ledger().attempts).toEqual([expect.objectContaining({ txHash: TXA, state: "pending" })]);
    // the tx never shows up: the next run waits for it and refuses to build a second one
    ports.awaitFails = true;
    const second = await runTopup();
    expect(second.state).toBe("error");
    expect(second.error).toMatch(/no second one is sent/);
    expect(second.error).toContain(TXA);
    expect(ports.built).toHaveLength(1);
    expect(ledger().attempts[0].state).toBe("pending");
  });

  it("a pending attempt that did land is adopted: confirmed, nothing sent again", async () => {
    ports.mode = "stall";
    await runTopup(); // built + recorded, then "timed out"
    ports.mode = "land";
    ports.awaitFails = false; // it landed after all: awaitTopup now succeeds and the balances show it
    const j = await runTopup();
    expect(j.state).toBe("done");
    expect(ports.built).toHaveLength(1);
    expect((j.result as TopupResult).sent).toEqual([]);
    expect(ledger().attempts[0].state).toBe("confirmed");
    expect(ports.bal.b1).toBe(15_000_000n);
  });

  it("two simultaneous requests share one job", async () => {
    const a = await call("POST", "/api/demo/topup", {});
    const b = await call("POST", "/api/demo/topup", {});
    expect((a.json as { id: string }).id).toBe((b.json as { id: string }).id);
    await h.jobs.idle();
    expect(ports.built).toHaveLength(1);
  });

  it("rejects non-JSON POSTs and foreign hosts like every other endpoint", async () => {
    expect((await call("POST", "/api/demo/topup", {}, { host: "127.0.0.1:8787", "content-type": "text/plain" })).status).toBe(415);
    expect((await call("POST", "/api/demo/topup", {}, { host: "evil.example", "content-type": "application/json" })).status).toBe(403);
    expect(ports.built).toHaveLength(0);
  });

  it("destinations are fixed to b1/b2: a body cannot add recipients", async () => {
    const r = await call("POST", "/api/demo/topup", { outputs: [{ who: "funder", lovelace: "999999999999" }], to: "addr_test1qz6lg9hlsvxql266yq6ldf4tj64yp9kk7kupvjaty607p9cf3ad3q7z88u530qq90yqyjdh6y9x0ascnzy9ctt5kld4qvlrcfj" });
    expect(r.status).toBe(202);
    await h.jobs.idle();
    expect(ports.built[0].outputs.map((o) => o.who)).toEqual(["b1", "b2"]);
    expect(ports.built[0].outputs.every((o) => o.lovelace === TOPUP_AMOUNT)).toBe(true);
  });
});
