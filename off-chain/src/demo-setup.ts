// Prepares the demo wallets and prints ONLY addresses and balances (never a mnemonic).
//   npm run demo-setup
// Creates the two beneficiary wallets (b1, b2) if their env files do not exist yet. The files live OUTSIDE the repo
// (default ~/vxfy-bene/b1/.env.local and ~/vxfy-bene/b2/.env.local; override with DEMO_B1_ENV / DEMO_B2_ENV) and are
// never overwritten. Safe to run again: it only reports. Fund b1, b2 (and the funder) with preprod tADA from the faucet.
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { MeshWallet } from "@meshsdk/core";
import { defaultBenEnvFile, readMnemonicFile } from "./demo-server/config.js";
import { createWalletFromEnv, loadEnv } from "./node.js";

const r = loadEnv();
const addressOf = async (words: string[]) => {
  const w = new MeshWallet({ networkId: 0, key: { type: "mnemonic", words } });
  await w.init();
  const a = await w.getChangeAddress();
  if (!a.startsWith("addr_test1")) throw new Error(`unexpected address ${a}: not a testnet address`);
  return a;
};

const rows: { who: string; address: string; words: string[] }[] = [];
if (r.ok) rows.push({ who: "funder", address: await addressOf(r.env.mnemonic), words: r.env.mnemonic });
else console.log(`note: the funder is not configured (${r.missing.join(", ")}); only the beneficiary wallets are prepared`);

for (const who of ["b1", "b2"] as const) {
  const file = defaultBenEnvFile(who);
  if (!existsSync(file)) {
    const brewed = MeshWallet.brew();
    const words = Array.isArray(brewed) ? brewed : String(brewed).split(" ");
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(file, `MNEMONIC=${words.join(" ")}\n`, { mode: 0o600, flag: "wx" });
    try { chmodSync(file, 0o600); } catch { /* not supported on some mounts */ }
    console.log(`${who}: created a throwaway wallet (mnemonic saved outside the repo, not shown)`);
  }
  const words = readMnemonicFile(file, who);
  rows.push({ who, address: await addressOf(words), words });
}

if (new Set(rows.map((x) => x.address)).size !== rows.length) throw new Error("the demo wallets must be different wallets");

for (const x of rows) {
  let balance = "(balance not checked: set DEMETER_API_KEY and MNEMONIC in off-chain/.env.local)";
  if (r.ok) {
    try {
      const { provider } = await createWalletFromEnv({ ...r.env, mnemonic: x.words });
      const utxos = await provider.fetchAddressUTxOs(x.address);
      const held: Record<string, bigint> = {};
      for (const u of utxos) for (const a of u.output.amount) held[a.unit] = (held[a.unit] ?? 0n) + BigInt(a.quantity);
      const tokens = Object.keys(held).filter((k) => k !== "lovelace").length;
      balance = `${Number(held.lovelace ?? 0n) / 1e6} tADA${tokens ? `, ${tokens} native token(s)` : ""}`;
    } catch (e) {
      balance = `(balance check failed: ${e instanceof Error ? e.message.split("\n")[0] : "error"})`;
    }
  }
  console.log(`${x.who.padEnd(6)} ${x.address}\n       ${balance}`);
}
console.log("\nFund every address above from the PREPROD faucet (not Preview): about 20 tADA for b1 and b2 (fee and collateral), plenty for the funder.");
