// Decodes a vesting inline datum (CBOR hex from the indexer) back into a VestingDatum, and compares datums.
// Layout (library datum.ts): VestingDatum = Constr 0 [beneficiary, locker, [VestedAsset], start, end, recovery];
// Credential = Constr 0 [vkh] | Constr 1 [scripthash]; VestedAsset = Constr 0 [policyId, assetName, total].
import type { Credential, VestedAsset, VestingDatum } from "@contracts-library/meshjs";
import { deserializeDatum } from "@meshsdk/core";

type PJ = { constructor?: number | bigint; fields?: PJ[]; int?: number | bigint; bytes?: string; list?: PJ[] };

const constrOf = (v: PJ | undefined): number | null => (typeof v?.constructor === "number" || typeof v?.constructor === "bigint" ? Number(v.constructor) : null);
const bytes = (v: PJ | undefined, what: string): string => {
  if (typeof v?.bytes !== "string") throw new Error(`vesting datum: ${what} is not a byte string`);
  return v.bytes.toLowerCase();
};
const int = (v: PJ | undefined, what: string): bigint => {
  if (typeof v?.int !== "number" && typeof v?.int !== "bigint") throw new Error(`vesting datum: ${what} is not an integer`);
  return BigInt(v.int);
};
function credential(v: PJ | undefined, what: string): Credential {
  const c = constrOf(v);
  if (c !== 0 && c !== 1) throw new Error(`vesting datum: ${what} is not a credential`);
  return { kind: c === 0 ? "key" : "script", hash: bytes(v?.fields?.[0], `${what} hash`) };
}

export function decodeVestingDatum(cbor: string): VestingDatum {
  const json = deserializeDatum<PJ>(cbor);
  const f = json.fields ?? [];
  if (constrOf(json) !== 0 || f.length !== 6) throw new Error("vesting datum: unexpected shape");
  const list = f[2]?.list;
  if (!Array.isArray(list)) throw new Error("vesting datum: vesting bundle is not a list");
  const vesting: VestedAsset[] = list.map((a, i) => ({
    policyId: bytes(a.fields?.[0], `asset ${i} policy`),
    assetName: bytes(a.fields?.[1], `asset ${i} name`),
    total: int(a.fields?.[2], `asset ${i} total`),
  }));
  return {
    beneficiary: credential(f[0], "beneficiary"),
    locker: credential(f[1], "locker"),
    vesting,
    startTime: Number(int(f[3], "startTime")),
    endTime: Number(int(f[4], "endTime")),
    recoveryTime: Number(int(f[5], "recoveryTime")),
  };
}

const sameCred = (a: Credential, b: Credential) => a.kind === b.kind && a.hash.toLowerCase() === b.hash.toLowerCase();

/** Exact equality of every field (hex compared case-insensitively). */
export function sameDatum(a: VestingDatum, b: VestingDatum): boolean {
  return (
    sameCred(a.beneficiary, b.beneficiary) &&
    sameCred(a.locker, b.locker) &&
    a.startTime === b.startTime &&
    a.endTime === b.endTime &&
    a.recoveryTime === b.recoveryTime &&
    a.vesting.length === b.vesting.length &&
    a.vesting.every((x, i) => x.policyId.toLowerCase() === b.vesting[i].policyId.toLowerCase() && x.assetName.toLowerCase() === b.vesting[i].assetName.toLowerCase() && x.total === b.vesting[i].total)
  );
}
