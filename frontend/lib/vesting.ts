/**
 * Linear vesting. Same formula as `vestedQuantity` in @contracts-library/meshjs
 * (vesting/datum.js) and `vested_quantity` in the Aiken lib: floored BigInt
 * division, non-decreasing in `now`. Times are POSIX ms.
 *
 * Own copy on purpose: the frontend must not import off-chain internals
 * (node.ts uses node:fs). TODO(real): optionally cross-check against the
 * library export in a test once off-chain is a dependency.
 */
export function vestedQuantity(total: bigint, start: number, end: number, now: number): bigint {
  if (end <= start) throw new RangeError("vestedQuantity: end must be after start");
  if (now <= start) return 0n;
  if (now >= end) return total;
  return (total * BigInt(now - start)) / BigInt(end - start);
}

/** vested - already withdrawn (confirmed) - pending withdrawals, never negative. */
export function availableToWithdraw(
  total: bigint,
  withdrawn: bigint,
  start: number,
  end: number,
  now: number,
): bigint {
  const v = vestedQuantity(total, start, end, now) - withdrawn;
  return v > 0n ? v : 0n;
}
