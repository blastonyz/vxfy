// Pure linear-vesting arithmetic for a claim: what has vested, what must stay locked, what can be taken.
// Mirrors the library (vestedQuantity / requiredRemainder) and its continuing-output rule, including the
// min-ADA floor: the output that stays at the script always holds at least `minUtxoLovelace`, so the very
// last slice of an ADA grant that falls under the floor is NOT claimable until the grant is fully vested.
import { requiredRemainder, vestedQuantity, type VestingDatum } from "@contracts-library/meshjs";

/** unit -> quantity. ADA is "lovelace"; tokens are policyId + assetName (hex). */
export type Amounts = Record<string, bigint>;

export const assetUnit = (policyId: string, assetName: string) => (policyId === "" && assetName === "" ? "lovelace" : policyId + assetName);

export interface Accrual {
  /** POSIX ms the amounts were computed at (the tx validity start). */
  validFrom: number;
  /** Accrued so far per scheduled asset (floored), from the datum totals. */
  vested: Amounts;
  /** What the continuing output must hold (min-ADA floor included). Empty when fully vested. */
  locked: Amounts;
  /** What this claim would pay out: held - locked, positive entries only. */
  claimable: Amounts;
  fullyVested: boolean;
  nothingToClaim: boolean;
}

export class NothingToClaimError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NothingToClaimError";
  }
}

export function computeAccrual(datum: VestingDatum, held: Amounts, validFrom: number, minUtxoLovelace: bigint): Accrual {
  if (datum.startTime >= datum.endTime) throw new Error("Invalid schedule: startTime must be < endTime");
  const listed = new Set(datum.vesting.map((a) => assetUnit(a.policyId, a.assetName)));
  for (const unit of Object.keys(held)) {
    if (unit !== "lovelace" && !listed.has(unit)) throw new Error(`the UTxO holds an asset the schedule does not list (${unit}); refusing to claim it`);
  }

  const vested: Amounts = {};
  for (const a of datum.vesting) vested[assetUnit(a.policyId, a.assetName)] = vestedQuantity(a.total, datum.startTime, datum.endTime, validFrom);

  // Same rule as the library's continuing output: remainder per asset, ADA floored to min-UTxO.
  const remainder = requiredRemainder(datum, validFrom);
  const locked: Amounts = {};
  if (remainder.length > 0) {
    for (const r of remainder) {
      const unit = assetUnit(r.policyId, r.assetName);
      locked[unit] = unit === "lovelace" && r.total < minUtxoLovelace ? minUtxoLovelace : r.total;
    }
    if (locked.lovelace === undefined) locked.lovelace = minUtxoLovelace;
  }

  const claimable: Amounts = {};
  for (const [unit, qty] of Object.entries(held)) {
    const stay = locked[unit] ?? 0n;
    if (qty < stay) throw new Error(`the UTxO holds ${qty} of ${unit} but the schedule requires ${stay} to stay locked`);
    if (qty > stay) claimable[unit] = qty - stay;
  }
  return { validFrom, vested, locked, claimable, fullyVested: remainder.length === 0, nothingToClaim: Object.keys(claimable).length === 0 };
}
