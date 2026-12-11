// Claim builder: the beneficiary withdraws what has vested of ONE plan row.
//  - findGrantUtxo: the unspent vesting UTxO whose address and inline datum equal the plan row exactly.
//  - planClaim: pure checks + claimParts (no network): rejects a UTxO that is not the row's, a schedule
//    with nothing vested, and a UTxO holding unlisted assets.
//  - buildClaim: builds the tx with the beneficiary wallet as payer and checks the result BEFORE signing.
// No ledger is needed: the chain is the state. A retry after a timeout recomputes from what is still locked,
// and spending the same script UTxO twice is a double spend, so two claims can never both land.
import { claimParts, vestingScriptAddress, type VestingDatum } from "@contracts-library/meshjs";
import { TxBuilder, type BuiltTx, type IFetcher, type ISubmitter, type NetworkInput, type TxWallet, type UTxO } from "@meshsdk/core";
import { MIN_UTXO_LOVELACE, rowToDatum } from "../funding/mapping.js";
import { addressToCredential } from "../plan/address.js";
import type { PlanRow } from "../plan/types.js";
import { computeAccrual, NothingToClaimError, type Accrual, type Amounts } from "./accrual.js";
import { decodeVestingDatum, sameDatum } from "./datum.js";

export interface UtxoRef {
  txHash: string;
  outputIndex: number;
}

const heldOf = (u: UTxO): Amounts => {
  const out: Amounts = {};
  for (const a of u.output.amount) out[a.unit] = (out[a.unit] ?? 0n) + BigInt(a.quantity);
  return out;
};
const refText = (r: UtxoRef) => `${r.txHash}#${r.outputIndex}`;

/**
 * The unspent vesting UTxO that belongs to this row. Matching is by script address + exact inline datum, so a
 * UTxO that merely sits at the script address (another grant, a stray lock) is never selected. Without `ref`, more
 * than one match is ambiguous and throws; pass the `txHash#ix` to disambiguate.
 */
export async function findGrantUtxo(provider: Pick<IFetcher, "fetchAddressUTxOs">, row: PlanRow, networkId: 0 | 1 = 0, ref?: UtxoRef): Promise<UTxO> {
  const address = vestingScriptAddress(networkId);
  const expected = rowToDatum(row);
  const all = await provider.fetchAddressUTxOs(address);
  const matches = all.filter((u) => {
    if (!u.output.plutusData) return false;
    try {
      return sameDatum(decodeVestingDatum(u.output.plutusData), expected);
    } catch {
      return false;
    }
  });
  if (ref) {
    const hit = matches.find((u) => u.input.txHash === ref.txHash && u.input.outputIndex === ref.outputIndex);
    if (!hit) throw new Error(`${row.id}: ${refText(ref)} is not an unspent vesting UTxO with this row's terms (already spent, not confirmed yet, or a different grant)`);
    return hit;
  }
  if (matches.length === 0) throw new Error(`${row.id}: no unspent vesting UTxO matches this row's terms (not funded yet, not confirmed yet, or already fully claimed)`);
  if (matches.length > 1) throw new Error(`${row.id}: ${matches.length} UTxOs match this row's terms (${matches.map((u) => refText(u.input)).join(", ")}); pass one explicitly`);
  return matches[0];
}

export interface PlanClaimInput {
  row: PlanRow;
  utxo: UTxO;
  /** POSIX ms the tx is valid from = the "now" the vested amount is computed at. Use the chain's time, never ahead of it. */
  validFrom: number;
  networkId?: 0 | 1;
  minUtxoLovelace?: bigint;
}

/** Everything that can be decided without the network. */
export function planClaim(input: PlanClaimInput): { datum: VestingDatum; accrual: Accrual; parts: ReturnType<typeof claimParts> } {
  const { row, utxo, validFrom } = input;
  const min = input.minUtxoLovelace ?? MIN_UTXO_LOVELACE;
  if (row.beneficiary.kind !== "key") throw new Error(`${row.id}: script beneficiaries need an authorizer; only key beneficiaries are supported here`);
  if (utxo.output.address !== vestingScriptAddress(input.networkId ?? 0)) throw new Error(`${row.id}: the UTxO is not at the vesting script address`);
  if (!utxo.output.plutusData) throw new Error(`${row.id}: the UTxO has no inline datum`);
  const datum = decodeVestingDatum(utxo.output.plutusData);
  if (!sameDatum(datum, rowToDatum(row))) throw new Error(`${row.id}: the UTxO's datum differs from the plan row (not this grant)`);

  const accrual = computeAccrual(datum, heldOf(utxo), validFrom, min);
  if (accrual.nothingToClaim) {
    const when = validFrom <= datum.startTime ? `vesting starts at ${new Date(datum.startTime).toISOString()}` : "everything vested so far is already claimed";
    throw new NothingToClaimError(`${row.id}: nothing to claim (${when})`);
  }
  const parts = claimParts({ vestingUtxo: utxo, datum, validFrom, minUtxoLovelace: min });
  return { datum, accrual, parts };
}

export interface BuildClaimInput {
  provider: IFetcher & ISubmitter;
  network: NetworkInput;
  /** The beneficiary's wallet: it pays the fee and collateral and receives the claimed value. */
  wallet: TxWallet;
  row: PlanRow;
  validFrom: number;
  /** Pick a specific UTxO when several match. */
  utxo?: UtxoRef;
  networkId?: 0 | 1;
  minUtxoLovelace?: bigint;
}

export interface BuiltClaim {
  built: BuiltTx;
  accrual: Accrual;
  utxo: UTxO;
  /** The continuing lock (what stays vesting), as txHash#ix once the tx lands; absent when fully vested. */
  continuingOutputIndex?: number;
}

export async function buildClaim(input: BuildClaimInput): Promise<BuiltClaim> {
  const { row, wallet, provider } = input;
  const networkId = input.networkId ?? 0;
  const builder = new TxBuilder({ network: input.network, provider });
  const { changeAddress } = await builder.readPayer(wallet);
  const me = addressToCredential(changeAddress);
  if (me.kind !== "key" || me.hash !== row.beneficiary.hash) throw new Error(`${row.id}: this wallet is not the grant's beneficiary`);

  const utxo = await findGrantUtxo(provider, row, networkId, input.utxo);
  const { accrual, parts } = planClaim({ row, utxo, validFrom: input.validFrom, networkId, minUtxoLovelace: input.minUtxoLovelace });
  const built = await builder.build(parts, { payer: wallet });

  // Guards BEFORE anything is signed or sent.
  const spent = built.inputs.filter((i) => i.txHash === utxo.input.txHash && i.outputIndex === utxo.input.outputIndex);
  if (spent.length !== 1) throw new Error(`${row.id}: the tx does not spend the grant UTxO exactly once`);
  const vestingAddress = vestingScriptAddress(networkId);
  const locks = built.outputs.filter((o) => o.address === vestingAddress);
  const expectContinuing = !accrual.fullyVested;
  if (locks.length !== (expectContinuing ? 1 : 0)) throw new Error(`${row.id}: expected ${expectContinuing ? 1 : 0} continuing lock output(s), got ${locks.length}`);
  if (expectContinuing) {
    const value = locks[0].value as unknown as Record<string, bigint>;
    for (const [unit, qty] of Object.entries(accrual.locked)) {
      if (BigInt(value[unit] ?? 0n) !== qty) throw new Error(`${row.id}: continuing lock holds ${value[unit] ?? 0n} of ${unit}, schedule requires exactly ${qty}`);
    }
  }
  return { built, accrual, utxo, continuingOutputIndex: locks[0]?.outputIndex };
}
