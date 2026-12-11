import { describe, expect, it, vi } from "vitest";
import { fetchWireTx } from "./chainProxy";
import { datumHex, LOCK_ADDRESS, PREPROD_PLAN_TEXT, TX_G01 } from "./chainFixtures";
import { parseAndHashPlan } from "./plan";

const g01 = parseAndHashPlan(PREPROD_PLAN_TEXT).plan.allocations[0];
const ENV = { baseUrl: "https://cardano-preprod.blockfrost-m1.dmtr.host/api/v0/", apiKey: "SECRET-KEY-123" };

const utxosBody = {
  hash: TX_G01,
  inputs: [],
  outputs: [
    { address: LOCK_ADDRESS, amount: [{ unit: "lovelace", quantity: "50000000" }], output_index: 0, inline_datum: datumHex(g01), collateral: false },
    { address: "addr_test1change", amount: [{ unit: "lovelace", quantity: "9000000" }], output_index: 1, inline_datum: null, collateral: false },
    { address: "addr_test1coll", amount: [{ unit: "lovelace", quantity: "5000000" }], output_index: 2, inline_datum: null, collateral: true },
  ],
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });

describe("fetchWireTx (server proxy logic)", () => {
  it("rejects anything that is not a 64-hex hash before touching the network", async () => {
    const f = vi.fn();
    for (const bad of ["", "abc", "../../etc/passwd", TX_G01 + "00", "g".repeat(64), `${TX_G01}?x=1`]) {
      expect((await fetchWireTx(bad, ENV, f as unknown as typeof fetch)).status).toBe(400);
    }
    expect(f).not.toHaveBeenCalled();
  });
  it("503 when not configured (and still no network call)", async () => {
    const f = vi.fn();
    expect((await fetchWireTx(TX_G01, {}, f as unknown as typeof fetch)).status).toBe(503);
    expect((await fetchWireTx(TX_G01, { baseUrl: ENV.baseUrl }, f as unknown as typeof fetch)).status).toBe(503);
    expect(f).not.toHaveBeenCalled();
  });
  it("sends the key in the Demeter header, only to the two allow-listed paths, and maps the answer", async () => {
    const calls: { url: string; headers: Record<string, string> }[] = [];
    const f = (async (url: string, init: RequestInit) => {
      calls.push({ url, headers: init.headers as Record<string, string> });
      return url.endsWith("/utxos") ? json(utxosBody) : json({ hash: TX_G01, block_height: 5518100 });
    }) as unknown as typeof fetch;
    const r = await fetchWireTx(TX_G01.toUpperCase(), ENV, f);
    expect(r.status).toBe(200);
    expect(calls.map((c) => c.url).sort()).toEqual([
      `https://cardano-preprod.blockfrost-m1.dmtr.host/api/v0/txs/${TX_G01}`,
      `https://cardano-preprod.blockfrost-m1.dmtr.host/api/v0/txs/${TX_G01}/utxos`,
    ]);
    expect(calls.every((c) => c.headers["dmtr-api-key"] === "SECRET-KEY-123")).toBe(true);
    const body = r.body as { blockHeight: number; outputs: { index: number }[] };
    expect(body.blockHeight).toBe(5518100);
    expect(body.outputs.map((o) => o.index)).toEqual([0, 1]); // collateral return dropped
    expect(JSON.stringify(r.body)).not.toContain("SECRET-KEY-123");
  });
  it("honours a custom key header (Blockfrost.io project_id)", async () => {
    let seen: Record<string, string> = {};
    const f = (async (url: string, init: RequestInit) => {
      seen = init.headers as Record<string, string>;
      return url.endsWith("/utxos") ? json(utxosBody) : json({ block_height: 1 });
    }) as unknown as typeof fetch;
    await fetchWireTx(TX_G01, { ...ENV, keyHeader: "project_id" }, f);
    expect(seen.project_id).toBe("SECRET-KEY-123");
    expect(seen["dmtr-api-key"]).toBeUndefined();
  });
  it("404 when the tx is unknown upstream", async () => {
    const f = (async () => json({ message: "not found" }, 404)) as unknown as typeof fetch;
    expect((await fetchWireTx(TX_G01, ENV, f)).status).toBe(404);
  });
  it("502 (never 404) on upstream failure, network error, invalid JSON or unexpected shape; the key never leaks", async () => {
    const cases: typeof fetch[] = [
      (async () => json({ error: "boom SECRET-KEY-123" }, 500)) as unknown as typeof fetch,
      (async () => { throw new TypeError("fetch failed https://x?key=SECRET-KEY-123"); }) as unknown as typeof fetch,
      (async () => new Response("<html>", { status: 200 })) as unknown as typeof fetch,
      (async () => json({ outputs: "nope" })) as unknown as typeof fetch,
    ];
    for (const f of cases) {
      const r = await fetchWireTx(TX_G01, ENV, f);
      expect(r.status).toBe(502);
      expect(JSON.stringify(r.body)).not.toContain("SECRET-KEY-123");
    }
  });
});
