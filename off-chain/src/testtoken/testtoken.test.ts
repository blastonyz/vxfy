import { describe, expect, it } from "vitest";
import { DEFAULT_PROTOCOL_PARAMETERS, DEFAULT_V1_COST_MODEL_LIST, DEFAULT_V2_COST_MODEL_LIST, DEFAULT_V3_COST_MODEL_LIST, TxBuilder, type Utxo } from "@meshsdk/core";
import { MemoryStore } from "../funding/ledger.js";
import { addressToCredential } from "../plan/address.js";
import { assertPreprodEnv, assertQuantity, assertTokenName, nameToHex, reconcileTestToken, TestTokenError, TestTokenLedger, TestTokenMinter, tokenScript } from "./index.js";

const ADDR = "addr_test1qz6lg9hlsvxql266yq6ldf4tj64yp9kk7kupvjaty607p9cf3ad3q7z88u530qq90yqyjdh6y9x0ascnzy9ctt5kld4qvlrcfj";
const OTHER = "addr_test1qqdtt3jenaa2qwvz4n8kesfmfrzy5juklz47h6dcmqttvxgsg520apnvl45qgdru9q6p408ychg8szz7z3eq8qtknk2sy848c4";
const KEY = addressToCredential(ADDR).hash;
const H = (c: string) => c.repeat(64);

describe("test token basics", () => {
  it("policy id is deterministic and depends on the key", () => {
    const p = tokenScript(KEY).policyId;
    expect(p).toMatch(/^[0-9a-f]{56}$/);
    expect(tokenScript(KEY).policyId).toBe(p);
    expect(tokenScript("11".repeat(28)).policyId).not.toBe(p);
    expect(() => tokenScript("zz")).toThrow(TestTokenError);
  });
  it("name to hex and validation", () => {
    expect(nameToHex("vxTEST")).toBe("767854455354");
    expect(() => assertTokenName("vxTEST")).not.toThrow();
    expect(() => assertTokenName("")).toThrow(TestTokenError);
    expect(() => assertTokenName("a b")).toThrow(TestTokenError);
    expect(() => assertTokenName("x".repeat(33))).toThrow(TestTokenError);
    for (const n of ["USDM", "usdcx", "iUSD", "DJED", "ADA"]) expect(() => assertTokenName(n)).toThrow(/real asset/);
  });
  it("quantity bounds", () => {
    expect(() => assertQuantity(0n)).toThrow();
    expect(() => assertQuantity(-1n)).toThrow();
    expect(() => assertQuantity(1_000_000_000n)).not.toThrow();
  });
  it("refuses anything but preprod", () => {
    expect(() => assertPreprodEnv({ network: "preprod", networkId: 0 })).not.toThrow();
    expect(() => assertPreprodEnv({ network: "mainnet", networkId: 1 })).toThrow(/preprod/);
    expect(() => assertPreprodEnv({ network: "preview", networkId: 0 })).toThrow(/preprod/);
  });
});

describe("test token ledger + reconcile", () => {
  const id = { policyId: tokenScript(KEY).policyId, assetNameHex: nameToHex("vxTEST"), quantity: 1000n };
  const unit = id.policyId + id.assetNameHex;
  const chainWith = (map: Record<string, string | "throw">) => ({
    fetchUTxOs: async (h: string) => {
      const v = map[h];
      if (v === "throw") throw new Error("provider down");
      return v === undefined ? [] : [{ input: { txHash: h, outputIndex: 1 }, output: { amount: [{ unit: "lovelace", quantity: "2000000" }, { unit, quantity: v }] } }];
    },
  });
  it("stores the hash before sending and reloads it", () => {
    const store = new MemoryStore();
    TestTokenLedger.open(store, id).recordAttempt(H("a"), 5);
    expect(TestTokenLedger.open(store, id).attempts).toEqual([H("a")]);
  });
  it("refuses a ledger of another token or quantity", () => {
    const store = new MemoryStore();
    TestTokenLedger.open(store, id);
    expect(() => TestTokenLedger.open(store, { ...id, quantity: 1n })).toThrow(/not reusing/);
    expect(() => TestTokenLedger.open(store, { ...id, assetNameHex: "00" })).toThrow(/not reusing/);
  });
  it("unminted, confirmed (idempotent: no second mint), pending, unknown", async () => {
    const store = new MemoryStore();
    const l = TestTokenLedger.open(store, id);
    expect((await reconcileTestToken({ ledger: l, unit, quantity: 1000n, chain: chainWith({}), now: 1 })).kind).toBe("unminted");
    l.recordAttempt(H("a"), 1000);
    const ok = await reconcileTestToken({ ledger: l, unit, quantity: 1000n, chain: chainWith({ [H("a")]: "1000" }), now: 2000 });
    expect(ok).toEqual({ kind: "confirmed", evidence: { txHash: H("a"), outputIndex: 1 } });
    expect((await reconcileTestToken({ ledger: l, unit, quantity: 1000n, chain: chainWith({}), now: 2000 })).kind).toBe("pending");
    expect((await reconcileTestToken({ ledger: l, unit, quantity: 1000n, chain: chainWith({}), now: 1000 + 11 * 60_000 })).kind).toBe("unknown");
    expect((await reconcileTestToken({ ledger: l, unit, quantity: 1000n, chain: chainWith({ [H("a")]: "throw" }), now: 1000 + 11 * 60_000 })).kind).toBe("unknown");
    expect((await reconcileTestToken({ ledger: l, unit, quantity: 1000n, chain: chainWith({ [H("a")]: "7" }), now: 2000 })).kind).toBe("unknown");
  });
});

describe("test token build (offline)", () => {
  const u = (): Utxo => ({ txHash: H("a"), outputIndex: 0, address: ADDR, value: { lovelace: 100_000_000n } }) as Utxo;
  const wallet = (addr: string) => ({ getChangeAddress: async () => addr, getUtxos: async () => [u()] }) as never;
  const builder = () => new TxBuilder({ network: "preprod", params: DEFAULT_PROTOCOL_PARAMETERS, costModels: [DEFAULT_V1_COST_MODEL_LIST, DEFAULT_V2_COST_MODEL_LIST, DEFAULT_V3_COST_MODEL_LIST] } as never);
  it("mints the exact quantity to the own wallet", async () => {
    const m = new TestTokenMinter({ keyHash: KEY, name: "vxTEST", quantity: 1_000_000n, wallet: wallet(ADDR), builder: builder() });
    const built = await m.buildMintTx();
    const held = built.outputs.filter((o) => (o.value as unknown as Record<string, bigint>)[m.unit] === 1_000_000n);
    expect(held).toHaveLength(1);
    expect(held[0].address).toBe(ADDR);
  });
  it("a wallet without the policy key is refused", async () => {
    const m = new TestTokenMinter({ keyHash: KEY, name: "vxTEST", quantity: 1n, wallet: wallet(OTHER), builder: builder() });
    await expect(m.buildMintTx()).rejects.toThrow(/policy key/);
  });
});
