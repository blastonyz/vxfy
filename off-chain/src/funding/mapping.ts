import { lockParts, type VestingDatum } from "@contracts-library/meshjs";
import type { PlanRow } from "../plan/types.js";

/** Floor for the lock output. ADA rows below it are rejected so "quantity == amount" stays exact. */
export const MIN_UTXO_LOVELACE = 2_000_000n;

/** Lovelace that travels next to the token in the lock of a TOKEN row (the library floors the ADA of a bundle without ADA to this). */
export const TOKEN_LOCK_LOVELACE = MIN_UTXO_LOVELACE;

const HEX56 = /^[0-9a-f]{56}$/;
const ASSET_NAME = /^([0-9a-f]{2}){0,32}$/;

export const isAdaRow = (r: PlanRow) => r.asset.policyId === "" && r.asset.assetName === "";

/** Mesh unit of the row's asset: "lovelace" for ADA, policyId + assetName (hex) for a token. */
export const unitOfRow = (r: PlanRow) => (isAdaRow(r) ? "lovelace" : r.asset.policyId + r.asset.assetName);

/** PlanRow -> on-chain VestingDatum (one asset in the bundle; ADA = empty policy and name). */
export function rowToDatum(row: PlanRow): VestingDatum {
  const cred = (c: PlanRow["beneficiary"]) => (c.kind === "key" ? ({ kind: "key", hash: c.hash } as const) : ({ kind: "script", hash: c.hash } as const));
  return {
    beneficiary: cred(row.beneficiary),
    locker: cred(row.locker),
    vesting: [{ policyId: row.asset.policyId, assetName: row.asset.assetName, total: BigInt(row.amount) }],
    startTime: row.startTime,
    endTime: row.endTime,
    recoveryTime: row.recoveryTime,
  };
}

/**
 * Parts of the lock transaction for one row (no script runs). Fails fast, BEFORE any
 * signature, on a row that would create a lock the verifier could never confirm.
 *  - ADA row: the lock holds exactly `amount` lovelace.
 *  - Token row: the lock holds exactly `amount` of the token plus TOKEN_LOCK_LOVELACE (min-UTxO), nothing else.
 */
export function lockPartsForRow(row: PlanRow, networkId: 0 | 1 = 0, minUtxoLovelace: bigint = MIN_UTXO_LOVELACE) {
  if (!(row.startTime < row.endTime && row.endTime < row.recoveryTime)) {
    throw new Error(`${row.id}: calendar must satisfy startTime < endTime < recoveryTime`);
  }
  if (!/^[1-9][0-9]*$/.test(row.amount)) throw new Error(`${row.id}: amount must be a positive integer string (got "${row.amount}")`);
  if (isAdaRow(row)) {
    if (BigInt(row.amount) < minUtxoLovelace) {
      throw new Error(`${row.id}: an ADA grant must be at least ${minUtxoLovelace} lovelace (min-UTxO floor)`);
    }
  } else if (!HEX56.test(row.asset.policyId) || !ASSET_NAME.test(row.asset.assetName)) {
    throw new Error(`${row.id}: token asset must be a 56-hex policyId and a lowercase-hex assetName of up to 32 bytes`);
  }
  return lockParts({ datum: rowToDatum(row), networkId, minUtxoLovelace });
}
