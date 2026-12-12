// Form -> demo-server plan request, and the check of what the server sends back.
// Beneficiaries b1/b2 are demo wallets that the server holds; anything else must be a preprod address.
import type { PlanRequest, PlanResponse, PlanRowRequest, UnitKind } from "./demoClient";
import { parseUnits } from "./format";
import { addressToCredential } from "./address";
import { canonicalizePlan, parseAndHashPlan } from "./plan";
import type { Plan } from "./types";

export interface FormRow {
  beneficiary: string;
  unit: UnitKind;
  amount: string;
  endsAfterMin: string;
}
export interface FormState {
  rows: FormRow[];
  startInMin: string;
  recoveryAfterMin: string;
}

export const MAX_ROWS = 10;

export const DEFAULT_FORM: FormState = {
  rows: [
    { beneficiary: "b1", unit: "ada", amount: "40", endsAfterMin: "1" },
    { beneficiary: "b2", unit: "ada", amount: "30", endsAfterMin: "2" },
  ],
  startInMin: "4",
  recoveryAfterMin: "20",
};

const MIN_ADA = 2n * 1_000_000n; // a lock below this cannot hold its own min-ADA

function posNumber(text: string): number | null {
  if (!/^\d+(\.\d+)?$/.test(text.trim())) return null;
  const n = Number(text);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export type FormResult = { ok: true; request: PlanRequest } | { ok: false; errors: string[] };

export function validateForm(form: FormState): FormResult {
  const errors: string[] = [];
  if (form.rows.length === 0) errors.push("Add at least one row.");
  if (form.rows.length > MAX_ROWS) errors.push(`At most ${MAX_ROWS} rows in the demo.`);

  const startIn = Number(form.startInMin);
  if (form.startInMin.trim() === "" || !Number.isFinite(startIn) || startIn < 0) errors.push("Start in (minutes) must be 0 or more.");
  const recovery = posNumber(form.recoveryAfterMin);
  if (recovery === null) errors.push("Recovery after (minutes) must be a positive number.");

  const seen = new Set<string>();
  const rows: PlanRowRequest[] = [];
  let maxEnd = 0;
  form.rows.forEach((r, i) => {
    const label = `Row g${String(i + 1).padStart(2, "0")}`;
    const who = r.beneficiary.trim();
    if (who !== "b1" && who !== "b2") {
      try {
        if (!who.startsWith("addr_test1")) throw new Error("not a testnet address");
        if (addressToCredential(who).kind !== "key") throw new Error("needs a key address");
      } catch {
        errors.push(`${label}: beneficiary must be b1, b2 or a valid preprod address (addr_test1...).`);
      }
    }
    if (seen.has(who)) errors.push(`${label}: beneficiary ${who.length > 14 ? who.slice(0, 14) + "..." : who} already has a row (one lock per beneficiary).`);
    seen.add(who);

    const amount = r.amount.trim();
    if (r.unit === "ada") {
      const base = parseUnits(amount);
      if (base === null) errors.push(`${label}: ADA amount must be a decimal with at most 6 decimals.`);
      else if (base < MIN_ADA) errors.push(`${label}: ADA amount must be at least 2 ADA.`);
    } else if (!/^[1-9]\d*$/.test(amount)) {
      errors.push(`${label}: tUSDM amount must be a positive integer in base units (no decimals).`);
    }

    const end = posNumber(r.endsAfterMin);
    if (end === null) errors.push(`${label}: end (minutes after start) must be a positive number.`);
    else maxEnd = Math.max(maxEnd, end);

    rows.push({ id: `g${String(i + 1).padStart(2, "0")}`, beneficiary: who, unit: r.unit, amount, endsAfterMin: end ?? 0 });
  });
  if (recovery !== null && maxEnd > 0 && recovery <= 0) errors.push("Recovery must come after the last end.");

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, request: { rows, startInMin: startIn, recoveryAfterMin: recovery! } };
}

export interface CheckedPlan {
  plan: Plan;
  hash: string;
  /** Canonical JSON recomputed HERE (what is hashed, after the schema prefix). */
  canonical: string;
  /** The plan file as it should be downloaded. */
  file: string;
  warnings: string[];
}

/** Never trusts the server's hash: recomputes it from the plan it sent and refuses a mismatch. */
export function checkServerPlan(resp: PlanResponse): CheckedPlan {
  if (!resp || typeof resp.hash !== "string" || resp.plan === null || typeof resp.plan !== "object") {
    throw new Error("The demo server sent an incomplete plan.");
  }
  const { plan, hash } = parseAndHashPlan(JSON.stringify(resp.plan));
  if (hash !== resp.hash.toLowerCase()) {
    throw new Error(`The server's plan hash (${resp.hash}) does not match the plan it sent (${hash}). Do not use this plan.`);
  }
  const canonical = canonicalizePlan(plan);
  const warnings = resp.canonical !== undefined && resp.canonical !== canonical ? ["The server's canonical text differs from the one computed here; the hash above is the local one."] : [];
  return { plan, hash, canonical, file: JSON.stringify(plan, null, 2) + "\n", warnings };
}
