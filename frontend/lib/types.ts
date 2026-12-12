// Shared types for the Vxfy frontend. Mirrors PRD Part 3 section 3 (plan JSON).

export type Credential = { kind: "key" | "script"; hash: string };
export type AssetId = { policyId: string; assetName: string };

/** One grant. Maps 1:1 to the on-chain VestingDatum. Times are POSIX ms. */
export interface PlanRow {
  id: string;
  beneficiary: Credential;
  locker: Credential;
  asset: AssetId;
  /** Decimal string in base units (no leading zeros, > 0). */
  amount: string;
  startTime: number;
  endTime: number;
  recoveryTime: number;
}

export interface Plan {
  schema: "vxfy.plan/1";
  network: "preprod";
  issuer: string;
  allocations: PlanRow[];
}

export type RowStatus = "confirmed" | "pending" | "insufficient";
export type PendingSubstatus = "pending_funding" | "tx_submitted";

/** Unique reference to an output: txHash#outputIndex. */
export interface Evidence {
  txHash: string;
  outputIndex: number;
}

export interface RowReport {
  rowId: string;
  status: RowStatus;
  substatus?: PendingSubstatus;
  evidence?: Evidence;
  /** Why the row is not confirmed (or what is missing). */
  reason?: string;
  warnings: string[];
}

export interface RowCoverage {
  confirmed: number;
  total: number;
  /** Percent, one decimal (66.7). */
  pct: number;
}

export interface AssetCoverage {
  asset: AssetId;
  funded: bigint;
  committed: bigint;
  pct: number;
}

/** Two DIFFERENT measures (PRD decision 5): rows confirmed, and amount funded. */
export interface Coverage {
  rows: RowCoverage;
  /** One entry per asset: different assets are never summed. */
  amounts: AssetCoverage[];
}

/** Decoded inline datum of a vesting output, normalized for comparison. */
export interface DecodedDatum {
  beneficiary: Credential;
  locker: Credential;
  asset: AssetId;
  total: string;
  startTime: number;
  endTime: number;
  recoveryTime: number;
}

/** What a chain provider returns for one output at the vesting script. */
export interface ChainOutput {
  txHash: string;
  outputIndex: number;
  /** Full bech32 address, including the stake credential. */
  address: string;
  /** null = no inline datum or not decodable. */
  datum: DecodedDatum | null;
  /** Exact quantity of the scheduled asset held by the output (base units). */
  quantity: string;
}

export type TxStatus = "confirmed" | "pending" | "not_found";

/** An output at the vesting script that no plan row accounts for (e.g. funded with another schedule, or a duplicate). */
export interface StrayOutput {
  evidence: Evidence;
  /** Closest plan row, if any. */
  rowId?: string;
  reason: string;
  /** From the datum, when readable: the locker can recover it only after this (POSIX ms). */
  recoveryTime?: number;
}

/** State of the commitment receipt (vxfy_commitment) for a plan hash. "unknown" is a provider problem, never "absent". */
export type ReceiptReport =
  | { status: "not-configured"; reason?: string }
  | { status: "not-checked" }
  | { status: "absent"; policyId: string; assetName: string }
  | { status: "found"; policyId: string; assetName: string; mintTxHash?: string }
  | { status: "mismatch"; policyId: string; assetName: string; quantity: string; reason: string }
  | { status: "unknown"; reason: string };
