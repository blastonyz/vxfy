import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addressToCredential } from "../plan/address.js";
import { parseAndHashPlan } from "../plan/plan.js";
import { readMnemonicFile } from "./config.js";
import { createDemoHandler, createDemoServer, type Res } from "./server.js";
import { JobManager, type JobView } from "./jobs.js";
import { TUSDM } from "./plan-builder.js";
import type { ClaimResult, FlowPorts, FundRowResult, ReceiptResult } from "./ports.js";
import { makeRedactor, mnemonicSecrets } from "./redact.js";
import { DemoState } from "./state.js";

const FUNDER = "addr_test1qpqfwec80qr2gtpymtaue8c9rgw39sy6xcm70znjma2hmwazw5cu08ns697d7lm4ue98lew8ypcttgt65stuadrzwjtqxp0qvy";
const B1 = "addr_test1qqdtt3jenaa2qwvz4n8kesfmfrzy5juklz47h6dcmqttvxgsg520apnvl45qgdru9q6p408ychg8szz7z3eq8qtknk2sy848c4";
const B2 = "addr_test1qpcvjpf5q77pn4vltmxhst3hfrhch6mmarprvvxh0dm5e4ajweljede7y4cnm77jj32jq5828q79d03a28cw9mxsa0sq4lktqm";
const OUTSIDER = "addr_test1qzqp4wezg6e09me7k2s5e4ydads33h2rqwkxk7u3flqvfqjuyzyqfn0ysl0nmsdwypmxpz24dutv73rkdl49rsd3k7ss6406wl";
const MNEMONIC = "alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima";
const API_KEY = "dmtr_secret_api_key_0123456789";
const POLICY = "ab".repeat(28);
const TX1 = "11".repeat(32);
const TX2 = "22".repeat(32);
const HDR = { host: "127.0.0.1:8787", "content-type": "application/json" };

class FakePorts implements FlowPorts {
  readonly network = "preprod" as const;
  readonly addresses = { funder: FUNDER, b1: B1, b2: B2 };
  calls = { fund: 0, receipt: 0, claim: 0 };
  gate: Promise<void> = Promise.resolve();
  failWith: string | null = null;
  claimOrder: string[] = [];
  async wallets() {
    if (this.failWith) throw new Error(this.failWith);
    const w = (address: string) => ({ address, lovelace: "100000000", tokens: [] });
    return { funder: w(FUNDER), b1: w(B1), b2: w(B2) };
  }
  async fund(a: Parameters<FlowPorts["fund"]>[0]): Promise<FundRowResult[]> {
    this.calls.fund++;
    a.log("funding (fake)");
    await this.gate;
    if (this.failWith) throw new Error(this.failWith);
    return a.plan.allocations.map((r, i) => ({ id: r.id, state: "confirmed", txHash: i === 0 ? TX1 : TX2, outputIndex: 0 }));
  }
  async mintReceipt(a: Parameters<FlowPorts["mintReceipt"]>[0]): Promise<ReceiptResult> {
    this.calls.receipt++;
    await this.gate;
    return { policyId: POLICY, txHash: TX1, outputIndex: 1 };
  }
  async topup(): Promise<{ txHash: string }> {
    throw new Error("topup is covered in topup.test.ts");
  }
  async awaitTopup(): Promise<void> {}
  async claim(a: Parameters<FlowPorts["claim"]>[0]): Promise<ClaimResult> {
    this.calls.claim++;
    this.claimOrder.push(`start:${a.rowId}`);
    await this.gate;
    this.claimOrder.push(`end:${a.rowId}`);
    return { txHash: TX2, amount: { lovelace: "1000000" } };
  }
}

let dir: string;
let ports: FakePorts;
let h: ReturnType<typeof createDemoHandler>;
let nowMs: number;
const redact = makeRedactor([...mnemonicSecrets(MNEMONIC.split(" ")), API_KEY]);
const seen: string[] = []; // every body that left the server

const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = HDR): Promise<Res> => {
  const r = await h.handle({ method, path, headers, body: body === undefined ? "" : typeof body === "string" ? body : JSON.stringify(body) });
  seen.push(r.text ?? JSON.stringify(r.json));
  return r;
};
const job = async (r: Res): Promise<JobView> => {
  await h.jobs.idle();
  const id = (r.json as { id: string }).id;
  const g = await call("GET", `/api/demo/jobs/${id}`);
  return g.json as JobView;
};

