import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DemoApi } from "./demoClient";
import { checkServerPlan, DEFAULT_FORM, validateForm } from "./planForm";
import { PREPROD_DEMOS } from "./preprodDemos";
import { parseAndHashPlan } from "./plan";
import { fakeDemoServer, FAKE_POLICY } from "./testing/fakeDemoServer";
import { loadPlanForVerify, resolvePolicy } from "./verifyInputs";
import { receiptUnit, verifyReceiptFromProvider } from "./verifier";
import { ChainReadProvider } from "./chainProvider";

const ENV = "e5324cc722cb05627b8c4845da42986eea13f195b946cbe8e348d753";

describe("resolvePolicy", () => {
  it("falls back to the build-time policy when the link has none", () => {
    expect(resolvePolicy(null, ENV)).toEqual({ policyId: ENV, fromLink: false });
    expect(resolvePolicy("  ", ENV)).toEqual({ policyId: ENV, fromLink: false });
  });
  it("lets a valid link policy win over the env one (lowercased)", () => {
    expect(resolvePolicy(FAKE_POLICY.toUpperCase(), ENV)).toEqual({ policyId: FAKE_POLICY, fromLink: true });
  });
  it("ignores a malformed link policy with a note", () => {
    const r = resolvePolicy("abc", ENV);
    expect(r.policyId).toBe(ENV);
    expect(r.fromLink).toBe(false);
    expect(r.note).toMatch(/56 hex/);
  });
  it("the policy from the link is the one the receipt lookup asks the chain proxy for", async () => {
    const hash = "d".repeat(64);
    const asked: string[] = [];
    const fetchImpl = (async (url: string) => {
      asked.push(url);
      return new Response(JSON.stringify({ unit: url.split("/").pop(), exists: false, quantity: "0" }));
    }) as unknown as typeof fetch;
    const { policyId } = resolvePolicy(FAKE_POLICY, ENV);
    const provider = new ChainReadProvider(parseAndHashPlan(readFileSync(new URL("../public/preprod-plan.json", import.meta.url), "utf8")).plan, {
      lockAddress: "addr_test1wq3dukum8kmu960hemu584wg5mnxwxf3zsege9nkya4ghvg0mmkaq", baseUrl: "/api/chain", receiptPolicyId: policyId, fetchImpl,
    });
    const report = await verifyReceiptFromProvider(hash, provider, policyId);
    expect(report.status).toBe("absent");
    expect(asked).toEqual([`/api/chain/asset/${receiptUnit(FAKE_POLICY, hash)}`]);
  });
});

describe("loadPlanForVerify", () => {
  const read = (p: string) => readFileSync(new URL(`../public${p}`, import.meta.url), "utf8");
  const files = (u: string) => (u.startsWith("/preprod-") || u === "/demo-plan.json" ? new Response(read(u), { status: 200 }) : new Response("", { status: 404 }));

  it("uses the bundled file of a known preprod demo", async () => {
    const d = PREPROD_DEMOS[1];
    const src = await loadPlanForVerify({ linkHash: d.planHash, providerKind: "blockfrost", planUrl: "/demo-plan.json", fetchImpl: async (u) => files(u) });
    expect(src.url).toBe(d.planUrl);
    expect(parseAndHashPlan(src.text).hash).toBe(d.planHash);
  });
  it("loads a plan by hash from the demo server and its hash recomputes to the link", async () => {
    const s = fakeDemoServer();
    const v = validateForm(DEFAULT_FORM);
    if (!v.ok) throw new Error("form");
    const { hash } = checkServerPlan(await new DemoApi(s.fetchImpl).createPlan(v.request));
    const src = await loadPlanForVerify({ linkHash: hash.toUpperCase(), providerKind: "blockfrost", planUrl: "/preprod-plan.json", fetchImpl: async (u, i) => (u.startsWith("/api/demo") ? s.fetchImpl(u, i) : files(u)) });
    expect(src.url).toBe(`/api/demo/plans/${hash}.json`);
    expect(parseAndHashPlan(src.text).hash).toBe(hash);
  });
  it("falls back to the configured plan when the demo server has no such plan (or is down)", async () => {
    const s = fakeDemoServer();
    const unknown = "9".repeat(64);
    const viaServer = await loadPlanForVerify({ linkHash: unknown, providerKind: "blockfrost", planUrl: "/preprod-plan.json", fetchImpl: async (u, i) => (u.startsWith("/api/demo") ? s.fetchImpl(u, i) : files(u)) });
    expect(viaServer.url).toBe("/preprod-plan.json");
    const down = await loadPlanForVerify({ linkHash: unknown, providerKind: "blockfrost", planUrl: "/preprod-plan.json", fetchImpl: async (u) => { if (u.startsWith("/api/demo")) throw new Error("down"); return files(u); } });
    expect(down.url).toBe("/preprod-plan.json");
    // The caller still compares the recomputed hash with the link: this plan is not 999..., so /verify shows a mismatch.
    expect(parseAndHashPlan(down.text).hash).not.toBe(unknown);
  });
  it("mock provider always uses its own plan; a bad hash never reaches the demo server", async () => {
    const urls: string[] = [];
    const f = async (u: string) => (urls.push(u), files(u));
    await loadPlanForVerify({ linkHash: "x", providerKind: "mock", planUrl: "/demo-plan.json", fetchImpl: f });
    await loadPlanForVerify({ linkHash: "../../etc", providerKind: "blockfrost", planUrl: "/preprod-plan.json", fetchImpl: f });
    expect(urls).toEqual(["/demo-plan.json", "/preprod-plan.json"]);
  });
});
