// Builds the mint (and burn) of the vxfy_commitment receipt. Nothing here signs or sends: callers do, after
// recording the tx hash in the ledger.
import { guard, mint, output, spend, TxBuilder, type BuiltTx, type NetworkInput, type Provider, type TxWallet, type Utxo } from "@meshsdk/core";
import { mConStr0, mConStr1 } from "@meshsdk/core";
import { addressToCredential } from "../plan/address.js";
import type { Plan } from "../plan/types.js";
import { assetNameForPlan, assertReceiptParams, RECEIPT_OUTPUT_LOVELACE, ReceiptError, type ReceiptParams } from "./params.js";
import { receiptScript, type ReceiptScript } from "./script.js";

export interface MinterInput {
  plan: Plan;
  params: ReceiptParams;
  wallet: TxWallet;
  /** Either a provider + network (real run) or a ready TxBuilder (offline tests). */
  builder?: TxBuilder;
  provider?: Provider;
  network?: NetworkInput;
  script?: ReceiptScript;
}

const adaOnly = (u: Utxo) => Object.keys(u.value).every((k) => k === "lovelace");

/** The wallet UTxO to use as the one-shot seed: the largest ADA-only one. */
export function pickSeed(utxos: Utxo[]): Utxo | undefined {
  return utxos.filter(adaOnly).sort((a, b) => (a.value.lovelace === b.value.lovelace ? 0 : a.value.lovelace > b.value.lovelace ? -1 : 1))[0];
}

export class ReceiptMinter {
  readonly script: ReceiptScript;
  readonly assetNameHex: string;
  readonly unit: string;
  private readonly builder: TxBuilder;

  constructor(private readonly input: MinterInput) {
    assertReceiptParams(input.params);
    if (input.params.issuer !== input.plan.issuer) throw new ReceiptError("params.issuer is not the plan's issuer");
    this.script = input.script ?? receiptScript(input.params);
    this.assetNameHex = assetNameForPlan(input.plan);
    this.unit = this.script.policyId + this.assetNameHex;
    if (input.builder) this.builder = input.builder;
    else {
      if (!input.network) throw new ReceiptError("a network is needed to build");
      this.builder = new TxBuilder({ network: input.network, provider: input.provider });
    }
  }

  private async payer() {
    const payer = await this.builder.readPayer(this.input.wallet);
    const me = addressToCredential(payer.changeAddress);
    if (me.kind !== "key" || me.hash !== this.input.params.issuer) throw new ReceiptError("this wallet is not the plan's issuer: the receipt can only be signed by the issuer key");
    return payer;
  }

  /** Mint tx: spends the seed, is signed by the issuer, pays the fee, and puts the token (qty 1) in the issuer's wallet. */
  async buildMintTx(): Promise<BuiltTx> {
    const { params } = this.input;
    const payer = await this.payer();
    const seed = payer.utxos.find((u) => u.txHash === params.seed.txHash && u.outputIndex === params.seed.outputIndex);
    if (!seed) throw new ReceiptError(`seed ${params.seed.txHash}#${params.seed.outputIndex} is not visible in the wallet (not confirmed yet, or already spent)`);
    const parts = [
      spend.pubKey({ utxo: seed, label: "seed" }),
      guard.pubKey({ keyHash: params.issuer }),
      mint.plutus({
        script: { code: this.script.code, version: this.script.version },
        redeemer: { data: mConStr0([]) },
        assets: { [this.assetNameHex]: 1n },
      }),
      output({ address: params.feeAddress, value: { lovelace: params.feeLovelace }, label: "fee" }),
      output({ address: payer.changeAddress, value: { lovelace: RECEIPT_OUTPUT_LOVELACE, [this.unit]: 1n }, label: "receipt" }),
    ];
    const built = await this.builder.build(parts, { payer: this.input.wallet });

    // Guards BEFORE anything is signed or stored.
    if (built.inputs.filter((i) => i.txHash === params.seed.txHash && i.outputIndex === params.seed.outputIndex).length !== 1) throw new ReceiptError("the tx does not spend the seed exactly once");
    const holders = built.outputs.filter((o) => BigInt((o.value as unknown as Record<string, bigint>)[this.unit] ?? 0n) > 0n);
    if (holders.length !== 1 || BigInt((holders[0].value as unknown as Record<string, bigint>)[this.unit]) !== 1n) throw new ReceiptError(`expected exactly one output holding exactly one receipt token, got ${holders.length}`);
    const paid = built.outputs.filter((o) => o.address === params.feeAddress).reduce((s, o) => s + o.value.lovelace, 0n);
    if (paid < params.feeLovelace) throw new ReceiptError(`the tx pays ${paid} lovelace to the fee address, the policy requires ${params.feeLovelace}`);
    return built;
  }

  /** Burn tx: spends the output holding the token, needs the issuer's signature, burns exactly one. */
  async buildBurnTx(holder: { txHash: string; outputIndex: number }): Promise<BuiltTx> {
    const payer = await this.payer();
    const utxo = payer.utxos.find((u) => u.txHash === holder.txHash && u.outputIndex === holder.outputIndex);
    if (!utxo) throw new ReceiptError(`${holder.txHash}#${holder.outputIndex} is not visible in the wallet`);
    return this.builder.build(
      [
        spend.pubKey({ utxo, label: "receipt" }),
        guard.pubKey({ keyHash: this.input.params.issuer }),
        mint.plutus({
          script: { code: this.script.code, version: this.script.version },
          redeemer: { data: mConStr1([]) },
          assets: { [this.assetNameHex]: -1n },
        }),
      ],
      { payer: this.input.wallet },
    );
  }
}
