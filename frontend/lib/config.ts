// Public (non-secret) config. NEXT_PUBLIC_* vars are inlined at build time.
export const NETWORK = process.env.NEXT_PUBLIC_CARDANO_NETWORK ?? "preprod";
export const PROVIDER_KIND = process.env.NEXT_PUBLIC_PROVIDER ?? "mock";
/** Stable URL of the plan JSON used by /verify. Mock: a file under public/. */
export const PLAN_URL = process.env.NEXT_PUBLIC_PLAN_URL ?? "/demo-plan.json";
/** Display decimals of the demo asset (mUSD). Real: read from asset metadata. */
export const ASSET_DECIMALS = 6;
/** Mock scenario: "wrong-schedule" = the last grant was funded with another calendar (demo v2); "partial" = it was never funded. */
export const MOCK_SCENARIO: "partial" | "wrong-schedule" =
  process.env.NEXT_PUBLIC_MOCK_SCENARIO === "partial" ? "partial" : "wrong-schedule";

/** Same-origin read proxy (holds the provider key server-side). */
export const CHAIN_API_BASE = process.env.NEXT_PUBLIC_CHAIN_API ?? "/api/chain";
/** Public bech32 address of the vesting script on preprod (payment + stake credential). Required for provider "blockfrost". */
export const LOCK_ADDRESS = process.env.NEXT_PUBLIC_LOCK_ADDRESS ?? "";
/** Optional: tx refs ("hash#ix,hash#ix") of a real funded campaign, shown as the demo link on the home page when the provider is not the mock. */
export const DEMO_TX_REFS = process.env.NEXT_PUBLIC_DEMO_TX_REFS ?? "";

/**
 * Policy ID (56 hex) of the vxfy_commitment receipt of THIS deployment. Empty = receipt check not configured.
 * The receipt is the asset policyId + planHash (asset name = the 32-byte plan hash), quantity exactly 1.
 */
export const RECEIPT_POLICY_ID = (process.env.NEXT_PUBLIC_RECEIPT_POLICY_ID ?? "").trim().toLowerCase();
/** Block explorer tx page for the configured network (links only; never used as a data source). */
export const EXPLORER_TX_URL = `https://${NETWORK === "mainnet" ? "" : NETWORK + "."}cardanoscan.io/transaction/`;
