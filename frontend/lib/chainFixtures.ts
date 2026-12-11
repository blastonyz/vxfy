// Test-only helpers: a tiny Plutus-data CBOR ENCODER (to build inline datums like Mesh/CSL produce them),
// and the real preprod evidence of the first live run. Not imported by the app.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { PlanRow } from "./types";
import type { WireOutput, WireTx } from "./chainWire";

const hx = (n: number, w: number) => n.toString(16).padStart(w * 2, "0");

function head(major: number, n: bigint | number): string {
  const v = BigInt(n);
  const m = major << 5;
  if (v < 24n) return hx(m | Number(v), 1);
  if (v < 256n) return hx(m | 24, 1) + hx(Number(v), 1);
  if (v < 65536n) return hx(m | 25, 1) + hx(Number(v), 2);
  if (v < 4294967296n) return hx(m | 26, 1) + hx(Number(v), 4);
  return hx(m | 27, 1) + v.toString(16).padStart(16, "0");
}

export const cInt = (n: bigint | number) => head(0, n);
export const cBytes = (hex: string) => head(2, hex.length / 2) + hex;
export const cList = (items: string[], indefinite: boolean) => (indefinite ? "9f" + items.join("") + "ff" : head(4, items.length) + items.join(""));
export const cConstr = (i: number, fields: string[], indefinite: boolean) => head(6, 121 + i) + cList(fields, indefinite);

const cred = (c: { kind: "key" | "script"; hash: string }, ind: boolean) => cConstr(c.kind === "key" ? 0 : 1, [cBytes(c.hash)], ind);

/** Inline datum CBOR (hex) for a plan row, exactly as the vesting library lays it out. */
export function datumHex(row: PlanRow, indefinite = true): string {
  return cConstr(
    0,
    [
      cred(row.beneficiary, indefinite),
      cred(row.locker, indefinite),
      cList([cConstr(0, [cBytes(row.asset.policyId), cBytes(row.asset.assetName), cInt(BigInt(row.amount))], indefinite)], indefinite),
      cInt(row.startTime),
      cInt(row.endTime),
      cInt(row.recoveryTime),
    ],
    indefinite,
  );
}

export const LOCK_ADDRESS = "addr_test1wq3dukum8kmu960hemu584wg5mnxwxf3zsege9nkya4ghvg0mmkaq";
export const TX_G01 = "638283e64ff63e4d2d95b8652dfa745c9ea5390e6fe512b8484b1d1aedca76cf";
export const TX_G02 = "7be0fe1a0740a15009a228a3f8d0fb5fe7a3df62cb12da6eb0cf3295b35572f9";
export const PLAN_HASH = "0f64561dc37b6466f2e1e2ada5065ab1b5e718317557bdbc2d8fc15ab60a0635";

/** The plan of the first live preprod run (public/preprod-plan.json). */
export const PREPROD_PLAN_TEXT = readFileSync(join(__dirname, "..", "public", "preprod-plan.json"), "utf8");

export function lockOutput(row: PlanRow, over: Partial<WireOutput> & { lovelace?: string } = {}): WireOutput {
  const ada = row.asset.policyId === "" && row.asset.assetName === "";
  const unit = ada ? "lovelace" : row.asset.policyId + row.asset.assetName;
  return {
    index: 0,
    address: LOCK_ADDRESS,
    inlineDatum: datumHex(row),
    amount: [{ unit, quantity: over.lovelace ?? row.amount }],
    ...over,
  };
}

export function wireTx(txHash: string, outputs: WireOutput[], blockHeight = 5518100): WireTx {
  return { txHash, blockHeight, outputs };
}

/** A `fetch` that answers /tx/<hash> from a table; anything else is an error. */
export function fakeChain(table: Record<string, WireTx | number | "throw" | "garbage">): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const hash = String(input).split("/").pop() as string;
    const v = table[hash];
    if (v === "throw") throw new TypeError("fetch failed");
    if (v === undefined) return new Response(JSON.stringify({ error: "tx not found" }), { status: 404 });
    if (typeof v === "number") return new Response(JSON.stringify({ error: "x" }), { status: v });
    if (v === "garbage") return new Response("<html>bad gateway</html>", { status: 200 });
    return new Response(JSON.stringify(v), { status: 200 });
  }) as typeof fetch;
}
