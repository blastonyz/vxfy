// Guided demo run: fund the demo wallets -> plan -> certificate (receipt) -> funding -> verification link -> timed claims.
// Pure orchestration over DemoApi: no React, no timers of its own (clock and sleep are injected), so it is testable
// with a fake server. Every step is idempotent on the server, so a failed step can simply be run again.
import { DemoApiError, pollJob, type DemoApi, type Job, type JobKind, type PlanRequest, type TopupResult } from "./demoClient";
import { checkServerPlan, type CheckedPlan } from "./planForm";

export type StepId = "topup" | "plan" | "receipt" | "fund" | "verify" | "claims";
export const STEP_ORDER: StepId[] = ["topup", "plan", "receipt", "fund", "verify", "claims"];
export const STEP_TITLE: Record<StepId, string> = {
  topup: "0. Fund the demo wallets",
  plan: "1. Build the plan",
  receipt: "2. Certificate (commitment receipt)",
  fund: "3. Fund the grants",
  verify: "4. Public verification",
  claims: "5. Timed withdrawals",
};

/** A claim is sent this long after a row's end, so the chain clock is safely past it. */
export const CLAIM_BUFFER_MS = 35_000; // the claim uses the chain's latest block time, which trails the wall clock by up to ~30 s
const HEX56 = /^[0-9a-f]{56}$/;
/** Same threshold as the server (off-chain/src/demo-server/topup.ts): under this a demo wallet is topped up. */
export const TOPUP_THRESHOLD_LOVELACE = 10_000_000n;
const isCollateralError = (m: string) => /collateral/i.test(m);

export type StepStatus = "idle" | "running" | "done" | "error";
export interface StepView {
  status: StepStatus;
  note?: string;
  error?: string;
  log: string[];
}
export interface ClaimView {
  rowId: string;
  who: string;
  status: "waiting" | "running" | "done" | "error" | "skipped";
  claimAt: number;
  txHash?: string;
  amount?: string;
  note?: string;
  error?: string;
}
export interface FlowState {
  steps: Record<StepId, StepView>;
  request?: PlanRequest;
  plan?: CheckedPlan;
  receipt?: { policyId: string; txHash?: string };
  verifyPath?: string;
  claims: ClaimView[];
}

export function initialState(): FlowState {
  const idle = (): StepView => ({ status: "idle", log: [] });
  return { steps: { topup: idle(), plan: idle(), receipt: idle(), fund: idle(), verify: idle(), claims: idle() }, claims: [] };
}