const goodRows = [
  { beneficiary: "b1", unit: "ada", amount: "40", endsAfterMin: 1 },
  { beneficiary: "b2", unit: "ada", amount: "30", endsAfterMin: 2 },
];
const goodPlanBody = { rows: goodRows, startInMin: 5, recoveryAfterMin: 20 };
const makePlan = async (body: unknown = goodPlanBody) => {
  const r = await call("POST", "/api/demo/plan", body);
  expect(r.status).toBe(200);
  return (r.json as { hash: string; plan: ReturnType<typeof parseAndHashPlan>["plan"] }).hash;
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "demo-state-"));
  ports = new FakePorts();
  nowMs = 1_800_000_000_000;
  h = createDemoHandler({ ports, state: new DemoState(dir), redact, now: () => nowMs });
  seen.length = 0;
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("plan", () => {
  it("builds a valid plan: hash recomputes from the stored file, issuer/locker = funder, b1/b2 resolved", async () => {
    const r = await call("POST", "/api/demo/plan", goodPlanBody);
    expect(r.status).toBe(200);
    const { hash, plan, canonical } = r.json as { hash: string; plan: { issuer: string; allocations: { id: string; beneficiary: { hash: string }; locker: { hash: string }; amount: string; startTime: number; endTime: number; recoveryTime: number; asset: { policyId: string } }[] }; canonical: string };
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(typeof canonical).toBe("string");
    expect(plan.issuer).toBe(addressToCredential(FUNDER).hash);
    const [g1, g2] = plan.allocations;
    expect(g1.id).toBe("g01");
    expect(g1.beneficiary.hash).toBe(addressToCredential(B1).hash);
    expect(g2.beneficiary.hash).toBe(addressToCredential(B2).hash);
    expect(g1.locker.hash).toBe(plan.issuer);
    expect(g1.amount).toBe("40000000");
    expect(g1.startTime).toBe(nowMs + 5 * 60_000);
    expect(g1.endTime).toBe(g1.startTime + 60_000);
    expect(g2.endTime).toBe(g2.startTime + 120_000);
    expect(g1.recoveryTime).toBe(g1.endTime + 20 * 60_000);
    // the public verifier recomputes the hash from exactly this file
    const file = await call("GET", `/api/demo/plans/${hash}.json`);
    expect(parseAndHashPlan(file.text!).hash).toBe(hash);
    // same request at the same instant = same plan (idempotent)
    expect(await makePlan()).toBe(hash);
  });

  it("tUSDM rows carry the token policy + asset name in base units", async () => {
    const hash = await makePlan({ rows: [{ beneficiary: "b1", unit: "tusdm", amount: "3000000", endsAfterMin: 1 }], startInMin: 1, recoveryAfterMin: 5 });
    const file = await call("GET", `/api/demo/plans/${hash}.json`);
    const { plan } = parseAndHashPlan(file.text!);
    expect(plan.allocations[0].asset).toEqual(TUSDM);
    expect(plan.allocations[0].amount).toBe("3000000");
  });

  it.each([
    ["no rows", { rows: [], startInMin: 1, recoveryAfterMin: 5 }],
    ["bad unit", { rows: [{ beneficiary: "b1", unit: "btc", amount: "5", endsAfterMin: 1 }], startInMin: 1, recoveryAfterMin: 5 }],
    ["below the 2 ADA floor", { rows: [{ beneficiary: "b1", unit: "ada", amount: "1", endsAfterMin: 1 }], startInMin: 1, recoveryAfterMin: 5 }],
    ["token amount with decimals", { rows: [{ beneficiary: "b1", unit: "tusdm", amount: "1.5", endsAfterMin: 1 }], startInMin: 1, recoveryAfterMin: 5 }],
    ["mainnet / garbage beneficiary", { rows: [{ beneficiary: "addr1qxnotreal", unit: "ada", amount: "5", endsAfterMin: 1 }], startInMin: 1, recoveryAfterMin: 5 }],
    ["duplicate row ids", { rows: [{ id: "x", beneficiary: "b1", unit: "ada", amount: "5", endsAfterMin: 1 }, { id: "x", beneficiary: "b2", unit: "ada", amount: "5", endsAfterMin: 1 }], startInMin: 1, recoveryAfterMin: 5 }],
    ["zero duration", { rows: [{ beneficiary: "b1", unit: "ada", amount: "5", endsAfterMin: 0 }], startInMin: 1, recoveryAfterMin: 5 }],
    ["zero recovery", { rows: [{ beneficiary: "b1", unit: "ada", amount: "5", endsAfterMin: 1 }], startInMin: 1, recoveryAfterMin: 0 }],
    ["negative start", { rows: [{ beneficiary: "b1", unit: "ada", amount: "5", endsAfterMin: 1 }], startInMin: -1, recoveryAfterMin: 5 }],
    ["not an object", [1, 2]],
  ])("rejects: %s", async (_name, body) => {
    const r = await call("POST", "/api/demo/plan", body);
    expect(r.status).toBe(400);
    expect(typeof (r.json as { error: string }).error).toBe("string");
  });
});

