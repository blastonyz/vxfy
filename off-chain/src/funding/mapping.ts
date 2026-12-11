import { lockParts, type VestingDatum } from "@contracts-library/meshjs";
import type { PlanRow } from "../plan/types.js";

/** Floor for the lock output. ADA rows below it are rejected so "quantity == amount" stays exact. */
export const MIN_UTXO_LOVELACE = 2_000_000n;

const isAda = (r: PlanRow) => r.asset.policyId === "" && r.asset.assetName === "";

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
 */
export function lockPartsForRow(row: PlanRow, networkId: 0 | 1 = 0, minUtxoLovelace: bigint = MIN_UTXO_LOVELACE) {
  if (!(row.startTime < row.endTime && row.endTime < row.recoveryTime)) {
    throw new Error(`${row.id}: calendar must satisfy startTime < endTime < recoveryTime`);
  }
  if (isAda(row) && BigInt(row.amount) < minUtxoLovelace) {
    throw new Error(`${row.id}: an ADA grant must be at least ${minUtxoLovelace} lovelace (min-UTxO floor)`);
  }
  return lockParts({ datum: rowToDatum(row), networkId, minUtxoLovelace });
}
