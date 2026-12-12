// Test native token for PREPROD: one single-signature native script (the own wallet's key, no timelock), so the
// holder can mint more later. Only used to exercise token-row funding when no stable token is at hand.
// Nothing here signs or sends; the ledger stores the tx hash BEFORE sending.
import { mint, output, resolveNativeScriptHash, TxBuilder, type BuiltTx, type NativeScript, type NetworkInput, type Provider, type TxWallet } from "@meshsdk/core";
import { addressToCredential } from "../plan/address.js";
import type { LedgerStore } from "../funding/ledger.js";

export class TestTokenError extends Error {}

export const DEFAULT_TOKEN_NAME = "vxTEST";
export const DEFAULT_QUANTITY = 1_000_000_000n;
/** Real stablecoin names (and look-alikes) are refused: this token must never pass for one. */
const FORBIDDEN = /^(usd|eur|dai|ada|iusd|djed|usdm|usdc|usdt|usdcx|usda|shen|min|sundae|snek)/i;

export function assertPreprodEnv(e: { network: string; networkId: number }) {
  if (e.network !== "preprod" || e.networkId !== 0) throw new TestTokenError(`mint-test-token only runs on preprod (got network=${e.network}, networkId=${e.networkId})`);
}

export function assertTokenName(name: string) {
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(name)) throw new TestTokenError("token name: 1-32 chars of letters, digits, _ or -");
  if (FORBIDDEN.test(name)) throw new TestTokenError(`token name "${name}" looks like a real asset/stablecoin; pick something that cannot be mistaken for one (e.g. vxTEST)`);
}
export const nameToHex = (name: string) => Buffer.from(name, "utf8").toString("hex");

export function assertQuantity(q: bigint) {
  if (q <= 0n || q > 9_000_000_000_000_000_000n) throw new TestTokenError("quantity must be a positive integer below 2^63");
}

export function tokenScript(keyHash: string): { script: NativeScript; policyId: string } {
  if (!/^[0-9a-f]{56}$/.test(keyHash)) throw new TestTokenError("key hash must be 28 bytes of lowercase hex");
  const script: NativeScript = { type: "sig", keyHash };
  return { script, policyId: resolveNativeScriptHash(script) };
}

export interface TestTokenLedgerData { version: 1; policyId: string; assetNameHex: string; quantity: string; attempts: string[]; lastAttemptAt?: number }

export class TestTokenLedger {
  private constructor(private store: LedgerStore, private data: TestTokenLedgerData) {}
  /** A ledger belongs to ONE policy+name+quantity; opening it for another is refused. */
  static open(store: LedgerStore, id: { policyId: string; assetNameHex: string; quantity: bigint }): TestTokenLedger {
    const raw = store.read();
    let data: TestTokenLedgerData;
    if (raw === null) data = { version: 1, policyId: id.policyId, assetNameHex: id.assetNameHex, quantity: id.quantity.toString(), attempts: [] };
    else {
      data = JSON.parse(raw) as TestTokenLedgerData;
      if (data.version !== 1) throw new TestTokenError("test-token ledger: unsupported version");
      if (data.policyId !== id.policyId || data.assetNameHex !== id.assetNameHex || data.quantity !== id.quantity.toString())
        throw new TestTokenError(`test-token ledger: belongs to ${data.policyId}.${data.assetNameHex} x${data.quantity}; not reusing it for another token/quantity (move or delete the file on purpose)`);
    }
    const l = new TestTokenLedger(store, data);
    l.save();
    return l;
  }
  private save() { this.store.write(JSON.stringify(this.data, null, 2)); }
  get attempts() { return [...this.data.attempts]; }
  get lastAttemptAt() { return this.data.lastAttemptAt; }
  /** Call BEFORE sending. */
  recordAttempt(txHash: string, now: number) {
    if (!this.data.attempts.includes(txHash)) this.data.attempts.push(txHash);
    this.data.lastAttemptAt = now;
    this.save();
  }
}