describe("hardening", () => {
  it("rejects a foreign Host or Origin and non-JSON POSTs", async () => {
    expect((await call("GET", "/api/demo/status", undefined, { host: "evil.example" })).status).toBe(403);
    expect((await call("GET", "/api/demo/status", undefined, { host: "127.0.0.1:8787", origin: "https://evil.example" })).status).toBe(403);
    expect((await call("POST", "/api/demo/plan", goodPlanBody, { host: "127.0.0.1:8787", "content-type": "text/plain" })).status).toBe(415);
    expect((await call("POST", "/api/demo/plan", "{not json", HDR)).status).toBe(400);
    expect((await call("GET", "/api/demo/status", undefined, { host: "localhost:8787", origin: "http://localhost:3000" })).status).toBe(200);
  });

  it("never lets a hash walk out of the state dir", async () => {
    for (const bad of ["../../etc/passwd", "..", "A".repeat(64), "z".repeat(64)]) {
      const r = await call("POST", "/api/demo/fund", { hash: bad });
      expect(r.status).toBe(400);
    }
    expect((await call("GET", `/api/demo/plans/${"0".repeat(64)}.json`)).status).toBe(404);
    expect((await call("POST", "/api/demo/fund", { hash: "0".repeat(64) })).status).toBe(404);
  });

  it("binds to 127.0.0.1 only and answers over real HTTP", async () => {
    const { server, listen } = createDemoServer({ ports, state: new DemoState(dir), redact });
    const port = await listen(0);
    try {
      const a = server.address();
      expect(typeof a === "object" && a && a.address).toBe("127.0.0.1");
      const ok = await fetch(`http://127.0.0.1:${port}/api/demo/status`);
      expect(ok.status).toBe(200);
      const body = (await ok.json()) as { network: string; wallets: { funder: { address: string } } };
      expect(body.network).toBe("preprod");
      expect(body.wallets.funder.address).toBe(FUNDER);
      const forged = await fetch(`http://127.0.0.1:${port}/api/demo/status`, { headers: { origin: "https://evil.example" } });
      expect(forged.status).toBe(403);
    } finally {
      await new Promise((r) => server.close(r));
    }
  });
});

describe("receipt", () => {
  it("mints once: a second request does not mint again, concurrent ones share the job", async () => {
    const hash = await makePlan();
    let release!: () => void;
    ports.gate = new Promise((r) => (release = r));
    const a = await call("POST", "/api/demo/receipt", { hash });
    const b = await call("POST", "/api/demo/receipt", { hash });
    expect((a.json as { id: string }).id).toBe((b.json as { id: string }).id);
    release();
    const done = await job(a);
    expect(done.state).toBe("done");
    expect(done.result).toEqual({ policyId: POLICY, txHash: TX1, outputIndex: 1 });
    const again = await job(await call("POST", "/api/demo/receipt", { hash }));
    expect(again.state).toBe("done");
    expect(ports.calls.receipt).toBe(1);
  });
});

