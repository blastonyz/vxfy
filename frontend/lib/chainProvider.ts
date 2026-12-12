import type { ChainOutput, Plan, PlanRow } from "./types";
import type { ChainProvider, FundingRecord, PendingWithdrawal, ReceiptLookup, VestingPosition } from "./provider";
import { TX_HASH_RE, type WireAsset, type WireOutput, type WireTx } from "./chainWire";
import { decodeVestingDatum } from "./datum";
import { receiptUnit } from "./verifier";

export interface ChainProviderOptions {
  /** Same-origin proxy that holds the provider key. Default "/api/chain". */
  baseUrl?: string;
  /** Full bech32 address of the vesting script (payment + stake credential) on preprod. */
  lockAddress: string;
  /** Policy ID (56 hex) of the receipt of this deployment. Empty/undefined = receipt lookup disabled. */
  receiptPolicyId?: string;
  fetchImpl?: typeof fetch;
}

/**
 * READ-ONLY provider over the same-origin proxy (app/api/chain/tx/[hash]). The browser never sees the
 * Blockfrost/Demeter key. Used by the public /verify page.
 *
 * Failure semantics (important): getTxOutputs returns null both for "tx not found / not in a block yet" and
 * for "provider unreachable or answered garbage". The verifier maps null to *unresolved*, i.e. status
 * "insufficient" (unknown), so an outage can never be read as "not funded". `lastError` says which one it was.
 */
export class ChainReadProvider implements ChainProvider {
  readonly kind = "blockfrost" as const;
  readonly lockAddress: string;
  /** Last provider failure (outage / bad answer). Cleared on the next successful read. */
  lastError: string | null = null;
  private baseUrl: string;
  private fetchImpl: typeof fetch;
  private receiptPolicyId: string;

  // The plan is accepted to keep the constructor shape of createProvider; reads do not depend on it.
  constructor(_plan: Plan, opts: ChainProviderOptions) {
    if (!opts.lockAddress) throw new Error("Chain provider needs the vesting script address (NEXT_PUBLIC_LOCK_ADDRESS).");
    this.lockAddress = opts.lockAddress;
    this.baseUrl = (opts.baseUrl ?? "/api/chain").replace(/\/+$/, "");
    this.fetchImpl = opts.fetchImpl ?? ((...a) => fetch(...a));
    this.receiptPolicyId = (opts.receiptPolicyId ?? "").trim().toLowerCase();
  }

  async getTxOutputs(txHash: string): Promise<ChainOutput[] | null> {
    const hash = txHash.toLowerCase();
    if (!TX_HASH_RE.test(hash)) return null;
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl}/tx/${hash}`, { cache: "no-store" });
    } catch (e) {
      this.lastError = `provider unreachable: ${e instanceof Error ? e.message : String(e)}`;
      return null;
    }
    if (res.status === 404) {
      this.lastError = null;
      return null; // genuinely not found / not in a block yet
    }
    if (!res.ok) {
      this.lastError = `provider error ${res.status}`;
      return null;
    }
    let wire: WireTx;
    try {
      wire = parseWire(await res.json(), hash);
    } catch (e) {
      this.lastError = `bad provider answer: ${e instanceof Error ? e.message : String(e)}`;
      return null;
    }
    this.lastError = null;
    return wire.outputs.map((o) => toChainOutput(hash, o));
  }

  /**
   * Receipt asset = receiptPolicyId + planHash (the asset name is the 32-byte plan hash). Failure semantics as
   * getTxOutputs: only an explicit exists:false answer means "absent"; every transport or shape problem is ok:false
   * (the verifier shows it as "unknown"), including an HTTP 404 from the proxy itself.
   */
  async getReceipt(planHash: string): Promise<ReceiptLookup | null> {
    if (!this.receiptPolicyId) return null;
    const unit = receiptUnit(this.receiptPolicyId, planHash);
    if (!unit) return { ok: false, error: "invalid receipt policy id or plan hash" };
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl}/asset/${unit}`, { cache: "no-store" });
    } catch (e) {
      this.lastError = `provider unreachable: ${e instanceof Error ? e.message : String(e)}`;
      return { ok: false, error: this.lastError };
    }
    if (!res.ok) {
      this.lastError = `provider error ${res.status}`;
      return { ok: false, error: this.lastError };
    }
    let w: Partial<WireAsset> | null;
    try {
      w = (await res.json()) as Partial<WireAsset> | null;
    } catch {
      this.lastError = "bad provider answer: invalid JSON";
      return { ok: false, error: this.lastError };
    }
    const okShape =
      !!w && w.unit === unit && typeof w.exists === "boolean" && typeof w.quantity === "string" && /^\d+$/.test(w.quantity) &&
      (w.mintTxHash === undefined || (typeof w.mintTxHash === "string" && TX_HASH_RE.test(w.mintTxHash)));
    if (!okShape) {
      this.lastError = "bad provider answer: unexpected shape";
      return { ok: false, error: this.lastError };
    }
    this.lastError = null;
    return w!.exists ? { ok: true, exists: true, unit, quantity: w!.quantity!, ...(w!.mintTxHash ? { mintTxHash: w!.mintTxHash } : {}) } : { ok: true, exists: false, unit };
  }

  // Funding records are not derivable from the chain without a wallet/plan context; /verify takes tx refs instead.
  async getFundingRecords(): Promise<FundingRecord[]> {
    return [];
  }
  async submitFunding(_row: PlanRow): Promise<FundingRecord> {
    throw new Error("Funding is not available in the browser yet. Fund with `npm run fund-plan` in off-chain/.");
  }
  async getVestingPosition(_row: PlanRow): Promise<VestingPosition> {
    throw new Error("Vesting position is not implemented for the chain provider yet.");
  }
  async submitWithdrawal(_row: PlanRow, _amount: bigint, _now: number): Promise<PendingWithdrawal> {
    throw new Error("Withdrawals are not implemented for the chain provider yet.");
  }
}

function parseWire(x: unknown, hash: string): WireTx {
  const w = x as Partial<WireTx> | null;
  if (!w || w.txHash !== hash || typeof w.blockHeight !== "number" || !Array.isArray(w.outputs)) throw new Error("unexpected shape");
  for (const o of w.outputs) {
    if (!o || typeof o.index !== "number" || typeof o.address !== "string" || !Array.isArray(o.amount) || (o.inlineDatum !== null && typeof o.inlineDatum !== "string")) {
      throw new Error("unexpected output shape");
    }
    for (const a of o.amount) if (typeof a?.unit !== "string" || !/^\d+$/.test(String(a?.quantity))) throw new Error("unexpected amount");
  }
  return w as WireTx;
}

/** Quantity of the datum's asset held by the output; "0" when the datum is not decodable (the verifier rejects it first). */
function toChainOutput(txHash: string, o: WireOutput): ChainOutput {
  const datum = o.inlineDatum ? decodeVestingDatum(o.inlineDatum) : null;
  let quantity = "0";
  if (datum) {
    const isAda = datum.asset.policyId === "" && datum.asset.assetName === "";
    const unit = isAda ? "lovelace" : datum.asset.policyId + datum.asset.assetName;
    quantity = o.amount.find((a) => a.unit === unit)?.quantity ?? "0";
  }
  return { txHash, outputIndex: o.index, address: o.address, datum, quantity };
}
