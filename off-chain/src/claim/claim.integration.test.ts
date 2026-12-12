import { existsSync } from "node:fs";

import { vestingScriptAddress } from "@contracts-library/meshjs";
import { MeshWallet, YaciProvider } from "@meshsdk/core";
import { config as loadDotenv } from "dotenv";
import { describe, expect, it } from "vitest";

import { VestingFunder } from "../funding/funder.js";
import { FundingLedger, MemoryStore } from "../funding/ledger.js";
import { resolveNetwork, topupOnDevnet, waitForTx } from "../node.js";
import { addressToCredential } from "../plan/address.js";
import { parsePlan } from "../plan/plan.js";
import { chainTime } from "../settings.js";
import { NothingToClaimError } from "./accrual.js";
import { buildClaim, findGrantUtxo, planClaim } from "./claim.js";

// Devnet integration for the claim builder (Yaci DevKit). Skips unless INDEXER_URL is set (just -f devnet/Justfile dev).
//   cd off-chain && npx vitest run src/claim/claim.integration.test.ts
for (const path of ["../.env", ".env.local", ".env"]) if (existsSync(path)) loadDotenv({ path, override: false });
const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();

async function newWallet(provider: YaciProvider, ada?: string) {
  const brewed = MeshWallet.brew();
  const words = Array.isArray(brewed) ? brewed : String(brewed).split(" ");
  const wallet = new MeshWallet({ networkId: 0, fetcher: provider, submitter: provider, key: { type: "mnemonic", words } });
  await wallet.init();
  const address = await wallet.getChangeAddress();
  if (ada) {
    await topupOnDevnet(provider, address, ada);
    for (let i = 0; i < 60 && (await provider.fetchAddressUTxOs(address)).length === 0; i++) await new Promise((r) => setTimeout(r, 1000));
  }
  return { wallet, words, address };
}

(indexerUrl !== "" ? describe : describe.skip)("claim on a Yaci devnet", () => {
  it("a beneficiary claims the vested half; the lock keeps exactly the remainder; a stranger and a second immediate claim are refused", async () => {
    const provider = new YaciProvider(indexerUrl, adminUrl);
    const locker = await newWallet(provider, "1000");
    const beneficiary = await newWallet(provider, "100"); // pays fee + collateral
    const stranger = await newWallet(provider, "100");
    const network = await resolveNetwork({ network: "preview", networkId: 0, provider: { kind: "yaci", url: indexerUrl, adminUrl }, mnemonic: locker.words }, provider);

    // A grant that is already half vested on the chain's clock.
    const base = await chainTime(provider);
    const plan = parsePlan({
      schema: "vxfy.plan/1", network: "preprod", issuer: addressToCredential(locker.address).hash,
      allocations: [{
        id: "g01", beneficiary: addressToCredential(beneficiary.address), locker: addressToCredential(locker.address),
        asset: { policyId: "", assetName: "" }, amount: "50000000",
        startTime: base - 600_000, endTime: base + 600_000, recoveryTime: base + 1_200_000,
      }],
    });
    const row = plan.allocations[0];

    // Fund it with the real funder (reservation tx, then the lock tx).
    const funder = new VestingFunder({ provider, network, wallet: locker.wallet, plan, ledger: FundingLedger.open(new MemoryStore(), "22".repeat(32), ["g01"]), graceMs: 60_000 });
    const reservation = await funder.buildReservationTx();
    await reservation.sign();
    await reservation.submit();
    await waitForTx(provider, reservation.txHash);
    const funded = await funder.fundRow("g01");
    expect(funded.sentTx).toBeDefined();
    await waitForTx(provider, funded.sentTx!);

    // A wallet that is not the beneficiary cannot even build the claim.
    await expect(buildClaim({ provider, network, wallet: stranger.wallet, row, validFrom: await chainTime(provider) })).rejects.toThrow(/not the grant's beneficiary/);

    // The beneficiary claims: about half, the lock keeps exactly the schedule's remainder.
    const validFrom = await chainTime(provider);
    const { built, accrual, utxo } = await buildClaim({ provider, network, wallet: beneficiary.wallet, row, validFrom });
    expect(accrual.claimable.lovelace).toBeGreaterThan(20_000_000n);
    expect(accrual.claimable.lovelace! + accrual.locked.lovelace!).toBe(50_000_000n);
    await built.sign();
    await built.submit();
    await waitForTx(provider, built.txHash);

    // The old UTxO is gone; the continuing lock holds exactly accrual.locked and has the same datum.
    const next = await findGrantUtxo(provider, row, 0);
    expect(next.input.txHash).toBe(built.txHash);
    expect(next.input.txHash).not.toBe(utxo.input.txHash);
    expect(next.output.address).toBe(vestingScriptAddress(0));
    expect(BigInt(next.output.amount.find((a) => a.unit === "lovelace")!.quantity)).toBe(accrual.locked.lovelace);

    // Claiming again at the SAME instant pays nothing new (the arithmetic, not luck).
    expect(() => planClaim({ row, utxo: next, validFrom })).toThrow(NothingToClaimError);
  }, 600_000);
});
