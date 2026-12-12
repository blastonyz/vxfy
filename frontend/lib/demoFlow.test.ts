import { describe, expect, it } from "vitest";
import { DemoApi } from "./demoClient";
import { claimNow, CLAIM_BUFFER_MS, initialState, runAll, runStep, type FlowDeps, type FlowState } from "./demoFlow";
import { DEFAULT_FORM, validateForm } from "./planForm";
import { fakeDemoServer, FAKE_POLICY } from "./testing/fakeDemoServer";

function rig(opts: Parameters<typeof fakeDemoServer>[0] = {}) {
  let t = 1_800_000_000_000;
  const clock = { now: () => t };
  const o = { now: clock.now, ...opts };
  const server = fakeDemoServer(o);
  const slept: number[] = [];
  const states: FlowState[] = [];
  const deps: FlowDeps = {
    api: new DemoApi(server.fetchImpl),
    now: clock.now,
    sleep: async (ms) => { slept.push(ms); t += ms; },
    onChange: (s) => states.push(s),
    pollIntervalMs: 10,
  };
  const v = validateForm(DEFAULT_FORM);
  if (!v.ok) throw new Error("form");
  return { server, deps, request: v.request, slept, states, clock, o };
}

describe("runAll", () => {
  it("runs plan, receipt, fund, verify and the timed claims in order", async () => {
    const { server, deps, request, clock } = rig();
    const t0 = clock.now();
    const st = await runAll(initialState(), request, deps);
    expect(Object.values(st.steps).map((s) => s.status)).toEqual(["done", "done", "done", "done", "done", "done"]);
    expect(st.receipt?.policyId).toBe(FAKE_POLICY);
    expect(st.verifyPath).toMatch(new RegExp(`^/verify\\?plan=${st.plan!.hash}&tx=.*&policy=${FAKE_POLICY}$`));
    expect(st.claims.map((c) => [c.rowId, c.status])).toEqual([["g01", "done"], ["g02", "done"]]);
    // g01 ends 1 min after start (start = t0 + 4 min), g02 at 2 min: claims are sent after each end, in order
    const starts = server.calls.filter((c) => c === "POST /claim");
    expect(starts).toHaveLength(2);
    expect(st.claims[0].claimAt).toBe(t0 + 5 * 60_000 + CLAIM_BUFFER_MS);
    expect(st.claims[1].claimAt - st.claims[0].claimAt).toBe(60_000);
    expect(clock.now()).toBeGreaterThanOrEqual(st.claims[1].claimAt);
    // the order of calls: plan -> receipt -> fund -> links -> claims
    const kinds = server.calls.filter((c) => c.startsWith("POST") || c.includes("/links")).map((c) => c.replace(/\/plans\/.*\/links/, "/links"));
    // balances are high by default, so the top-up step is skipped and sends nothing
    expect(kinds).toEqual(["POST /plan", "POST /receipt", "POST /fund", "GET /links", "POST /claim", "POST /claim"]);
    expect(st.steps.topup.note).toMatch(/already hold enough tADA/);
  });
  it("stops at the first failing step, stores the error, and a second run resumes from it", async () => {
    const { deps, request, server, o } = rig({ failKind: "fund" });
    let st = await runAll(initialState(), request, deps);
    expect(st.steps.fund.status).toBe("error");
    expect(st.steps.fund.error).toMatch(/fund failed on purpose/);
    expect(st.steps.verify.status).toBe("idle");
    expect(st.steps.plan.status).toBe("done"); // earlier steps keep their result
    expect(st.steps.receipt.status).toBe("done");
    o.failKind = undefined; // the server recovers
    st = await runAll(st, request, deps);
    expect(Object.values(st.steps).map((s) => s.status)).toEqual(["done", "done", "done", "done", "done", "done"]);
    // plan and receipt were not repeated
    expect(server.calls.filter((c) => c === "POST /plan")).toHaveLength(1);
    expect(server.calls.filter((c) => c === "POST /receipt")).toHaveLength(1);
    expect(server.calls.filter((c) => c === "POST /fund")).toHaveLength(2);
  });
  it("surfaces an unreachable server as a step error, without throwing", async () => {
    const { deps, request } = rig();
    const down: FlowDeps = { ...deps, api: new DemoApi(async () => { throw new Error("ECONNREFUSED"); }) };
    const st = await runAll(initialState(), request, down);
    // the first step now reads the wallet balances: that is where an unreachable server shows up
    expect(st.steps.topup.status).toBe("error");
    expect(st.steps.topup.error).toMatch(/not reachable/);
    expect(st.steps.plan.status).toBe("idle");
  });
  it("refuses a plan whose hash the server lies about", async () => {
    const { deps, request } = rig({ lieAboutHash: "0".repeat(64) });
    const st = await runAll(initialState(), request, deps);
    expect(st.steps.plan.status).toBe("error");
    expect(st.steps.plan.error).toMatch(/does not match/);
    expect(st.plan).toBeUndefined();
  });
  it("later steps without a plan give a clear error", async () => {
    const { deps, request } = rig();
    const st = await runStep("fund", initialState(), request, deps);
    expect(st.steps.fund.error).toMatch(/earlier steps/);
  });
  it("Stop aborts the wait for a claim", async () => {
    const { deps, request } = rig();
    let aborted = false;
    const d: FlowDeps = { ...deps, isAborted: () => aborted, sleep: async (ms) => { if (ms >= 1000) aborted = true; await deps.sleep(ms); } };
    const st = await runAll(initialState(), request, d);
    expect(st.steps.claims.status).toBe("error");
    expect(st.steps.claims.error).toBe("Stopped");
    expect(st.claims.every((c) => c.status === "waiting")).toBe(true);
  });
});

