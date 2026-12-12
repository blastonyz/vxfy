// The vxfy_commitment minting policy with its four parameters applied, and the ids derived from it.
import {
  applyParamsToScript,
  builtinByteString,
  integer,
  outputReference,
  pubKeyAddress,
  resolveScriptHash,
} from "@meshsdk/core";
import { bundledBlueprint, findValidator, LANGUAGE_VERSION, type Blueprint } from "../contract.js";
import { parseAddress } from "../plan/address.js";
import { assertReceiptParams, ReceiptError, type ReceiptParams } from "./params.js";

export interface ReceiptScript {
  /** Parameterised script (CBOR hex), ready for `mint.plutus`. */
  code: string;
  policyId: string;
  version: typeof LANGUAGE_VERSION;
}

/**
 * The fee address as the Plutus `Address` the validator compares outputs against: payment key, plus the stake
 * credential when the address has one (base address). Enterprise addresses have none.
 */
export function feeAddressData(bech32: string) {
  const { payment, stake } = parseAddress(bech32);
  if (payment.kind !== "key") throw new ReceiptError("feeAddress must pay to a key hash, not a script");
  return pubKeyAddress(payment.hash, stake?.hash, stake?.kind === "script");
}

/** Applies (issuer, fee_address, fee_lovelace, seed), in the order the validator declares them. Pure. */
export function receiptScript(params: ReceiptParams, blueprint: Blueprint | null = bundledBlueprint): ReceiptScript {
  assertReceiptParams(params);
  if (blueprint === null) throw new ReceiptError("No blueprint bundled: run `just build-on-chain` and then the off-chain build");
  const raw = findValidator(blueprint, "vxfy_commitment.mint");
  const code = applyParamsToScript(
    raw,
    [
      builtinByteString(params.issuer),
      feeAddressData(params.feeAddress),
      integer(params.feeLovelace),
      outputReference(params.seed.txHash, params.seed.outputIndex),
    ],
    "JSON",
  );
  return { code, policyId: resolveScriptHash(code, LANGUAGE_VERSION), version: LANGUAGE_VERSION };
}
