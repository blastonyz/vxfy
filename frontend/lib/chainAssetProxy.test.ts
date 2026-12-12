import { describe, expect, it, vi } from "vitest";
import { fetchWireAsset } from "./chainProxy";

const POLICY = "ab".repeat(28);
const NAME = "0f".repeat(32);
const UNIT = POLICY + NAME;
const MINT = "d".repeat(64);
const ENV = { baseUrl: "https://cardano-preprod.blockfrost-m1.dmtr.host/api/v0/", apiKey: "SECRET-KEY-123" };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
const asFetch = (f: unknown) => f as unknown as typeof fetch;

describe("fetchWireAsset (server proxy logic)", () => {
  it("rejects anything that is not 56..120 lowercase-hex chars before touching the network", async () => {
    const f = vi.fn();
    const bad = ["", "abc", "../../etc/passwd", UNIT + "0", "g".repeat(64), `${UNIT}?x=1`, "ab".repeat(27), "ab".repeat(61), `${UNIT}/../x`];
    for (const u of bad) expect((await fetchWireAsset(u, ENV, asFetch(f))).status).toBe(400);
    expect(f).not.toHaveBeenCalled();
  });
  it("accepts the length bounds (policy only = 56, policy + 32 bytes = 120)", async () => {
    const f = vi.fn(async () => json({ quantity: "1" }));
    expect((await fetchWireAsset(POLICY, ENV, asFetch(f))).status).toBe(200);
    expect((await fetchWireAsset(POLICY + "ab".repeat(32), ENV, asFetch(f))).status).toBe(200);
  });
  it("503 when not configured, without any network call", async () => {
    const f = vi.fn();
    expect((await fetchWireAsset(UNIT, {}, asFetch(f))).status).toBe(503);
    expect((await fetchWireAsset(UNIT, { baseUrl: ENV.baseUrl }, asFetch(f))).status).toBe(503);
    expect(f).not.toHaveBeenCalled();
  });
  it("asks only GET /assets/{unit} with the key in the Demeter header and maps the answer without leaking the key", async () => {
    const calls: { url: string; headers: Record<string, string> }[] = [];
    const f = async (url: string, init: RequestInit) => {
      calls.push({ url, headers: init.headers as Record<string, string> });
      return json({ asset: UNIT, policy_id: POLICY, quantity: "1", initial_mint_tx_hash: MINT.toUpperCase(), onchain_metadata: { secret: "x" } });
    };
    const r = await fetchWireAsset(UNIT.toUpperCase(), ENV, asFetch(f));
    expect(r.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`https://cardano-preprod.blockfrost-m1.dmtr.host/api/v0/assets/${UNIT}`);
    expect(calls[0].headers["dmtr-api-key"]).toBe("SECRET-KEY-123");
    expect(r.body).toEqual({ unit: UNIT, exists: true, quantity: "1", mintTxHash: MINT });
    expect(JSON.stringify(r.body)).not.toContain("SECRET-KEY-123");
    expect(JSON.stringify(r.body)).not.toContain("onchain_metadata");
  });
  it("honours a custom key header (Blockfrost.io project_id)", async () => {
    let seen: Record<string, string> = {};
    const f = async (_u: string, init: RequestInit) => { seen = init.headers as Record<string, string>; return json({ quantity: "1" }); };
    await fetchWireAsset(UNIT, { ...ENV, keyHeader: "project_id" }, asFetch(f));
    expect(seen.project_id).toBe("SECRET-KEY-123");
    expect(seen["dmtr-api-key"]).toBeUndefined();
  });
  it("upstream 404 = exists:false (HTTP 200): the asset was never minted", async () => {
    const r = await fetchWireAsset(UNIT, ENV, asFetch(async () => json({ status_code: 404 }, 404)));
    expect(r).toEqual({ status: 200, body: { unit: UNIT, exists: false, quantity: "0" } });
  });
  it("a burned asset still exists, with quantity 0", async () => {
    const r = await fetchWireAsset(UNIT, ENV, asFetch(async () => json({ asset: UNIT, quantity: "0" })));
    expect(r.body).toEqual({ unit: UNIT, exists: true, quantity: "0" });
  });
  it("every provider failure is 502 and never exists:false", async () => {
    const failures = [
      async () => { throw new TypeError("fetch failed"); },
      async () => json({ message: "x" }, 500),
      async () => json({ message: "x" }, 429),
      async () => json({ message: "x" }, 403),
      async () => new Response("<html>not json", { status: 200 }),
      async () => json({ hello: "world" }),
      async () => json({ quantity: 1 }),
      async () => json({ quantity: "-1" }),
      async () => json({ asset: "cd".repeat(28), quantity: "1" }),
      async () => json(null),
    ];
    for (const impl of failures) {
      const r = await fetchWireAsset(UNIT, ENV, asFetch(impl));
      expect(r.status).toBe(502);
      expect(JSON.stringify(r.body)).not.toContain("exists");
      expect(JSON.stringify(r.body)).not.toContain("SECRET-KEY-123");
    }
  });
  it("drops a malformed mint tx hash instead of passing it on", async () => {
    const r = await fetchWireAsset(UNIT, ENV, asFetch(async () => json({ quantity: "1", initial_mint_tx_hash: "../x" })));
    expect(r.body).toEqual({ unit: UNIT, exists: true, quantity: "1" });
  });
});