describe("step 0: fund the demo wallets", () => {
  it("is skipped (no job, no tx) when both wallets already hold 10 ADA or more", async () => {
    const { server, deps, request } = rig({ demoLovelace: "10000000" });
    const st = await runStep("topup", initialState(), request, deps);
    expect(st.steps.topup.status).toBe("done");
    expect(st.steps.topup.note).toMatch(/b1 10 ADA, b2 10 ADA/);
    expect(server.calls.filter((c) => c === "POST /topup")).toHaveLength(0);
  });
  it("runs the job when a wallet is low, and shows the updated balances", async () => {
    const { server, deps, request } = rig({ demoLovelace: "0" });
    const st = await runStep("topup", initialState(), request, deps);
    expect(st.steps.topup.status).toBe("done");
    expect(st.steps.topup.note).toMatch(/Sent 15 ADA to b1 and 15 ADA to b2/);
    expect(st.steps.topup.note).toMatch(/Balances now: b1 15 ADA, b2 15 ADA/);
    expect(server.calls.filter((c) => c === "POST /topup")).toHaveLength(1);
  });
  it("Run all does the top-up first, before the plan", async () => {
    const { server, deps, request } = rig({ demoLovelace: "0" });
    const st = await runAll(initialState(), request, deps);
    expect(Object.values(st.steps).map((s) => s.status)).toEqual(["done", "done", "done", "done", "done", "done"]);
    const posts = server.calls.filter((c) => c.startsWith("POST"));
    expect(posts[0]).toBe("POST /topup");
    expect(posts[1]).toBe("POST /plan");
    expect(posts.filter((c) => c === "POST /topup")).toHaveLength(1);
  });
  it("a failing top-up stops Run all before the plan and can be retried", async () => {
    const { deps, request, server, o } = rig({ demoLovelace: "0", failKind: "topup" });
    let st = await runAll(initialState(), request, deps);
    expect(st.steps.topup.status).toBe("error");
    expect(st.steps.topup.error).toMatch(/topup failed on purpose/);
    expect(st.steps.plan.status).toBe("idle");
    o.failKind = undefined;
    st = await runAll(st, request, deps);
    expect(st.steps.claims.status).toBe("done");
    expect(server.calls.filter((c) => c === "POST /plan")).toHaveLength(1);
  });
  it("the claims step tops up first when step 0 was never run (waits for it, then claims)", async () => {
    const { server, deps, request } = rig({ demoLovelace: "0" });
    let st = await runStep("plan", initialState(), request, deps);
    st = await runStep("claims", st, request, deps);
    expect(st.steps.claims.status).toBe("done");
    const posts = server.calls.filter((c) => c.startsWith("POST"));
    expect(posts.indexOf("POST /topup")).toBeGreaterThan(-1);
    expect(posts.indexOf("POST /topup")).toBeLessThan(posts.indexOf("POST /claim"));
  });
  it("a claim that fails for collateral triggers one top-up and one retry, then succeeds", async () => {
    const { server, deps, request } = rig({ demoLovelace: "0", collateralFailures: 1 });
    let st = await runStep("plan", initialState(), request, deps);
    st = await claimNow(st, "g01", deps);
    expect(st.claims[0].status).toBe("done");
    expect(st.claims[0].txHash).toBeTruthy();
    const posts = server.calls.filter((c) => c.startsWith("POST"));
    expect(posts.filter((c) => c === "POST /topup")).toHaveLength(1);
    expect(posts.filter((c) => c === "POST /claim")).toHaveLength(2);
    expect(posts.indexOf("POST /topup")).toBeGreaterThan(posts.indexOf("POST /claim"));
  });
  it("retries only once: a second collateral failure is shown on the row", async () => {
    const { server, deps, request } = rig({ demoLovelace: "0", collateralFailures: 2 });
    let st = await runStep("plan", initialState(), request, deps);
    st = await claimNow(st, "g01", deps);
    expect(st.claims[0].status).toBe("error");
    expect(st.claims[0].error).toMatch(/collateral/);
    expect(server.calls.filter((c) => c === "POST /claim")).toHaveLength(2);
    expect(server.calls.filter((c) => c === "POST /topup")).toHaveLength(1);
  });
  it("other claim errors are not retried", async () => {
    const { server, deps, request } = rig({ failKind: "claim" });
    let st = await runStep("plan", initialState(), request, deps);
    st = await claimNow(st, "g01", deps);
    expect(st.claims[0].status).toBe("error");
    expect(server.calls.filter((c) => c === "POST /claim")).toHaveLength(1);
    expect(server.calls.filter((c) => c === "POST /topup")).toHaveLength(0);
  });
});

