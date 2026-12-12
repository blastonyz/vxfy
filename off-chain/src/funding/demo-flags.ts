// Parsers for the flags of make-demo-plan (kept apart so they can be unit-tested without running the script).

export interface AssetFlag {
  policyId: string;
  assetName: string;
}

/** `--asset <policyId>.<assetNameHex>`: 56 hex chars, then an optional dot and up to 32 bytes of hex (both lowercased). */
export function parseAssetFlag(text: string): AssetFlag {
  const m = /^([0-9a-fA-F]{56})(?:\.([0-9a-fA-F]*))?$/.exec(text.trim());
  if (!m) throw new Error(`--asset must be <policyId>.<assetNameHex>: 56 hex chars, a dot, then 0-32 bytes of hex (got "${text}")`);
  const assetName = (m[2] ?? "").toLowerCase();
  if (assetName.length % 2 !== 0) throw new Error(`--asset: the asset name must be whole bytes of hex (even number of digits), got ${assetName.length}`);
  if (assetName.length > 64) throw new Error("--asset: the asset name is at most 32 bytes (64 hex digits)");
  return { policyId: m[1].toLowerCase(), assetName };
}

/**
 * `--amounts a,b`: base units for a token (positive integers); ADA with up to 6 decimals for ADA (converted to
 * lovelace with integer math, never floats). ADA amounts must reach the 2 ADA min-UTxO floor.
 */
export function parseAmountsFlag(text: string, kind: "ada" | "token", minLovelace = 2_000_000n): string[] {
  const parts = text.split(",").map((p) => p.trim());
  if (parts.length === 0 || parts.some((p) => p === "")) throw new Error(`--amounts needs a comma-separated list like 50,30 (got "${text}")`);
  return parts.map((p) => {
    if (kind === "token") {
      if (!/^[1-9][0-9]*$/.test(p)) throw new Error(`--amounts: "${p}" is not a positive integer (token amounts are in base units)`);
      return p;
    }
    const m = /^(\d+)(?:\.(\d{1,6}))?$/.exec(p);
    if (!m) throw new Error(`--amounts: "${p}" is not an ADA amount (digits, up to 6 decimals)`);
    const lovelace = BigInt(m[1]) * 1_000_000n + BigInt((m[2] ?? "").padEnd(6, "0") || "0");
    if (lovelace < minLovelace) throw new Error(`--amounts: ${p} ADA is below the ${Number(minLovelace) / 1e6} ADA min-UTxO floor`);
    return lovelace.toString();
  });
}
