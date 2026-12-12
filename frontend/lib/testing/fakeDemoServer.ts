// In-memory stand-in for the local demo server (docs/DEMO-API.md) for tests. Not used by the app.
import type { FetchLike, PlanRequest } from "../demoClient";
import { canonicalizePlan, planHash } from "../plan";
import type { Plan } from "../types";

const KEYS: Record<string, string> = {
  b1: "1ab5c6599f7aa03982accf6cc13b48c44a4b96f8abebe9b8d816b619",
  b2: "70c9053407bc19d59f5ecd782e3748ef8beb7be8c23630d77b774cd7",
};
const LOCKER = "b5f416ff830c0fab5a2035f6a6ab96aa4096d6f5b8164bab269fe097";
export const FAKE_POLICY = "ab".repeat(28);
export const FAKE_TX = "c".repeat(64);

interface FakeJob {
  id: string;
  kind: string;
  polls: number;
  failWith?: string;
  result: Record<string, unknown>;
}

export interface FakeOptions {
  now?: () => number;
  /** Polls that answer "running" before a job is done. */
  runningPolls?: number;
  /** Make jobs of this kind fail (state "error"). */
  failKind?: string;
  /** Plan hash to lie about (tamper test). */
  lieAboutHash?: string;
  /** Lovelace the demo wallets b1/b2 start with (default 100 ADA). A finished "topup" job adds 15 ADA to each. */
  demoLovelace?: string;
  /** The first N claim jobs fail with the real collateral error (the demo wallet had no tADA). */
  collateralFailures?: number;
}

export function fakeDemoServer(opts: FakeOptions = {}) {
  const now = opts.now ?? Date.now;
  const plans = new Map<string, string>();
  const jobs = new Map<string, FakeJob>();
  const calls: string[] = [];
  let n = 0;
  let topped = false;
  let claimsSeen = 0;

  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  const fetchImpl: FetchLike = async (input, init) => {
    const method = (init?.method ?? "GET").toUpperCase();
    const path = input.replace(/^\/api\/demo/, "");
    calls.push(`${method} ${path}`);
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;

    if (method === "GET" && path === "/status") {
      const w = (a: string) => ({ address: a, lovelace: "100000000", tokens: [] });
      const demo = (a: string) => ({ address: a, lovelace: String(BigInt(opts.demoLovelace ?? "100000000") + (topped ? 15_000_000n : 0n)), tokens: [] });
      return json({ network: "preprod", wallets: { funder: w("addr_test1funder"), b1: demo("addr_test1b1"), b2: demo("addr_test1b2") }, plans: [] });
    }
    if (method === "POST" && path === "/plan") {
      const req = body as PlanRequest;
      if (!req.rows?.length) return json({ error: "no rows" }, 400);
      const start = now() + req.startInMin * 60_000;
      const plan: Plan = {
        schema: "vxfy.plan/1",
        network: "preprod",
        issuer: LOCKER,
        allocations: req.rows.map((r, i) => {
          const end = start + r.endsAfterMin * 60_000;
          return {
            id: r.id ?? `g${String(i + 1).padStart(2, "0")}`,
            beneficiary: { kind: "key", hash: KEYS[r.beneficiary] ?? "ee".repeat(28) },
            locker: { kind: "key", hash: LOCKER },
            asset: r.unit === "ada" ? { policyId: "", assetName: "" } : { policyId: "e675b46e4d2242c991a8932a99db3044e80515ae14b4c4ccf6b3f4c9", assetName: "0014df10745553444d" },
            amount: r.unit === "ada" ? String(Math.round(Number(r.amount) * 1e6)) : r.amount,
            startTime: start,
            endTime: end,
            recoveryTime: end + req.recoveryAfterMin * 60_000,
          };
        }),
      };
      const hash = planHash(plan);
      plans.set(hash, JSON.stringify(plan, null, 2));
      return json({ hash: opts.lieAboutHash ?? hash, plan, canonical: canonicalizePlan(plan) });
    }
    const planFile = /^\/plans\/([0-9a-f]{64})\.json$/.exec(path);
    if (method === "GET" && planFile) {
      const text = plans.get(planFile[1]);
      return text ? new Response(text, { status: 200 }) : json({ error: "no such plan" }, 404);
    }
    const links = /^\/plans\/([0-9a-f]{64})\/links$/.exec(path);
    if (method === "GET" && links) {
      if (!plans.has(links[1])) return json({ error: "no such plan" }, 404);
      return json({ verifyQuery: `plan=${links[1]}&tx=${encodeURIComponent(`${FAKE_TX}#0,${FAKE_TX}#1`)}&policy=${FAKE_POLICY}` });
    }
    const start = /^\/(topup|receipt|fund|claim)$/.exec(path);
    if (method === "POST" && start) {
      const kind = start[1];
      const id = `job${++n}`;
      const claimFails = kind === "claim" && ++claimsSeen <= (opts.collateralFailures ?? 0);
      const result =
        kind === "topup" ? { sent: [{ wallet: "b1", txHash: FAKE_TX, lovelace: "15000000" }, { wallet: "b2", txHash: FAKE_TX, lovelace: "15000000" }], skipped: [] }
        : kind === "receipt" ? { policyId: FAKE_POLICY, txHash: FAKE_TX, outputIndex: 1 }
        : kind === "fund" ? { rows: [{ id: "g01", txHash: FAKE_TX, outputIndex: 0, state: "confirmed" }] }
        : { txHash: FAKE_TX, amount: "40000000" };
      jobs.set(id, { id, kind, polls: 0, failWith: claimFails ? "no key-locked UTxO is available to put up as collateral" : opts.failKind === kind ? `${kind} failed on purpose` : undefined, result });
      return json({ id, kind, state: "running", steps: [] });
    }
    const job = /^\/jobs\/([A-Za-z0-9]+)$/.exec(path);
    if (method === "GET" && job) {
      const j = jobs.get(job[1]);
      if (!j) return json({ error: "no such job" }, 404);
      j.polls += 1;
      const steps = [{ at: now(), text: `${j.kind}: step ${j.polls}` }];
      if (j.polls <= (opts.runningPolls ?? 1)) return json({ id: j.id, kind: j.kind, state: "running", steps });
      if (j.failWith) return json({ id: j.id, kind: j.kind, state: "error", steps, error: j.failWith });
      if (j.kind === "topup") topped = true;
      return json({ id: j.id, kind: j.kind, state: "done", steps, result: j.result });
    }
    return json({ error: `unhandled ${method} ${path}` }, 404);
  };

  return { fetchImpl, plans, calls };
}