describe("claims", () => {
  it("skips rows whose beneficiary is not a demo wallet", async () => {
    const { deps, request } = rig();
    const addr = "addr_test1qz6lg9hlsvxql266yq6ldf4tj64yp9kk7kupvjaty607p9cf3ad3q7z88u530qq90yqyjdh6y9x0ascnzy9ctt5kld4qvlrcfj";
    const req = { ...request, rows: [{ ...request.rows[0], beneficiary: addr }, request.rows[1]] };
    const st = await runAll(initialState(), req, deps);
    expect(st.claims.map((c) => c.status)).toEqual(["skipped", "done"]);
  });
  it("'Withdraw now' claims one row without waiting", async () => {
    const { deps, request, server } = rig();
    let st = await runStep("plan", initialState(), request, deps);
    st = await claimNow(st, "g01", deps);
    expect(st.claims[0].status).toBe("done");
    expect(st.claims[0].txHash).toBeTruthy();
    expect(server.calls.filter((c) => c === "POST /claim")).toHaveLength(1);
  });
  it("a failed claim is stored on the row and can be retried", async () => {
    const { deps, request } = rig({ failKind: "claim" });
    let st = await runStep("plan", initialState(), request, deps);
    st = await claimNow(st, "g02", deps);
    expect(st.claims[1].status).toBe("error");
    expect(st.claims[1].error).toMatch(/claim failed on purpose/);
  });
});
