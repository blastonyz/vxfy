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
