import { describe, expect, it } from "vitest";
import { DEFAULT_PROTOCOL_PARAMETERS, DEFAULT_V1_COST_MODEL_LIST, DEFAULT_V2_COST_MODEL_LIST, DEFAULT_V3_COST_MODEL_LIST, TxBuilder, type Utxo } from "@meshsdk/core";
import { MemoryStore } from "../funding/ledger.js";
import { addressToCredential } from "../plan/address.js";
import { planHash, parsePlan } from "../plan/plan.js";
import { assertPreprodEnv, assertReceiptParams, assetNameForPlan, ReceiptError, type ReceiptParams } from "./params.js";
import { receiptScript } from "./script.js";
import { ReceiptLedger } from "./ledger.js";
import { reconcileReceipt, type ReceiptChainReader } from "./reconcile.js";
import { pickSeed, ReceiptMinter } from "./minter.js";

// Real preprod addresses (the throwaway run of 2026-12-11); only their key hashes matter here.
const ISSUER_ADDR = "addr_test1qz6lg9hlsvxql266yq6ldf4tj64yp9kk7kupvjaty607p9cf3ad3q7z88u530qq90yqyjdh6y9x0ascnzy9ctt5kld4qvlrcfj";
const FEE_ADDR = "addr_test1qqdtt3jenaa2qwvz4n8kesfmfrzy5juklz47h6dcmqttvxgsg520apnvl45qgdru9q6p408ychg8szz7z3eq8qtknk2sy848c4";
const ISSUER = addressToCredential(ISSUER_ADDR).hash;
const H = (c: string) => c.repeat(64);

const params = (over: Partial<ReceiptParams> = {}): ReceiptParams => ({ issuer: ISSUER, feeAddress: FEE_ADDR, feeLovelace: 5_000_000n, seed: { txHash: H("a"), outputIndex: 0 }, ...over });
const plan = () => {
  const k = { kind: "key" as const, hash: ISSUER };
  const row = { id: "g01", beneficiary: k, locker: k, asset: { policyId: "", assetName: "" }, amount: "50000000", startTime: 1_000, endTime: 2_000, recoveryTime: 3_000 };
  return parsePlan({ schema: "vxfy.plan/1", network: "preprod", issuer: ISSUER, allocations: [row] });
};

describe("receipt params", () => {
  it("asset name is the plan hash (32 bytes)", () => {
    const p = plan();
    expect(assetNameForPlan(p)).toBe(planHash(p));
    expect(assetNameForPlan(p)).toMatch(/^[0-9a-f]{64}$/);
  });
  it("rejects malformed params", () => {
    expect(() => assertReceiptParams(params({ issuer: "ab" }))).toThrow(ReceiptError);
    expect(() => assertReceiptParams(params({ feeLovelace: 10n }))).toThrow(/at least/);
    expect(() => assertReceiptParams(params({ seed: { txHash: "zz", outputIndex: 0 } }))).toThrow(/seed/);
    expect(() => assertReceiptParams(params({ seed: { txHash: H("a"), outputIndex: -1 } }))).toThrow(/seed/);
    expect(() => assertReceiptParams(params({ feeAddress: "addr1qxy" }))).toThrow(ReceiptError);
    expect(() => assertReceiptParams(params({ feeAddress: FEE_ADDR.toUpperCase() }))).toThrow(/lowercase/);
    expect(() => assertReceiptParams(params())).not.toThrow();
  });
  it("only runs on preprod", () => {
    expect(() => assertPreprodEnv({ network: "preprod", networkId: 0 })).not.toThrow();
    expect(() => assertPreprodEnv({ network: "mainnet", networkId: 1 })).toThrow(/preprod/);
    expect(() => assertPreprodEnv({ network: "preview", networkId: 0 })).toThrow(/preprod/);
  });
});

describe("receipt policy id", () => {
  it("is deterministic and sensitive to each of the four parameters", () => {
    const base = receiptScript(params()).policyId;
    expect(base).toMatch(/^[0-9a-f]{56}$/);
    expect(receiptScript(params()).policyId).toBe(base);
    const other = [
      params({ issuer: "11".repeat(28) }),
      params({ feeAddress: ISSUER_ADDR }),
      params({ feeLovelace: 6_000_000n }),
      params({ seed: { txHash: H("a"), outputIndex: 1 } }),
      params({ seed: { txHash: H("b"), outputIndex: 0 } }),
    ].map((p) => receiptScript(p).policyId);
    for (const id of other) expect(id).not.toBe(base);
    expect(new Set(other).size).toBe(other.length);
  });
  it("refuses to build without a bundled blueprint", () => {
    expect(() => receiptScript(params(), null)).toThrow(/blueprint/i);
  });
  it("minter refuses an issuer different from the plan's", () => {
    expect(() => new ReceiptMinter({ plan: plan(), params: params({ issuer: "11".repeat(28) }), wallet: {} as never, builder: {} as never })).toThrow(/issuer/);
  });
});

describe("receipt ledger", () => {
  it("persists the bound params and attempts, refuses another plan and changed params", () => {
    const store = new MemoryStore();
    const l = ReceiptLedger.open(store, H("1"));
    expect(() => l.recordAttempt(H("c"), 1)).toThrow(/bind/);
    l.bind(params());
    l.recordAttempt(H("c"), 5);
    l.recordAttempt(H("c"), 6);
    const again = ReceiptLedger.open(store, H("1"));
    expect(again.attempts).toEqual([H("c")]);
    expect(again.params).toEqual(params());
    expect(() => again.bind(params())).not.toThrow();
    expect(() => again.bind(params({ seed: { txHash: H("b"), outputIndex: 0 } }))).toThrow(/already bound/);
    expect(() => again.bind(params({ feeLovelace: 6_000_000n }))).toThrow(/already bound/);
    expect(() => ReceiptLedger.open(store, H("2"))).toThrow(/belongs to plan/);
  });
});