describe("fund + links", () => {
  it("funds, persists, and a repeat does not touch the chain again; links carry refs and policy", async () => {
    const hash = await makePlan();
    expect((await call("GET", `/api/demo/plans/${hash}/links`)).status).toBe(409); // nothing funded yet
    const f = await job(await call("POST", "/api/demo/fund", { hash }));
    expect(f.state).toBe("done");
    expect((f.result as { rows: FundRowResult[] }).rows.map((r) => r.state)).toEqual(["confirmed", "confirmed"]);
    const again = await job(await call("POST", "/api/demo/fund", { hash }));
    expect(again.state).toBe("done");
    expect(ports.calls.fund).toBe(1);
    await job(await call("POST", "/api/demo/receipt", { hash }));
    const links = await call("GET", `/api/demo/plans/${hash}/links`);
    expect(links.status).toBe(200);
    const q = (links.json as { verifyQuery: string }).verifyQuery;
    expect(q).toBe(`plan=${hash}&tx=${encodeURIComponent(`${TX1}#0,${TX2}#0`)}&policy=${POLICY}`);
    expect(q).not.toContain("#"); // a raw # would cut the URL at the fragment
  });

  it("refuses to fund a plan whose calendar already ended", async () => {
    const hash = await makePlan();
    nowMs += 60 * 60_000;
    const f = await job(await call("POST", "/api/demo/fund", { hash }));
    expect(f.state).toBe("error");
    expect(f.error).toMatch(/calendar already ended/);
    expect(ports.calls.fund).toBe(0);
  });
});

describe("claim", () => {
  it("only signs for b1/b2 rows: a row of any other beneficiary is refused", async () => {
    const hash = await makePlan({ rows: [{ id: "mine", beneficiary: "b1", unit: "ada", amount: "5", endsAfterMin: 1 }, { id: "theirs", beneficiary: OUTSIDER, unit: "ada", amount: "5", endsAfterMin: 1 }], startInMin: 1, recoveryAfterMin: 5 });
    const no = await call("POST", "/api/demo/claim", { hash, row: "theirs" });
    expect(no.status).toBe(403);
    expect((await call("POST", "/api/demo/claim", { hash, row: "ghost" })).status).toBe(404);
    expect((await call("POST", "/api/demo/claim", { hash })).status).toBe(400);
    expect(ports.calls.claim).toBe(0);
    const yes = await job(await call("POST", "/api/demo/claim", { hash, row: "mine" }));
    expect(yes.state).toBe("done");
    expect(yes.result).toEqual({ txHash: TX2, amount: { lovelace: "1000000" } });
  });

  it("the same claim twice at once runs once; two claims of one wallet run one after the other", async () => {
    const hash = await makePlan({ rows: [{ id: "a", beneficiary: "b1", unit: "ada", amount: "5", endsAfterMin: 1 }, { id: "b", beneficiary: "b1", unit: "ada", amount: "5", endsAfterMin: 2 }], startInMin: 1, recoveryAfterMin: 5 });
    let release!: () => void;
    ports.gate = new Promise((r) => (release = r));
    const a1 = await call("POST", "/api/demo/claim", { hash, row: "a" });
    const a2 = await call("POST", "/api/demo/claim", { hash, row: "a" });
    const b1 = await call("POST", "/api/demo/claim", { hash, row: "b" });
    expect((a1.json as { id: string }).id).toBe((a2.json as { id: string }).id);
    release();
    await h.jobs.idle();
    expect(ports.calls.claim).toBe(2);
    expect(ports.claimOrder).toEqual(["start:a", "end:a", "start:b", "end:b"]);
    expect((await job(b1)).state).toBe("done");
  });
});

describe("secrets never leave", () => {
  it("redacts mnemonics and keys from job errors, 500s, steps and every response; state files are clean", async () => {
    const hash = await makePlan();
    ports.failWith = `boom ${MNEMONIC} and ${API_KEY}`;
    const f = await job(await call("POST", "/api/demo/fund", { hash }));
    expect(f.state).toBe("error");
    expect(f.error).not.toContain("alpha bravo");
    expect(f.error).not.toContain(API_KEY);
    const st = await call("GET", "/api/demo/status");
    expect(st.status).toBe(500);
    // a mnemonic-shaped run of words is removed even when it was never registered
    const unregistered = "one two three four five six seven eight nine ten eleven twelve";
    ports.failWith = `leak ${unregistered}`;
    const st2 = await call("GET", "/api/demo/status");
    expect(JSON.stringify(st2.json)).not.toContain("one two three");
    for (const body of seen) {
      expect(body).not.toContain("alpha bravo charlie");
      expect(body).not.toContain(API_KEY);
      expect(body).not.toContain("one two three four");
    }
    const walk = (d: string): string[] => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
    for (const f of walk(dir)) {
      const t = readFileSync(f, "utf8");
      expect(t).not.toContain("alpha bravo charlie");
      expect(t).not.toContain(API_KEY);
    }
  });

  it("JobManager redacts log lines too", async () => {
    const jm = new JobManager(redact);
    const j = jm.start({ kind: "fund", key: "k", lane: "funder", run: async (log) => { log(`using ${MNEMONIC}`); return 1; } });
    await jm.idle();
    const v = jm.get(j.id)!;
    expect(JSON.stringify(v)).not.toContain("alpha bravo");
    expect(v.state).toBe("done");
  });

  it("reading a beneficiary mnemonic file fails safely and never echoes the phrase", () => {
    const f = join(dir, "bad.env");
    expect(() => readMnemonicFile(join(dir, "missing.env"), "b1")).toThrow(/demo-setup/);
    writeFileSync(f, "MNEMONIC=too short\n");
    let msg = "";
    try { readMnemonicFile(f, "b1"); } catch (e) { msg = (e as Error).message; }
    expect(msg).toMatch(/no valid MNEMONIC/);
    expect(msg).not.toContain("too short");
    writeFileSync(f, `MNEMONIC=${MNEMONIC}\n`);
    expect(readMnemonicFile(f, "b1")).toHaveLength(12);
  });
});
