// Wire format between the Next route handler (server, holds the key) and the browser provider.
export interface WireAmount { unit: string; quantity: string }
export interface WireOutput {
  index: number;
  address: string;
  /** Inline datum, CBOR hex; null if the output has none. */
  inlineDatum: string | null;
  amount: WireAmount[];
}
export interface WireTx {
  txHash: string;
  /** Height of the block that includes the tx. "Confirmed" = included in a block (no depth threshold). */
  blockHeight: number;
  outputs: WireOutput[];
}

export const TX_HASH_RE = /^[0-9a-f]{64}$/;

export const POLICY_ID_RE = /^[0-9a-f]{56}$/;
/** unit = policy id (28 bytes) + asset name (0..32 bytes), lowercase hex: 56..120 chars. */
export const UNIT_RE = /^[0-9a-f]{56}(?:[0-9a-f]{2}){0,32}$/;

/** Answer of /api/chain/asset/<unit>: normalized, never the raw upstream body. */
export interface WireAsset {
  unit: string;
  /** false = the provider answered 404 (the asset was never minted). A burned asset still exists with quantity "0". */
  exists: boolean;
  /** Current circulating quantity ("0" when exists is false). */
  quantity: string;
  /** Tx that minted it first (64 hex), when the provider says so. */
  mintTxHash?: string;
}
