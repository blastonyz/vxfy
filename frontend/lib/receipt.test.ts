import { describe, expect, it, vi } from "vitest";
import { ChainReadProvider } from "./chainProvider";
import { LOCK_ADDRESS, PREPROD_PLAN_TEXT } from "./chainFixtures";
import { parseAndHashPlan } from "./plan";
import type { ChainProvider, ReceiptLookup } from "./provider";
import { receiptUnit, verifyReceipt, verifyReceiptFromProvider } from "./verifier";

const { plan, hash } = parseAndHashPlan(PREPROD_PLAN_TEXT);
const POLICY = "ab".repeat(28);
const UNIT = POLICY + hash;
const MINT = "c".repeat(64);
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });

const found: ReceiptLookup = { ok: true, exists: true, unit: UNIT, quantity: "1", mintTxHash: MINT };
const base = { planHash: hash, policyId: POLICY, providerKind: "blockfrost" as const };

describe("receiptUnit", () => {
  it("is policy id + plan hash (asset name = the 32-byte hash)", () => {
    expect(receiptUnit(POLICY, hash)).toBe(UNIT);
    expect(receiptUnit(POLICY.toUpperCase(), hash.toUpperCase())).toBe(UNIT);
  });
  it("rejects wrong lengths and non-hex", () => {
    expect(receiptUnit(POLICY.slice(2), hash)).toBeNull();
    expect(receiptUnit(POLICY, hash.slice(2))).toBeNull();
    expect(receiptUnit("zz".repeat(28), hash)).toBeNull();
  });
});

describe("verifyReceipt (pure)", () => {
  it("found: quantity exactly 1, with policy, asset name and mint tx", () => {
    expect(verifyReceipt({ ...base, lookup: found })).toEqual({ status: "found", policyId: POLICY, assetName: hash, mintTxHash: MINT });
  });
  it("absent: only an explicit exists:false", () => {
    expect(verifyReceipt({ ...base, lookup: { ok: true, exists: false, unit: UNIT } })).toEqual({ status: "absent", policyId: POLICY, assetName: hash });
  });
  it("mismatch: exists with quantity other than 1 (2, and 0 = burned)", () => {
    const two = verifyReceipt({ ...base, lookup: { ok: true, exists: true, unit: UNIT, quantity: "2" } });
    expect(two).toMatchObject({ status: "mismatch", quantity: "2" });
    const burned = verifyReceipt({ ...base, lookup: { ok: true, exists: true, unit: UNIT, quantity: "0" } });
    expect(burned).toMatchObject({ status: "mismatch", quantity: "0", reason: expect.stringContaining("burned") });
  });
  it("unknown: a provider problem is never read as absent", () => {
    expect(verifyReceipt({ ...base, lookup: { ok: false, error: "provider error 503" } })).toEqual({ status: "unknown", reason: "provider error 503" });
  });
  it("unknown: an answer about a different asset is not trusted", () => {
    const other = { ok: true, exists: true, unit: "cd".repeat(28) + hash, quantity: "1" } as const;
    expect(verifyReceipt({ ...base, lookup: other }).status).toBe("unknown");
  });
  it("not-configured: empty policy id, or a malformed one (with a reason)", () => {
    expect(verifyReceipt({ ...base, policyId: "", lookup: found })).toEqual({ status: "not-configured" });
    expect(verifyReceipt({ ...base, policyId: "nope", lookup: found })).toMatchObject({ status: "not-configured", reason: expect.any(String) });
  });
  it("not-checked: mock provider (even without policy id) or a provider with no lookup", () => {
    expect(verifyReceipt({ ...base, providerKind: "mock", policyId: "", lookup: null })).toEqual({ status: "not-checked" });
    expect(verifyReceipt({ ...base, providerKind: "mock", lookup: found })).toEqual({ status: "not-checked" });
    expect(verifyReceipt({ ...base, lookup: null })).toEqual({ status: "not-checked" });
  });
});

