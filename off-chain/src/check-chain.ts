// Read-only connectivity check against the configured provider (no tx, no signature).
//   npm run check-chain
// Prints the network/tip, the funding wallet address and its ADA balance. Never prints secrets.
import { loadEnv, createWalletFromEnv } from "./node.js";

const r = loadEnv();
if (!r.ok) {
  console.error(`Missing configuration: ${r.missing.join(", ")}`);
  process.exit(1);
}
const { env } = r;
console.log(`network: ${env.network}  provider: ${env.provider.kind}  endpoint: ${env.provider.url.replace(/\/\/[^.]+\.(cardano-)/, "//<key>.$1")}`);
if (env.network !== "preprod") throw new Error(`CARDANO_NETWORK is "${env.network}", expected preprod`);

const { wallet, provider } = await createWalletFromEnv(env);
const address = await wallet.getChangeAddress();
if (!address.startsWith("addr_test1")) throw new Error("wallet address is not a testnet address");
const tip = await provider.get("blocks/latest");
console.log(`chain tip: block ${tip?.height} slot ${tip?.slot}`);
const utxos = await provider.fetchAddressUTxOs(address);
const lovelace = utxos.reduce((s, u) => s + BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0"), 0n);
console.log(`wallet: ${address}`);
console.log(`utxos: ${utxos.length}  balance: ${Number(lovelace) / 1e6} tADA`);
