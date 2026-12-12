// POST /api/demo/plan: turns the form rows into a validated vxfy.plan/1. Pure (no network, no clock of its own):
// the server passes the wallet addresses and "now".
import { parseAmountsFlag } from "../funding/demo-flags.js";
import { addressToCredential } from "../plan/address.js";
import { canonicalizePlan, parseAndHashPlan, PlanError } from "../plan/plan.js";
import type { Plan, PlanRow } from "../plan/types.js";

/** The test stable token we hold on preprod (CIP-67 label 0014df10 + "tUSDM"). */
export const TUSDM = { policyId: "e675b46e4d2242c991a8932a99db3044e80515ae14b4c4ccf6b3f4c9", assetName: "0014df10745553444d" } as const;

export type DemoWalletKey = "funder" | "b1" | "b2";
export const BENEFICIARY_KEYS = ["b1", "b2"] as const;

export class BadRequest extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
    this.name = "BadRequest";
  }
}

export interface PlanRequestRow {
  id?: string;
  beneficiary: string;
  unit: "ada" | "tusdm";
  amount: string | number;
  endsAfterMin: number;
}
export interface PlanRequest {
  rows: PlanRequestRow[];
  startInMin: number;
  recoveryAfterMin: number;
}

const MIN = 60_000;
const MAX_ROWS = 10;

const num = (v: unknown, name: string, min: number, max: number, minExclusive = false): number => {
  if (typeof v !== "number" || !Number.isFinite(v)) throw new BadRequest(`${name} must be a number`);
  if (minExclusive ? v <= min : v < min) throw new BadRequest(`${name} must be ${minExclusive ? "greater than" : "at least"} ${min}`);
  if (v > max) throw new BadRequest(`${name} must be at most ${max}`);
  return v;
};

/** Validates the raw JSON body. Throws BadRequest with a message safe to show. */
export function parsePlanRequest(body: unknown): PlanRequest {
  if (typeof body !== "object" || body === null || Array.isArray(body)) throw new BadRequest("body must be a JSON object");
  const b = body as Record<string, unknown>;
  if (!Array.isArray(b.rows) || b.rows.length === 0) throw new BadRequest("rows must be a non-empty array");
  if (b.rows.length > MAX_ROWS) throw new BadRequest(`at most ${MAX_ROWS} rows`);
  const rows = b.rows.map((raw, i): PlanRequestRow => {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new BadRequest(`rows[${i}] must be an object`);
    const r = raw as Record<string, unknown>;
    if (r.id !== undefined && typeof r.id !== "string") throw new BadRequest(`rows[${i}].id must be a string`);
    if (typeof r.beneficiary !== "string" || r.beneficiary.trim() === "") throw new BadRequest(`rows[${i}].beneficiary must be "b1", "b2" or an addr_test1... address`);
    if (r.unit !== "ada" && r.unit !== "tusdm") throw new BadRequest(`rows[${i}].unit must be "ada" or "tusdm"`);
    if (typeof r.amount !== "string" && typeof r.amount !== "number") throw new BadRequest(`rows[${i}].amount must be a string or number`);
    return {
      id: r.id as string | undefined,
      beneficiary: r.beneficiary.trim(),
      unit: r.unit,
      amount: r.amount,
      endsAfterMin: num(r.endsAfterMin, `rows[${i}].endsAfterMin`, 0, 7 * 24 * 60, true),
    };
  });
  return {
    rows,
    startInMin: num(b.startInMin, "startInMin", 0, 24 * 60),
    recoveryAfterMin: num(b.recoveryAfterMin, "recoveryAfterMin", 0, 7 * 24 * 60, true),
  };
}

export interface BuiltPlan {
  plan: Plan;
  hash: string;
  canonical: string;
}

export function buildDemoPlan(req: PlanRequest, ctx: { addresses: Record<DemoWalletKey, string>; now: number }): BuiltPlan {
  const locker = addressToCredential(ctx.addresses.funder);
  if (locker.kind !== "key") throw new BadRequest("the funder wallet has no key payment credential");

  const start = Math.round(ctx.now + req.startInMin * MIN);
  const allocations: PlanRow[] = req.rows.map((r, i) => {
    let beneficiary;
    try {
      const addr = r.beneficiary === "b1" || r.beneficiary === "b2" ? ctx.addresses[r.beneficiary] : r.beneficiary;
      beneficiary = addressToCredential(addr);
    } catch (e) {
      throw new BadRequest(`rows[${i}].beneficiary: ${e instanceof Error ? e.message : "invalid address"}`);
    }
    let amount: string;
    try {
      // ADA with up to 6 decimals (>= 2 ADA min-UTxO), or token base units; integer math, never floats.
      [amount] = parseAmountsFlag(String(r.amount), r.unit === "ada" ? "ada" : "token");
    } catch (e) {
      throw new BadRequest(`rows[${i}].amount: ${e instanceof Error ? e.message : "invalid"}`);
    }
    const end = Math.round(start + r.endsAfterMin * MIN);
    return {
      id: r.id ?? `g${String(i + 1).padStart(2, "0")}`,
      beneficiary,
      locker,
      asset: r.unit === "ada" ? { policyId: "", assetName: "" } : { ...TUSDM },
      amount,
      startTime: start,
      endTime: end,
      recoveryTime: Math.round(end + req.recoveryAfterMin * MIN),
    };
  });

  const draft = { schema: "vxfy.plan/1", network: "preprod", issuer: locker.hash, allocations };
  try {
    const { plan, hash } = parseAndHashPlan(JSON.stringify(draft)); // validates: ids, calendar, duplicates
    return { plan, hash, canonical: canonicalizePlan(plan) };
  } catch (e) {
    if (e instanceof PlanError) throw new BadRequest(e.message);
    throw e;
  }
}