export interface TestTokenChain {
  fetchUTxOs(txHash: string): Promise<{ input: { txHash: string; outputIndex: number }; output: { amount: { unit: string; quantity: string }[] } }[]>;
}
export type TestTokenState =
  | { kind: "unminted" }
  | { kind: "confirmed"; evidence: { txHash: string; outputIndex: number } }
  | { kind: "pending"; txHash: string }
  | { kind: "unknown"; reason: string };

/** A provider error is never "not found". Within the grace period an unseen attempt is pending; after it, unknown (never an automatic re-mint). */
export async function reconcileTestToken(a: { ledger: TestTokenLedger; unit: string; quantity: bigint; chain: TestTokenChain; now: number; graceMs?: number }): Promise<TestTokenState> {
  const attempts = a.ledger.attempts;
  if (attempts.length === 0) return { kind: "unminted" };
  let readFailed = false;
  for (const txHash of attempts) {
    try {
      const outs = await a.chain.fetchUTxOs(txHash);
      if (outs.length > 0) {
        const total = outs.reduce((s, o) => s + o.output.amount.filter((x) => x.unit === a.unit).reduce((t, x) => t + BigInt(x.quantity), 0n), 0n);
        const holder = outs.find((o) => o.output.amount.some((x) => x.unit === a.unit));
        if (holder && total === a.quantity) return { kind: "confirmed", evidence: { txHash, outputIndex: holder.input.outputIndex } };
        return { kind: "unknown", reason: `tx ${txHash} is on chain but its outputs hold ${total} of the token, expected ${a.quantity}` };
      }
    } catch { readFailed = true; }
  }
  const waited = a.now - (a.ledger.lastAttemptAt ?? 0);
  if (waited < (a.graceMs ?? 10 * 60_000)) return { kind: "pending", txHash: attempts[attempts.length - 1] };
  return { kind: "unknown", reason: readFailed ? "the provider failed while looking up the attempts; check the explorer before retrying" : "no attempt seen after the grace period; check the explorer (the tx may have been dropped) before deleting the ledger to retry" };
}

export const TOKEN_OUTPUT_LOVELACE = 2_000_000n;

export class TestTokenMinter {
  readonly script: NativeScript;
  readonly policyId: string;
  readonly assetNameHex: string;
  readonly unit: string;
  private readonly builder: TxBuilder;
  constructor(private readonly input: { keyHash: string; name: string; quantity: bigint; wallet: TxWallet; builder?: TxBuilder; provider?: Provider; network?: NetworkInput }) {
    assertTokenName(input.name);
    assertQuantity(input.quantity);
    const s = tokenScript(input.keyHash);
    this.script = s.script;
    this.policyId = s.policyId;
    this.assetNameHex = nameToHex(input.name);
    this.unit = this.policyId + this.assetNameHex;
    if (input.builder) this.builder = input.builder;
    else {
      if (!input.network) throw new TestTokenError("a network is needed to build");
      this.builder = new TxBuilder({ network: input.network, provider: input.provider });
    }
  }
  /** Mints `quantity` to the wallet's own change address. The wallet must hold the policy key. */
  async buildMintTx(): Promise<BuiltTx> {
    const payer = await this.builder.readPayer(this.input.wallet);
    const me = addressToCredential(payer.changeAddress);
    if (me.kind !== "key" || me.hash !== this.input.keyHash) throw new TestTokenError("this wallet does not hold the policy key");
    const built = await this.builder.build(
      [
        mint.native({ script: this.script, assets: { [this.assetNameHex]: this.input.quantity } }),
        output({ address: payer.changeAddress, value: { lovelace: TOKEN_OUTPUT_LOVELACE, [this.unit]: this.input.quantity }, label: "token" }),
      ],
      { payer: this.input.wallet },
    );
    const held = built.outputs.reduce((s, o) => s + BigInt((o.value as unknown as Record<string, bigint>)[this.unit] ?? 0n), 0n);
    if (held !== this.input.quantity) throw new TestTokenError(`the tx outputs hold ${held} of the token, expected ${this.input.quantity}`);
    if (built.outputs.some((o) => o.address !== payer.changeAddress && BigInt((o.value as unknown as Record<string, bigint>)[this.unit] ?? 0n) > 0n)) throw new TestTokenError("the token would go to an address that is not the wallet");
    return built;
  }
}
