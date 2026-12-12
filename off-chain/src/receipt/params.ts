// Parameters of the vxfy_commitment receipt policy, and the checks that run before anything is built.
// The four parameters are baked into the policy id (see on-chain/validators/vxfy_commitment.ak): a different
// issuer, fee address, fee or seed is a DIFFERENT policy, so they are validated once, here, and then frozen
// in the receipt ledger.
import { parseAddress } from "../plan/address.js";
import { planHash } from "../plan/plan.js";
import type { Plan } from "../plan/types.js";

export class ReceiptError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReceiptError";
  }
}

/** Default fee of the receipt (hypothesis for the preprod demo: 5 tADA). */
export const DEFAULT_FEE_LOVELACE = 5_000_000n;
/** Under this an output cannot exist (min-UTxO of a plain output is about 0.97 ADA), so a smaller fee is a mistake. */
export const MIN_FEE_LOVELACE = 1_000_000n;
/** Lovelace that travels with the receipt token (it needs its own min-UTxO). */
export const RECEIPT_OUTPUT_LOVELACE = 2_000_000n;

export interface SeedRef {
  txHash: string;
  outputIndex: number;
}

export interface ReceiptParams {
  /** Payment key hash (56 hex) that must sign: the plan's issuer. */
  issuer: string;
  /** Bech32 testnet address that receives the fee; a key (not script) payment credential. */
  feeAddress: string;
  /** The mint must pay at least this to feeAddress. */
  feeLovelace: bigint;
  /** The UTxO the mint spends: one-shot, so the policy can mint once. */
  seed: SeedRef;
}

const HEX56 = /^[0-9a-f]{56}$/;
const HEX64 = /^[0-9a-f]{64}$/;

/** Asset name of the receipt: the plan hash (64 hex = 32 bytes), always recomputed from the plan. */
export function assetNameForPlan(plan: Plan): string {
  return planHash(plan);
}

/** Throws unless the receipt params are well formed and for preprod. Pure. */
export function assertReceiptParams(p: ReceiptParams): void {
  if (!HEX56.test(p.issuer)) throw new ReceiptError("issuer must be a 56-char lowercase hex key hash");
  if (p.feeAddress !== p.feeAddress.toLowerCase()) throw new ReceiptError("feeAddress must be lowercase bech32");
  let kind: string;
  try {
    kind = parseAddress(p.feeAddress).payment.kind;
  } catch (e) {
    throw new ReceiptError(`feeAddress: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (kind !== "key") throw new ReceiptError("feeAddress must pay to a key hash, not a script");
  if (typeof p.feeLovelace !== "bigint" || p.feeLovelace < MIN_FEE_LOVELACE) {
    throw new ReceiptError(`feeLovelace must be at least ${MIN_FEE_LOVELACE} (a smaller output cannot exist)`);
  }
  if (!HEX64.test(p.seed.txHash) || !Number.isSafeInteger(p.seed.outputIndex) || p.seed.outputIndex < 0) {
    throw new ReceiptError("seed must be a txHash (64 lowercase hex) and a non-negative outputIndex");
  }
}

/** The receipt only exists on preprod. Use it on whatever the environment resolved to. */
export function assertPreprodEnv(env: { network: string; networkId: number }): void {
  if (env.network !== "preprod" || env.networkId !== 0) {
    throw new ReceiptError(`Refusing to run: CARDANO_NETWORK must be preprod (got "${env.network}", networkId ${env.networkId})`);
  }
}
