import type { Credential, Plan, PlanRow } from "./types";
import { blake2b256Hex } from "./hash";

export const PLAN_SCHEMA = "vxfy.plan/1";
const HASH_PREFIX = "vxfy.plan/1\n";

export class PlanError extends Error {
  constructor(public issues: string[]) {
    super(`Invalid plan: ${issues.join("; ")}`);
    this.name = "PlanError";
  }
}

const HEX56 = /^[0-9a-f]{56}$/;
const ASSET_NAME = /^(?:[0-9a-f]{2}){0,32}$/;
const AMOUNT = /^[1-9][0-9]*$/;
const ID = /^[A-Za-z0-9_-]{1,64}$/; // ASCII only: bytewise order == JCS order

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function exactKeys(o: Obj, keys: string[], path: string, issues: string[]) {
  for (const k of Object.keys(o)) {
    if (!keys.includes(k)) issues.push(`${path}: unknown key "${k}"`);
  }
  for (const k of keys) {
    if (!(k in o)) issues.push(`${path}: missing key "${k}"`);
  }
}

function parseCredential(v: unknown, path: string, issues: string[]): Credential {
  const fallback: Credential = { kind: "key", hash: "" };
  if (!isObj(v)) {
    issues.push(`${path}: must be an object`);
    return fallback;
  }
  exactKeys(v, ["kind", "hash"], path, issues);
  if (v.kind !== "key" && v.kind !== "script") issues.push(`${path}.kind: must be "key" or "script"`);
  if (typeof v.hash !== "string" || !HEX56.test(v.hash)) issues.push(`${path}.hash: must be 56 lowercase hex chars`);
  return { kind: v.kind === "script" ? "script" : "key", hash: String(v.hash) };
}

function parseTime(v: unknown, path: string, issues: string[]): number {
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v <= 0) {
    issues.push(`${path}: must be a positive safe integer (ms)`);
    return 0;
  }
  return v;
}

function cmpBytes(a: string, b: string): number {
  // ids are ASCII (validated), so code-unit order == UTF-8 byte order
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Strict parse + validation. Rejects unknown keys (so identity labels can never
 * sneak into a public plan), null, floats, non-hex, duplicate ids and bad calendars.
 * Returns a normalized plan (allocations sorted by id).
 */
export function parsePlan(input: unknown): Plan {
  const issues: string[] = [];
  if (!isObj(input)) throw new PlanError(["plan must be a JSON object"]);
  exactKeys(input, ["schema", "network", "issuer", "allocations"], "plan", issues);
  if (input.schema !== PLAN_SCHEMA) issues.push(`schema: must be "${PLAN_SCHEMA}"`);
  if (input.network !== "preprod") issues.push(`network: must be "preprod"`);
  if (typeof input.issuer !== "string" || !HEX56.test(input.issuer)) issues.push("issuer: must be 56 lowercase hex chars");

  const rows: PlanRow[] = [];
  const seen = new Set<string>();
  if (!Array.isArray(input.allocations) || input.allocations.length === 0) {
    issues.push("allocations: must be a non-empty array");
  } else {
    input.allocations.forEach((raw, i) => {
      const p = `allocations[${i}]`;
      if (!isObj(raw)) {
        issues.push(`${p}: must be an object`);
        return;
      }
      exactKeys(raw, ["id", "beneficiary", "locker", "asset", "amount", "startTime", "endTime", "recoveryTime"], p, issues);
      const id = typeof raw.id === "string" && ID.test(raw.id) ? raw.id : "";
      if (!id) issues.push(`${p}.id: must match [A-Za-z0-9_-]{1,64}`);
      else if (seen.has(id)) issues.push(`${p}.id: duplicate row id "${id}"`);
      else seen.add(id);

      const beneficiary = parseCredential(raw.beneficiary, `${p}.beneficiary`, issues);
      const locker = parseCredential(raw.locker, `${p}.locker`, issues);

      let policyId = "";
      let assetName = "";
      if (!isObj(raw.asset)) issues.push(`${p}.asset: must be an object`);
      else {
        exactKeys(raw.asset, ["policyId", "assetName"], `${p}.asset`, issues);
        // ADA (lovelace) = empty policyId AND empty assetName, as in contracts-library's VestedAsset.
        if (typeof raw.asset.policyId !== "string" || !(raw.asset.policyId === "" || HEX56.test(raw.asset.policyId))) issues.push(`${p}.asset.policyId: must be 56 lowercase hex chars, or "" for ADA`);
        else policyId = raw.asset.policyId;
        if (typeof raw.asset.assetName !== "string" || !ASSET_NAME.test(raw.asset.assetName)) issues.push(`${p}.asset.assetName: must be lowercase hex, up to 32 bytes`);
        else assetName = raw.asset.assetName;
        if (policyId === "" && assetName !== "") issues.push(`${p}.asset: ADA must have an empty assetName`);
      }

      if (typeof raw.amount !== "string" || !AMOUNT.test(raw.amount)) issues.push(`${p}.amount: must be a positive decimal string without leading zeros`);
      const startTime = parseTime(raw.startTime, `${p}.startTime`, issues);
      const endTime = parseTime(raw.endTime, `${p}.endTime`, issues);
      const recoveryTime = parseTime(raw.recoveryTime, `${p}.recoveryTime`, issues);
      if (startTime && endTime && recoveryTime && !(startTime < endTime && endTime < recoveryTime)) {
        issues.push(`${p}: calendar must satisfy startTime < endTime < recoveryTime`);
      }
      rows.push({ id, beneficiary, locker, asset: { policyId, assetName }, amount: String(raw.amount), startTime, endTime, recoveryTime });
    });
  }

  if (issues.length) throw new PlanError(issues);
  rows.sort((a, b) => cmpBytes(a.id, b.id));
  return {
    schema: PLAN_SCHEMA,
    network: "preprod",
    issuer: input.issuer as string,
    allocations: rows,
  };
}

/** Deterministic JSON: object keys sorted, no whitespace. Only plain JSON values. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (isObj(value)) {
    const keys = Object.keys(value).sort(cmpBytes);
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/** Canonical form of a (validated) plan. Rows are sorted by id. */
export function canonicalizePlan(plan: Plan): string {
  const sorted = { ...plan, allocations: [...plan.allocations].sort((a, b) => cmpBytes(a.id, b.id)) };
  return canonicalJson(sorted);
}

/** Exact bytes that get hashed: "vxfy.plan/1\n" + canonical JSON, UTF-8, no BOM. */
export function planHashInput(plan: Plan): Uint8Array {
  return new TextEncoder().encode(HASH_PREFIX + canonicalizePlan(plan));
}

/** plan_hash = blake2b_256("vxfy.plan/1\n" || canonical JSON), 64 hex chars. */
export function planHash(plan: Plan): string {
  return blake2b256Hex(planHashInput(plan));
}

/** Parse + validate + hash from raw file text. Throws PlanError / SyntaxError. */
export function parseAndHashPlan(text: string): { plan: Plan; hash: string } {
  const plan = parsePlan(JSON.parse(text));
  return { plan, hash: planHash(plan) };
}
