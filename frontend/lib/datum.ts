import { decodePlutusData, type PData } from "./cbor";
import type { Credential, DecodedDatum } from "./types";

// VestingDatum layout (contracts-library-aiken v0.1.0, vesting/datum.js):
//   Credential   = Constr 0 [vkh] (key) | Constr 1 [scripthash] (script)
//   VestedAsset  = Constr 0 [policyId, assetName, total]
//   VestingDatum = Constr 0 [beneficiary, locker, [VestedAsset], startTime, endTime, recoveryTime]

const isBytes = (d: PData): d is { bytes: string } => typeof d === "object" && !Array.isArray(d) && "bytes" in d;
const isConstr = (d: PData): d is { constr: number; fields: PData[] } => typeof d === "object" && !Array.isArray(d) && "constr" in d;

function cred(d: PData): Credential {
  if (!isConstr(d) || (d.constr !== 0 && d.constr !== 1) || d.fields.length !== 1) throw new Error("bad credential");
  const h = d.fields[0];
  if (!isBytes(h) || h.bytes.length !== 56) throw new Error("bad credential hash");
  return { kind: d.constr === 0 ? "key" : "script", hash: h.bytes };
}

function time(d: PData): number {
  if (typeof d !== "bigint" || d < 0n || d > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("bad time");
  return Number(d);
}

/**
 * Inline datum (CBOR hex) -> normalized datum. null when it is not a single-asset VestingDatum
 * (anything else is "not decodable" for the verifier, never a guess).
 */
export function decodeVestingDatum(cborHex: string): DecodedDatum | null {
  try {
    const d = decodePlutusData(cborHex);
    if (!isConstr(d) || d.constr !== 0 || d.fields.length !== 6) return null;
    const [ben, locker, bundle, start, end, rec] = d.fields;
    if (!Array.isArray(bundle) || bundle.length !== 1) return null;
    const a = bundle[0];
    if (!isConstr(a) || a.constr !== 0 || a.fields.length !== 3) return null;
    const [policy, name, total] = a.fields;
    if (!isBytes(policy) || !isBytes(name) || typeof total !== "bigint" || total < 0n) return null;
    return {
      beneficiary: cred(ben),
      locker: cred(locker),
      asset: { policyId: policy.bytes, assetName: name.bytes },
      total: total.toString(),
      startTime: time(start),
      endTime: time(end),
      recoveryTime: time(rec),
    };
  } catch {
    return null;
  }
}
