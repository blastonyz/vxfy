// Mints an own TEST native token on PREPROD (single-signature policy of this wallet, no timelock), to try
// token-row funding when no stable token is at hand.
//   npm run mint-test-token -- [--name vxTEST] [--quantity 1000000000] [--dry-run] [--env-file <path>]
// --dry-run builds and prints, without signing, sending or writing any file. Safe to re-run: it reconciles
// with the chain first and never mints a second time for the same name/quantity. The mnemonic is never printed.
import { createWalletFromEnv, FileStore, loadEnv, resolveNetwork, waitForTx } from "./node.js";
import { MemoryStore } from "./funding/ledger.js";
import { addressToCredential } from "./plan/address.js";
import { assertPreprodEnv, assertQuantity, assertTokenName, DEFAULT_QUANTITY, DEFAULT_TOKEN_NAME, nameToHex, reconcileTestToken, TestTokenError, TestTokenLedger, TestTokenMinter } from "./testtoken/index.js";

const args = process.argv.slice(2);
const flag = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const dryRun = args.includes("--dry-run");
const name = flag("--name") ?? DEFAULT_TOKEN_NAME;
const quantity = BigInt(flag("--quantity") ?? DEFAULT_QUANTITY);
assertTokenName(name);
assertQuantity(quantity);
const envFile = flag("--env-file");

const r = loadEnv(envFile ? [envFile, "../.env", ".env.local", ".env"] : undefined);
if (!r.ok) { console.error(`Missing configuration: ${r.missing.join(", ")}`); process.exit(1); }
const { env } = r;
assertPreprodEnv(env);

const { wallet, provider } = await createWalletFromEnv(env);
const me = await wallet.getChangeAddress();
if (!me.startsWith("addr_test1")) throw new Error("wallet address is not a testnet address");
const cred = addressToCredential(me);
if (cred.kind !== "key") throw new TestTokenError("the wallet address has no key payment credential");
const network = await resolveNetwork(env, provider);

const minter = new TestTokenMinter({ keyHash: cred.hash, name, quantity, wallet, provider, network });
const ledgerFile = "test-token-ledger.json";
const realStore = new FileStore(ledgerFile);
const store = dryRun ? new MemoryStore(realStore.read()) : realStore;
const ledger = TestTokenLedger.open(store, { policyId: minter.policyId, assetNameHex: minter.assetNameHex, quantity });
console.log(`wallet ${me}\ntoken ${name} (assetNameHex ${minter.assetNameHex})\npolicy id ${minter.policyId}\nquantity ${quantity}\nledger ${dryRun ? "(dry run, not written)" : ledgerFile}${dryRun ? "\nDRY RUN: nothing will be signed or sent" : ""}`);

const finish = (ev: { txHash: string; outputIndex: number }) => {
  const a = (quantity / 10n).toString(), b = (quantity / 20n).toString();
  console.log(`\nTOKEN CONFIRMED ${ev.txHash}#${ev.outputIndex}\npolicyId     ${minter.policyId}\nassetNameHex ${minter.assetNameHex}\nquantity     ${quantity}\ntx           ${ev.txHash}\nhttps://preprod.cardanoscan.io/transaction/${ev.txHash}\n\nNext (fund the plan right away, the window is short):\nnpm run demo-plan -- --locker ${me} --asset ${minter.policyId}.${minter.assetNameHex} --amounts ${a},${b}\nnpm run fund-plan`);
};

const state = await reconcileTestToken({ ledger, unit: minter.unit, quantity, chain: provider, now: Date.now() });
if (state.kind === "confirmed") { console.log("\nthe token is already minted; nothing to do"); finish(state.evidence); process.exit(0); }
if (state.kind === "unknown") { console.error(`\nUNKNOWN state: ${state.reason}\nNot minting again.`); process.exit(2); }
if (state.kind === "pending") {
  console.log(`\nan attempt is pending: ${state.txHash}`);
  if (dryRun) process.exit(0);
  await waitForTx(provider, state.txHash, me);
} else {
  const built = await minter.buildMintTx();
  console.log(`\nbuilt mint tx ${built.txHash} (fee ${built.fee})`);
  if (dryRun) { console.log("dry run OK. Nothing was sent."); process.exit(0); }
  ledger.recordAttempt(built.txHash, Date.now()); // BEFORE sending
  try { await built.sign(); await built.submit(); }
  catch (e) { console.log(`submit error: ${e instanceof Error ? e.message : String(e)} (the tx may still be in the mempool; reconciling)`); }
  await waitForTx(provider, built.txHash, me);
}
const after = await reconcileTestToken({ ledger, unit: minter.unit, quantity, chain: provider, now: Date.now() });
if (after.kind === "confirmed") finish(after.evidence);
else { console.error(`\nstate after sending: ${after.kind}${"reason" in after ? ` (${after.reason})` : ""}. Re-run this command to reconcile.`); process.exit(2); }
