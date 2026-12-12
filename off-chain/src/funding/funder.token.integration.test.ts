import { existsSync } from "node:fs";

import { vestingScriptAddress } from "@contracts-library/meshjs";
import { MeshWallet, mint, output, resolveNativeScriptHash, stringToHex, TxBuilder, YaciProvider } from "@meshsdk/core";
import { config as loadDotenv } from "dotenv";
import { describe, expect, it } from "vitest";

import { resolveNetwork, topupOnDevnet, waitForTx } from "../node.js";
import { addressToCredential } from "../plan/address.js";
import { parsePlan } from "../plan/plan.js";
import { VestingFunder } from "./funder.js";
import { FundingLedger, MemoryStore } from "./ledger.js";
import { TOKEN_LOCK_LOVELACE } from "./mapping.js";

// Devnet integration (Yaci DevKit) for NATIVE-TOKEN rows. Skips unless INDEXER_URL is set.
//   cd off-chain && npx vitest run src/funding/funder.token.integration.test.ts
// Mints a throwaway test token (native `sig` policy) on the devnet, then funds 2 token rows + 1 ADA row.
for (const path of ["../.env", ".env.local", ".env"]) if (existsSync(path)) loadDotenv({ path, override: false });
const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();

(indexerUrl !== "" ? describe : describe.skip)("VestingFunder with native-token rows on a Yaci devnet", () => {
  it("funds token + ADA rows with exact quantities, survives a reload, cannot double-fund", async () => {
    const provider = new YaciProvider(indexerUrl, adminUrl);
    const brewed = MeshWallet.brew();
    const words = Array.isArray(brewed) ? brewed : String(brewed).split(" ");
    const wallet = new MeshWallet({ networkId: 0, fetcher: provider, submitter: provider, key: { type: "mnemonic", words } });
    await wallet.init();
    const me = await wallet.getChangeAddress();
    await topupOnDevnet(provider, me, "1000");
    for (let i = 0; i < 60 && (await provider.fetchAddressUTxOs(me)).length === 0; i++) await new Promise((r) => setTimeout(r, 1000));

    const key = addressToCredential(me);

    // 0. Mint 1,000,000 units of a test token to ourselves.
    const nameHex = stringToHex("tUSDM");
    const policyId = resolveNativeScriptHash({ type: "sig", keyHash: key.hash });
    const network = await resolveNetwork({ network: "preview", networkId: 0, provider: { kind: "yaci", url: indexerUrl, adminUrl }, mnemonic: words }, provider);
    const mintBuilder = new TxBuilder({ network, provider });
    const mintTx = await mintBuilder.build(
      [
        mint.native({ script: { type: "sig", keyHash: key.hash }, assets: { [nameHex]: 1_000_000n } }),
        output({ address: me, value: { lovelace: 5_000_000n, [policyId + nameHex]: 1_000_000n } }),
      ],
      { payer: wallet },
    );
    await mintTx.sign();
    await mintTx.submit();
    await waitForTx(provider, mintTx.txHash);

    const now = Date.now();
    const tok = { policyId, assetName: nameHex };
    const mk = (id: string, amount: string, asset = tok) => ({ id, beneficiary: key, locker: key, asset, amount, startTime: now + 60_000, endTime: now + 600_000, recoveryTime: now + 1_200_000 });
    const plan = parsePlan({
      schema: "vxfy.plan/1", network: "preprod", issuer: key.hash,
      allocations: [mk("g01", "1000"), mk("g02", "250"), mk("g03", "30000000", { policyId: "", assetName: "" })],
    });
    const planUnit = (id: string) => (plan.allocations.find((r) => r.id === id)!.asset.policyId === "" ? "lovelace" : policyId + nameHex);

    const store = new MemoryStore();
    const ids = plan.allocations.map((r) => r.id);
    const make = () => new VestingFunder({ provider, network, wallet, plan, ledger: FundingLedger.open(store, "22".repeat(32), ids), graceMs: 60_000 });
    const funder = make();

    const reservation = await funder.buildReservationTx();
    await reservation.sign();
    await reservation.submit();
    await waitForTx(provider, reservation.txHash);

    const first = await funder.fundAll();
    expect(first.every((r) => r.sentTx)).toBe(true);
    for (const r of first) await waitForTx(provider, r.sentTx!);

    // Each lock holds EXACTLY the planned quantity of its own unit; token locks hold exactly TOKEN_LOCK_LOVELACE.
    const vest = vestingScriptAddress(0);
    for (const row of plan.allocations) {
      const s = await funder.state(row.id);
      expect(s.kind).toBe("confirmed");
      if (s.kind !== "confirmed") continue;
      const outs = await provider.fetchUTxOs(s.evidence.txHash);
      const lock = outs.find((u) => u.output.address === vest && u.output.plutusData);
      const unit = planUnit(row.id);
      expect(lock?.output.amount.find((a) => a.unit === unit)?.quantity).toBe(row.amount);
      if (unit !== "lovelace") {
        expect(lock?.output.amount.find((a) => a.unit === "lovelace")?.quantity).toBe(TOKEN_LOCK_LOVELACE.toString());
        expect(lock?.output.amount.length).toBe(2); // lovelace + the one token, nothing else
      }
    }

    // Reload + retry: nothing is sent again. A forced rebuild is rejected (reservation already spent).
    const again = await make().fundAll();
    expect(again.every((r) => r.sentTx === undefined)).toBe(true);
    await expect(make().buildRowTx("g01")).rejects.toThrow(/not visible in the wallet/);
  }, 900_000);
});
