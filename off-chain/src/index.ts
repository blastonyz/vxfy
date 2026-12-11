// Library entry point. Re-exports the framework-agnostic core so the package
// can be imported from a backend or a frontend:
//
//   import { GiftCardContract, ProtocolSettings } from "vxfy-off-chain";
//
// Node-only helpers (reading the blueprint from disk, building a wallet from
// environment variables, persisting the Settings deployment) live behind the
// "vxfy-off-chain/node" subpath so they never reach a browser
// bundle.
export * from "./contract.js";
export * from "./settings.js";

// Plan schema, canonical hash and address parsing (GENERATED copy of frontend/lib; see scripts/sync-plan.mjs)
export { PLAN_SCHEMA, PlanError, canonicalizePlan, parseAndHashPlan, parsePlan, planHash, planHashInput } from "./plan/plan.js";
export { AddressError, addressToCredential, parseAddress, bech32Decode } from "./plan/address.js";
export type { Plan, PlanRow, Credential as PlanCredential, AssetId } from "./plan/types.js";

// Plan funding: reservations, per-row retry without duplicates, chain reconciliation
export * from "./funding/index.js";
