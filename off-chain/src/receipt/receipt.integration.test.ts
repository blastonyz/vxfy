import { existsSync } from "node:fs";
import { MeshWallet, YaciProvider } from "@meshsdk/core";
import { config as loadDotenv } from "dotenv";
import { describe, expect, it } from "vitest";
import { resolveNetwork, topupOnDevnet, waitForTx } from "../node.js";
import { MemoryStore } from "../funding/ledger.js";
import { addressToCredential } from "../plan/address.js";
import { parsePlan, planHash } from "../plan/plan.js";
import { ReceiptLedger } from "./ledger.js";
import { pickSeed, ReceiptMinter } from "./minter.js";
import { reconcileReceipt } from "./reconcile.js";

// Devnet integration for the receipt (Yaci DevKit). Skips unless INDEXER_URL is set (just -f devnet/Justfile dev).
//   cd off-chain && npx vitest run src/receipt/receipt.integration.test.ts
for (const path of ["../.env", ".env.local", ".env"]) if (existsSync(path)) loadDotenv({ path, override: false });
const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();

(indexerUrl !== "" ? describe : describe.skip)("vxfy_commitment receipt on a Yaci devnet", () => {
  it("mints once, cannot mint again with the same seed, and burns with the issuer's signature", async () => {
    const provider = new YaciProvider(indexerUrl, adminUrl);
    const brewed = MeshWallet.brew();
    const words = Array.isArray(brewed) ? brewed : String(brewed).split(" ");
    const wallet = new MeshWallet({ networkId: 0, fetcher: provider, submitter: provider, key: { type: "mnemonic", words } });
    await wallet.init();
    const me = await wallet.getChangeAddress();
    await topupOnDevnet(provider, me, "1000");
    for (let i = 0; i < 60 && (await provider.fetchAddressUTxOs(me)).length === 0; i++) await new Promise((r) => setTimeout(r, 1000));
    const network = await resolveNetwork({ network: "preview", networkId: 0, provider: { kind: "yaci", url: indexerUrl, adminUrl }, mnemonic: words }, provider);

    const key = addressToCredential(me);
    const now = Date.now();
    const plan = parsePlan({ schema: "vxfy.plan/1", network: "preprod", issuer: key.hash, allocations: [{ id: "g01", beneficiary: key, locker: key, asset: { policyId: "", assetName: "" }, amount: "50000000", startTime: now + 60_000, endTime: now + 600_000, recoveryTime: now + 1_200_000 }] });
    const hash = planHash(plan);

    const utxos = (await provider.fetchAddressUTxOs(me)).map((u) => ({ txHash: u.input.txHash, outputIndex: u.input.outputIndex, address: u.output.address, value: Object.fromEntries(u.output.amount.map((a) => [a.unit, BigInt(a.quantity)])) as never }));
    const seed = pickSeed(utxos)!;
    const params = { issuer: key.hash, feeAddress: me, feeLovelace: 5_000_000n, seed: { txHash: seed.txHash, outputIndex: seed.outputIndex } };
    const ledger = ReceiptLedger.open(new MemoryStore(), hash);
    ledger.bind(params);
    const minter = new ReceiptMinter({ plan, params, wallet, provider, network });

    const built = await minter.buildMintTx();
    ledger.recordAttempt(built.txHash, Date.now());
    await built.sign();
    await built.submit();
    await waitForTx(provider, built.txHash, me);
    const state = await reconcileReceipt({ ledger, unit: minter.unit, chain: provider, ownAddress: me, now: Date.now() });
    expect(state.kind).toBe("confirmed");
    if (state.kind !== "confirmed") return;

    // The seed is spent: the same policy cannot mint again.
    await expect(minter.buildMintTx()).rejects.toThrow(/not visible in the wallet/);

    // Burn with the issuer's signature.
    const burn = await minter.buildBurnTx(state.evidence);
    await burn.sign();
    await burn.submit();
    await waitForTx(provider, burn.txHash, me);
  }, 600_000);
});
