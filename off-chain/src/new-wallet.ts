// Creates a THROWAWAY preprod wallet and stores its mnemonic in .env.local (gitignored).
// The mnemonic is never printed: only the address, so you can fund it from the faucet or from Lace.
//   npm run new-wallet
import { existsSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { MeshWallet } from "@meshsdk/core";

const FILE = ".env.local";
const has = existsSync(FILE) && /^MNEMONIC=\s*\S+/m.test(readFileSync(FILE, "utf8"));
if (has) {
  console.error(`${FILE} already has a MNEMONIC. Refusing to overwrite it (delete the line yourself if you really want a new wallet).`);
  process.exit(1);
}
const brewed = MeshWallet.brew();
const words = Array.isArray(brewed) ? brewed : String(brewed).split(" ");
const wallet = new MeshWallet({ networkId: 0, key: { type: "mnemonic", words } });
await wallet.init();
const address = await wallet.getChangeAddress();
if (!address.startsWith("addr_test1")) throw new Error(`unexpected address ${address}: not a testnet address`);

const line = `MNEMONIC=${words.join(" ")}\n`;
if (existsSync(FILE)) {
  const cur = readFileSync(FILE, "utf8");
  // Replace an empty MNEMONIC= line if present, else append.
  if (/^MNEMONIC=\s*$/m.test(cur)) writeFileSync(FILE, cur.replace(/^MNEMONIC=\s*$/m, line.trimEnd()));
  else appendFileSync(FILE, (cur.endsWith("\n") ? "" : "\n") + line);
} else writeFileSync(FILE, line, { mode: 0o600 });

console.log(`Wallet created. Mnemonic saved in off-chain/${FILE} (gitignored, not shown).`);
console.log(`Preprod address: ${address}`);