export interface FlowDeps {
  api: Pick<DemoApi, "createPlan" | "startJob" | "job" | "links" | "status">;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  onChange: (s: FlowState) => void;
  isAborted?: () => boolean;
  pollIntervalMs?: number;
  jobTimeoutMs?: number;
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

class Runner {
  constructor(public st: FlowState, private deps: FlowDeps) {}
  set(fn: (s: FlowState) => FlowState) {
    this.st = fn(this.st);
    this.deps.onChange(this.st);
  }
  step(id: StepId, patch: Partial<StepView>) {
    this.set((s) => ({ ...s, steps: { ...s.steps, [id]: { ...s.steps[id], ...patch } } }));
  }
  claim(rowId: string, patch: Partial<ClaimView>) {
    this.set((s) => ({ ...s, claims: s.claims.map((c) => (c.rowId === rowId ? { ...c, ...patch } : c)) }));
  }
  aborted() {
    return this.deps.isAborted?.() ?? false;
  }
  async job(stepId: StepId, kind: JobKind, body: { hash?: string; row?: string }, onLog?: (log: string[]) => void): Promise<Job> {
    const id = await this.deps.api.startJob(kind, body);
    return pollJob(this.deps.api, id, {
      intervalMs: this.deps.pollIntervalMs ?? 1000,
      timeoutMs: this.deps.jobTimeoutMs ?? 5 * 60_000,
      sleep: this.deps.sleep,
      now: this.deps.now,
      isAborted: () => this.aborted(),
      onUpdate: (j) => {
        const log = j.steps.slice(-4).map((x) => x.text);
        if (onLog) onLog(log);
        else this.step(stepId, { log });
      },
    });
  }
}

const ada = (l: bigint) => `${Number(l) / 1e6} ADA`;
const lovelaceOf = (x: string) => (/^\d+$/.test(x) ? BigInt(x) : 0n);

/**
 * Makes sure b1 and b2 hold enough tADA for a claim fee + collateral. Skipped (no job, no tx) when both already do.
 * The server job is idempotent, so running it again never sends twice. Returns the note to show.
 */
async function ensureTopup(r: Runner, deps: FlowDeps): Promise<string> {
  const before = await deps.api.status();
  const low = (["b1", "b2"] as const).filter((k) => lovelaceOf(before.wallets[k].lovelace) < TOPUP_THRESHOLD_LOVELACE);
  if (low.length === 0) return `Both demo wallets already hold enough tADA (b1 ${ada(lovelaceOf(before.wallets.b1.lovelace))}, b2 ${ada(lovelaceOf(before.wallets.b2.lovelace))}). Nothing to send.`;
  const job = await r.job("topup", "topup", {});
  const res = (job.result ?? {}) as Partial<TopupResult>;
  const after = await deps.api.status();
  const sent = Array.isArray(res.sent) && res.sent.length > 0 ? `Sent ${res.sent.map((x) => `${ada(lovelaceOf(x.lovelace))} to ${x.wallet}`).join(" and ")}. ` : "";
  return `${sent}Balances now: b1 ${ada(lovelaceOf(after.wallets.b1.lovelace))}, b2 ${ada(lovelaceOf(after.wallets.b2.lovelace))}.`;
}

async function doTopup(r: Runner, deps: FlowDeps) {
  r.step("topup", { note: await ensureTopup(r, deps) });
}

async function doPlan(r: Runner, deps: FlowDeps, request: PlanRequest) {
  const resp = await deps.api.createPlan(request);
  const plan = checkServerPlan(resp);
  const claims: ClaimView[] = plan.plan.allocations.map((row, i) => {
    const who = request.rows[i]?.beneficiary ?? "";
    const demo = who === "b1" || who === "b2";
    return {
      rowId: row.id,
      who,
      status: demo ? "waiting" : "skipped",
      claimAt: row.endTime + CLAIM_BUFFER_MS,
      note: demo ? undefined : "Not a demo wallet: this beneficiary withdraws with their own wallet.",
    };
  });
  r.set((s) => ({ ...s, request, plan, claims }));
  r.step("plan", { note: `Plan hash ${plan.hash}`, log: plan.warnings });
}

async function doReceipt(r: Runner, deps: FlowDeps) {
  const hash = need(r.st.plan).hash;
  const job = await r.job("receipt", "receipt", { hash });
  const policyId = String(job.result?.policyId ?? "").toLowerCase();
  if (!HEX56.test(policyId)) throw new DemoApiError("The server did not return a valid receipt policy ID");
  const txHash = typeof job.result?.txHash === "string" ? job.result.txHash : undefined;
  r.set((s) => ({ ...s, receipt: { policyId, txHash } }));
  r.step("receipt", { note: `Receipt minted under policy ${policyId.slice(0, 10)}...` });
}

async function doFund(r: Runner) {
  const hash = need(r.st.plan).hash;
  const job = await r.job("fund", "fund", { hash });
  const rows = Array.isArray(job.result?.rows) ? (job.result!.rows as { id?: string; state?: string }[]) : [];
  const notConfirmed = rows.filter((x) => x.state !== "confirmed");
  if (notConfirmed.length > 0) {
    // "pending" is NOT done: the lock tx was sent but the chain has not shown it yet. Retry resumes without sending twice.
    throw new DemoApiError(`${notConfirmed.map((x) => `${x.id}: ${x.state}`).join(", ")} - not confirmed yet. Press Retry: funding resumes and never sends twice.`);
  }
  r.step("fund", { note: rows.length > 0 ? rows.map((x) => `${x.id}: ${x.state}`).join(" · ") : "Funded." });
}

async function doVerify(r: Runner, deps: FlowDeps) {
  const hash = need(r.st.plan).hash;
  const { verifyQuery } = await deps.api.links(hash);
  if (typeof verifyQuery !== "string" || !verifyQuery.startsWith("plan=")) throw new DemoApiError("The server returned an unusable verification link");
  r.set((s) => ({ ...s, verifyPath: `/verify?${verifyQuery}` }));
  r.step("verify", { note: "Open the link: no wallet needed." });
}

/** Waits for the row's claim time (checking for abort every second), then claims it. */
export async function claimRow(r0: Runner, deps: FlowDeps, rowId: string, opts: { wait: boolean }) {
  const r = r0;
  const c = r.st.claims.find((x) => x.rowId === rowId);
  if (!c || c.status === "skipped") return;
  const hash = need(r.st.plan).hash;
  if (opts.wait) {
    while (deps.now() < c.claimAt) {
      if (r.aborted()) throw new DemoApiError("Stopped");
      await deps.sleep(Math.min(1000, Math.max(0, c.claimAt - deps.now())));
    }
  }
  r.claim(rowId, { status: "running", error: undefined });
  try {
    let job: Job;
    try {
      job = await r.job("claims", "claim", { hash, row: rowId }, () => undefined);
    } catch (e) {
      // The demo wallet had no tADA for the collateral: top it up (waits for confirmation) and try once more.
      if (!isCollateralError(msg(e)) || r.aborted()) throw e;
      r.claim(rowId, { status: "running", note: "No collateral yet: funding the demo wallets, then trying once more." });
      const note = await ensureTopup(r, deps);
      r.step("topup", { status: "done", note });
      job = await r.job("claims", "claim", { hash, row: rowId }, () => undefined);
    }
    let res = job.result ?? {};
    // Nothing claimable yet (vesting not started, or the lock is not visible yet): keep trying for up to a minute.
    for (let i = 0; res.nothingToClaim && opts.wait && i < 12 && !r.aborted(); i++) {
      r.claim(rowId, { status: "running", note: "Nothing claimable yet: checking again in 5 s." });
      await deps.sleep(5000);
      job = await r.job("claims", "claim", { hash, row: rowId }, () => undefined);
      res = job.result ?? {};
    }
    if (res.nothingToClaim) r.claim(rowId, { status: "waiting", note: "Nothing to claim yet (vesting not started, or already claimed). Try Withdraw now again later." });
    else r.claim(rowId, { status: "done", note: undefined, txHash: typeof res.txHash === "string" ? res.txHash : undefined, amount: res.amount === undefined ? undefined : String(res.amount) });
  } catch (e) {
    r.claim(rowId, { status: "error", error: msg(e) });
    throw e;
  }
}

async function doClaims(r: Runner, deps: FlowDeps) {
  // A withdrawal needs fee + collateral in tADA: wait for the top-up (skipped when not needed) before the first claim.
  if (r.st.steps.topup.status !== "done") {
    r.step("topup", { status: "running", error: undefined, log: [] });
    r.step("topup", { status: "done", note: await ensureTopup(r, deps) });
  }
  const pending = r.st.claims.filter((c) => c.status === "waiting" || c.status === "error").sort((a, b) => a.claimAt - b.claimAt);
  for (const c of pending) await claimRow(r, deps, c.rowId, { wait: true });
  r.step("claims", { note: pending.length === 0 ? "No demo-wallet rows to withdraw." : "All withdrawals sent." });
}

function need<T>(x: T | undefined): T {
  if (x === undefined) throw new DemoApiError("Run the earlier steps first (build the plan).");
  return x;
}

/** Runs one step. Marks it running/done/error and returns the new state; the error is stored, never thrown. */
export async function runStep(id: StepId, state: FlowState, request: PlanRequest, deps: FlowDeps): Promise<FlowState> {
  const r = new Runner(state, deps);
  r.step(id, { status: "running", error: undefined, log: [] });
  try {
    if (id === "topup") await doTopup(r, deps);
    else if (id === "plan") await doPlan(r, deps, request);
    else if (id === "receipt") await doReceipt(r, deps);
    else if (id === "fund") await doFund(r);
    else if (id === "verify") await doVerify(r, deps);
    else await doClaims(r, deps);
    r.step(id, { status: "done" });
  } catch (e) {
    r.step(id, { status: "error", error: msg(e) });
  }
  return r.st;
}

/** Runs every step that is not done, in order, and stops at the first error. Re-calling resumes. */
export async function runAll(state: FlowState, request: PlanRequest, deps: FlowDeps): Promise<FlowState> {
  let st = state;
  for (const id of STEP_ORDER) {
    if (st.steps[id].status === "done") continue;
    if (deps.isAborted?.()) break;
    st = await runStep(id, st, request, deps);
    if (st.steps[id].status !== "done") break;
  }
  return st;
}

/** Manual "withdraw now" for one row (no waiting). The error is stored on the row. */
export async function claimNow(state: FlowState, rowId: string, deps: FlowDeps): Promise<FlowState> {
  const r = new Runner(state, deps);
  try {
    await claimRow(r, deps, rowId, { wait: false });
  } catch {
    /* stored on the row */
  }
  return r.st;
}
