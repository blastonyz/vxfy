import { existsSync } from "node:fs";

import { vestingScriptAddress } from "@contracts-library/meshjs";
import { MeshWallet, YaciProvider } from "@meshsdk/core";
import { config as loadDotenv } from "dotenv";
import { describe, expect, it } from "vitest";

import { resolveNetwork, topupOnDevnet, waitForTx } from "../node.js";
import { addressToCredential } from "../plan/address.js";
import { parsePlan } from "../plan/plan.js";
import { VestingFunder } from "./funder.js";
import { FundingLedger, MemoryStore } from "./ledger.js";

// Devnet integration for the funder (Yaci DevKit). Skips unless INDEXER_URL is set (just -f devnet/Justfile dev).
//   cd off-chain && npx vitest run src/funding/funder.integration.test.ts
for (const path of ["../.env", ".env.local", ".env"]) if (existsSync(path)) loadDotenv({ path, override: false });
const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();

(indexerUrl !== "" ? describe : describe.skip)("VestingFunder on a Yaci devnet", () => {
  it("funds each row exactly once, survives a reload, and cannot double-fund", async () => {
    const provider = new YaciProvider(indexerUrl, adminUrl);
    const brewed = MeshWallet.brew();
    const words = Array.isArray(brewed) ? brewed : String(brewed).split(" ");
    const wallet = new MeshWallet({ networkId: 0, fetcher: provider, submitter: provider, key: { type: "mnemonic", words } });
    await wallet.init();
    const me = await wallet.getChangeAddress();
    await topupOnDevnet(provider, me, "1000"); // Yaci topup is in ADA
    for (let i = 0; i < 60 && (await provider.fetchAddressUTxOs(me)).length === 0; i++) await new Promise((r) => setTimeout(r, 1000));

    const network = await resolveNetwork({ network: "preview", networkId: 0, provider: { kind: "yaci", url: indexerUrl, adminUrl }, mnemonic: words }, provider);
    const key = addressToCredential(me);
    const now = Date.now();
    const mk = (id: string, ada: number) => ({ id, beneficiary: key, locker: key, asset: { policyId: "", assetName: "" }, amount: String(ada * 1_000_000), startTime: now + 60_000, endTime: now + 600_000, recoveryTime: now + 1_200_000 });
    const plan = parsePlan({ schema: "vxfy.plan/1", network: "preprod", issuer: key.hash, allocations: [mk("g01", 50), mk("g02", 30)] });

    const store = new MemoryStore();
    const ids = plan.allocations.map((r) => r.id);
    const make = () => new VestingFunder({ provider, network, wallet, plan, ledger: FundingLedger.open(store, "11".repeat(32), ids), graceMs: 60_000 });
    const funder = make();

    // 1. Reservations: one tx, one dedicated UTxO per row.
    const reservation = await funder.buildReservationTx();
    await reservation.sign();
    await reservation.submit();
    await waitForTx(provider, reservation.txHash);

    // 2. Fund every row.
    const first = await funder.fundAll();
    expect(first.every((r) => r.sentTx)).toBe(true);
    for (const r of first) await waitForTx(provider, r.sentTx!);

    // 3. Each row is confirmed with txHash#ix evidence; the lock holds exactly the planned amount.
    const vest = vestingScriptAddress(0);
    for (const row of plan.allocations) {
      const s = await funder.state(row.id);
      expect(s.kind).toBe("confirmed");
      if (s.kind !== "confirmed") continue;
      const outs = await provider.fetchUTxOs(s.evidence.txHash);
      const lock = outs.find((u) => u.output.address === vest && u.output.plutusData);
      expect(lock?.output.amount.find((a) => a.unit === "lovelace")?.quantity).toBe(row.amount);
    }

    // 4. "Reload" (fresh funder, same ledger file) and "retry": nothing is sent again.
    const again = await make().fundAll();
    expect(again.every((r) => r.sentTx === undefined)).toBe(true);

    // 5. Even forcing a rebuild cannot double-fund: the reserved input is already spent.
    await expect(make().buildRowTx("g01")).rejects.toThrow(/not visible in the wallet/);
  }, 600_000);
});
