import type { PlanRow } from "../plan/types.js";
import { RESERVE_BUFFER, reserveValue } from "./funder.js";

/** Lovelace kept aside for the reservation tx's own fee and its change output. */
export const PREFLIGHT_SLACK_LOVELACE = 2_000_000n;

export interface WalletUtxoLike {
  output: { amount: { unit: string; quantity: string }[] };
}
export interface Shortfall {
  unit: string;
  needed: bigint;
  have: bigint;
}

/** What the reservation tx must take from the wallet for these rows: lovelace (amounts + buffers + slack) and each token. */
export function reservationNeeds(rows: PlanRow[]): Map<string, bigint> {
  const needs = new Map<string, bigint>([["lovelace", PREFLIGHT_SLACK_LOVELACE]]);
  for (const r of rows) {
    for (const [unit, qty] of Object.entries(reserveValue(r))) needs.set(unit, (needs.get(unit) ?? 0n) + qty);
  }
  return needs;
}

/** Units for which the wallet holds less than the rows need. Empty = enough. */
export function walletShortfalls(rows: PlanRow[], utxos: WalletUtxoLike[]): Shortfall[] {
  const have = new Map<string, bigint>();
  for (const u of utxos) {
    for (const a of u.output.amount) {
      const unit = a.unit.toLowerCase();
      have.set(unit, (have.get(unit) ?? 0n) + BigInt(a.quantity));
    }
  }
  const out: Shortfall[] = [];
  for (const [unit, needed] of reservationNeeds(rows)) {
    const h = have.get(unit.toLowerCase()) ?? 0n;
    if (h < needed) out.push({ unit, needed, have: h });
  }
  return out;
}

/** Human message for fund-plan: one line per missing unit, base units for tokens and ADA for lovelace. */
export function describeShortfalls(shortfalls: Shortfall[]): string {
  return shortfalls
    .map((s) =>
      s.unit === "lovelace"
        ? `ADA: the wallet has ${Number(s.have) / 1e6} but the reservation needs ${Number(s.needed) / 1e6} (amounts + ${Number(RESERVE_BUFFER) / 1e6} ADA buffer per row + ${Number(PREFLIGHT_SLACK_LOVELACE) / 1e6} ADA for fee and change)`
        : `token ${s.unit}: the wallet has ${s.have} but the plan needs ${s.needed} (base units)`,
    )
    .join("\n");
}
