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