describe("verifyReceiptFromProvider", () => {
  const fake = (getReceipt?: ChainProvider["getReceipt"], kind: ChainProvider["kind"] = "blockfrost") => ({ kind, getReceipt }) as unknown as ChainProvider;
  it("does not call the provider when no policy id is configured", async () => {
    const getReceipt = vi.fn();
    expect((await verifyReceiptFromProvider(hash, fake(getReceipt), "")).status).toBe("not-configured");
    expect(getReceipt).not.toHaveBeenCalled();
  });
  it("does not call a mock provider", async () => {
    const getReceipt = vi.fn();
    expect((await verifyReceiptFromProvider(hash, fake(getReceipt, "mock"), POLICY)).status).toBe("not-checked");
    expect(getReceipt).not.toHaveBeenCalled();
  });
  it("a throwing provider is unknown, not absent", async () => {
    const r = await verifyReceiptFromProvider(hash, fake(async () => { throw new Error("boom"); }), POLICY);
    expect(r).toMatchObject({ status: "unknown", reason: expect.stringContaining("boom") });
  });
  it("interprets the provider answer", async () => {
    expect((await verifyReceiptFromProvider(hash, fake(async () => found), POLICY)).status).toBe("found");
  });
});

describe("ChainReadProvider.getReceipt (fetch mocked)", () => {
  const make = (fetchImpl: typeof fetch, receiptPolicyId = POLICY) =>
    new ChainReadProvider(plan, { lockAddress: LOCK_ADDRESS, baseUrl: "/api/chain/", receiptPolicyId, fetchImpl });
  const wire = (o: Record<string, unknown>) => ({ unit: UNIT, exists: true, quantity: "1", ...o });

  it("null (disabled) when no policy id is configured, without any request", async () => {
    const f = vi.fn();
    expect(await make(f as unknown as typeof fetch, "").getReceipt(hash)).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });
  it("found: asks /api/chain/asset/<policy+hash> and maps the answer", async () => {
    const f = vi.fn(async () => json(wire({ mintTxHash: MINT })));
    const p = make(f as unknown as typeof fetch);
    const lookup = await p.getReceipt(hash);
    expect(f).toHaveBeenCalledWith(`/api/chain/asset/${UNIT}`, { cache: "no-store" });
    expect(lookup).toEqual({ ok: true, exists: true, unit: UNIT, quantity: "1", mintTxHash: MINT });
    expect(verifyReceipt({ ...base, lookup }).status).toBe("found");
    expect(p.lastError).toBeNull();
  });
  it("absent: exists:false from the proxy", async () => {
    const lookup = await make((async () => json({ unit: UNIT, exists: false, quantity: "0" })) as unknown as typeof fetch).getReceipt(hash);
    expect(verifyReceipt({ ...base, lookup }).status).toBe("absent");
  });
  it("mismatch: quantity 2", async () => {
    const lookup = await make((async () => json(wire({ quantity: "2" }))) as unknown as typeof fetch).getReceipt(hash);
    expect(verifyReceipt({ ...base, lookup }).status).toBe("mismatch");
  });
  it("unknown on provider outage: network error, 500/502/503, even an HTTP 404 of the proxy itself", async () => {
    for (const impl of [
      async () => { throw new TypeError("fetch failed"); },
      async () => json({ error: "x" }, 500),
      async () => json({ error: "upstream error" }, 502),
      async () => json({ error: "chain provider not configured" }, 503),
      async () => json({ error: "no route" }, 404),
    ]) {
      const p = make(impl as unknown as typeof fetch);
      const lookup = await p.getReceipt(hash);
      expect(lookup).toMatchObject({ ok: false });
      expect(verifyReceipt({ ...base, lookup }).status).toBe("unknown");
      expect(p.lastError).not.toBeNull();
    }
  });
  it("unknown on garbage: invalid JSON, wrong shape, wrong unit, bad mint hash", async () => {
    const bodies: (() => Response)[] = [
      () => new Response("<html>", { status: 200 }),
      () => json({ hello: "world" }),
      () => json(wire({ unit: "cd".repeat(28) + hash })),
      () => json(wire({ quantity: "-1" })),
      () => json(wire({ mintTxHash: "xyz" })),
    ];
    for (const b of bodies) {
      const lookup = await make((async () => b()) as unknown as typeof fetch).getReceipt(hash);
      expect(lookup).toMatchObject({ ok: false });
    }
  });
  it("invalid plan hash is a lookup error, not a request", async () => {
    const f = vi.fn();
    expect(await make(f as unknown as typeof fetch).getReceipt("not-a-hash")).toMatchObject({ ok: false });
    expect(f).not.toHaveBeenCalled();
  });
});