describe("reconcileReceipt", () => {
  const unit = "aa".repeat(28) + H("d");
  const mk = (over: Partial<ReceiptChainReader> = {}): ReceiptChainReader => ({ fetchUTxOs: async () => [], fetchAddressUTxOs: async () => [], ...over });
  const ledger = (attempts = 1, at = 0) => {
    const l = ReceiptLedger.open(new MemoryStore(), H("1"));
    l.bind(params());
    for (let i = 0; i < attempts; i++) l.recordAttempt(H("e"), at);
    return l;
  };
  const base = { unit, ownAddress: "x", graceMs: 1000 };
  it("unminted without attempts", async () => {
    const l = ReceiptLedger.open(new MemoryStore(), H("1"));
    expect((await reconcileReceipt({ ...base, ledger: l, chain: mk(), now: 0 })).kind).toBe("unminted");
  });
  it("confirmed with txHash#ix evidence of the output holding the token", async () => {
    const chain = mk({ fetchUTxOs: async () => [{ input: { txHash: H("e"), outputIndex: 0 }, output: { address: "a", amount: [{ unit: "lovelace", quantity: "5" }] } }, { input: { txHash: H("e"), outputIndex: 2 }, output: { address: "b", amount: [{ unit, quantity: "1" }] } }] });
    expect(await reconcileReceipt({ ...base, ledger: ledger(), chain, now: 0 })).toEqual({ kind: "confirmed", evidence: { txHash: H("e"), outputIndex: 2 } });
  });
  it("on chain without the token is unknown, never retry", async () => {
    const chain = mk({ fetchUTxOs: async () => [{ input: { txHash: H("e"), outputIndex: 0 }, output: { address: "a", amount: [] } }] });
    expect((await reconcileReceipt({ ...base, ledger: ledger(), chain, now: 0 })).kind).toBe("unknown");
  });
  it("pending inside grace; retry after it if the seed is unspent; unknown if spent; provider error is unknown", async () => {
    const seed = { input: { txHash: H("a"), outputIndex: 0 } };
    expect((await reconcileReceipt({ ...base, ledger: ledger(1, 0), chain: mk({ fetchAddressUTxOs: async () => [seed] }), now: 500 })).kind).toBe("pending");
    expect((await reconcileReceipt({ ...base, ledger: ledger(1, 0), chain: mk({ fetchAddressUTxOs: async () => [seed] }), now: 5000 })).kind).toBe("retry");
    expect((await reconcileReceipt({ ...base, ledger: ledger(1, 0), chain: mk(), now: 5000 })).kind).toBe("unknown");
    const boom = mk({ fetchUTxOs: async () => { throw new Error("404"); }, fetchAddressUTxOs: async () => { throw new Error("down"); } });
    expect((await reconcileReceipt({ ...base, ledger: ledger(1, 0), chain: boom, now: 5000 })).kind).toBe("unknown");
  });
});

describe("pickSeed", () => {
  const u = (i: number, lovelace: bigint, extra: Record<string, bigint> = {}): Utxo => ({ txHash: H("a"), outputIndex: i, address: "x", value: { lovelace, ...extra } }) as Utxo;
  it("takes the largest ADA-only UTxO", () => {
    expect(pickSeed([u(0, 5n), u(1, 9n, { tok: 1n }), u(2, 7n)])?.outputIndex).toBe(2);
    expect(pickSeed([u(0, 9n, { tok: 1n })])).toBeUndefined();
  });
});

// Offline build: the local evaluator RUNS the validator, so a wrong signer or a missing fee output makes build() throw.
describe("ReceiptMinter offline build", () => {
  const seedUtxo = (): Utxo => ({ txHash: H("a"), outputIndex: 0, address: ISSUER_ADDR, value: { lovelace: 100_000_000n } }) as Utxo;
  const extra = (): Utxo => ({ txHash: H("b"), outputIndex: 0, address: ISSUER_ADDR, value: { lovelace: 50_000_000n } }) as Utxo;
  const wallet = (addr: string) => ({ getChangeAddress: async () => addr, getUtxos: async () => [seedUtxo(), extra()] }) as never;
  const builder = () => new TxBuilder({ network: "preprod", params: DEFAULT_PROTOCOL_PARAMETERS, costModels: [DEFAULT_V1_COST_MODEL_LIST, DEFAULT_V2_COST_MODEL_LIST, DEFAULT_V3_COST_MODEL_LIST] } as never);

  it("mints exactly one token, pays the fee, spends the seed (script evaluates)", async () => {
    const minter = new ReceiptMinter({ plan: plan(), params: params(), wallet: wallet(ISSUER_ADDR), builder: builder() });
    const built = await minter.buildMintTx();
    expect(built.inputs.some((i) => i.txHash === H("a") && i.outputIndex === 0)).toBe(true);
    expect(built.outputs.filter((o) => (o.value as unknown as Record<string, bigint>)[minter.unit] === 1n)).toHaveLength(1);
    expect(built.outputs.some((o) => o.address === FEE_ADDR && o.value.lovelace >= 5_000_000n)).toBe(true);
  });
  it("a wallet that is not the issuer is refused before building", async () => {
    const stranger = new ReceiptMinter({ plan: plan(), params: params(), wallet: wallet(FEE_ADDR), builder: builder() });
    await expect(stranger.buildMintTx()).rejects.toThrow(/not the plan's issuer/);
  });
});
