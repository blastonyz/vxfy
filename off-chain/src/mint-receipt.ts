// Mints the vxfy_commitment receipt of a plan on PREPROD: one token whose asset name is the plan hash.
//   npm run mint-receipt -- [plan.demo.json] [--dry-run] [--env-file <path>]
// Needs RECEIPT_FEE_ADDRESS (a preprod address you control or the project's) and optionally RECEIPT_FEE_LOVELACE
// (default 5000000) in .env.local. The wallet (MNEMONIC) must be the plan's issuer. The mnemonic is never printed.
// --dry-run builds and prints, without signing, sending or writing any file. Safe to re-run: it reconciles with the
// chain first and never mints a second receipt.
import { readFileSync, writeFileSync } from "node:fs";
import { createWalletFromEnv, FileStore, loadEnv, resolveNetwork, waitForTx } from "./node.js";
import { MemoryStore } from "./funding/ledger.js";
import { addressToCredential } from "./plan/address.js";
import { parseAndHashPlan } from "./plan/plan.js";
import { assertPreprodEnv, assertReceiptParams, DEFAULT_FEE_LOVELACE, ReceiptError, type ReceiptParams } from "./receipt/params.js";
import { ReceiptLedger } from "./receipt/ledger.js";
import { pickSeed, ReceiptMinter } from "./receipt/minter.js";
import { reconcileReceipt } from "./receipt/reconcile.js";

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const file = args.find((a, i) => !a.startsWith("-") && args[i - 1] !== "--env-file") ?? "plan.demo.json";
const dryRun = args.includes("--dry-run");
const envFile = flag("--env-file");

const r = loadEnv(envFile ? [envFile, "../.env", ".env.local", ".env"] : undefined);
if (!r.ok) {
  console.error(`Missing configuration: ${r.missing.join(", ")}`);
  process.exit(1);
}
const { env } = r;
assertPreprodEnv(env);

const feeAddress = (process.env.RECEIPT_FEE_ADDRESS ?? "").trim();
if (!feeAddress) {
  console.error("Missing configuration: RECEIPT_FEE_ADDRESS (a preprod addr_test1... that receives the receipt fee). Put it in off-chain/.env.local");
  process.exit(1);
}
const feeLovelace = process.env.RECEIPT_FEE_LOVELACE?.trim() ? BigInt(process.env.RECEIPT_FEE_LOVELACE.trim()) : DEFAULT_FEE_LOVELACE;

const { plan, hash } = parseAndHashPlan(readFileSync(file, "utf8"));
const { wallet, provider } = await createWalletFromEnv(env);
const me = await wallet.getChangeAddress();
if (!me.startsWith("addr_test1")) throw new Error("wallet address is not a testnet address");
const mine = addressToCredential(me);
if (mine.kind !== "key" || mine.hash !== plan.issuer) throw new ReceiptError(`this wallet is not the plan's issuer (${plan.issuer}). Regenerate the plan with this wallet or pass --env-file with the issuer's mnemonic`);

const network = await resolveNetwork(env, provider);
const ledgerFile = `receipt-ledger.${hash.slice(0, 12)}.json`;
// A dry run never touches the real ledger: it works on a copy in memory.
const realStore = new FileStore(ledgerFile);
const store = dryRun ? new MemoryStore(realStore.read()) : realStore;
const ledger = ReceiptLedger.open(store, hash);
console.log(`plan ${hash}\nissuer wallet ${me}\nledger ${dryRun ? "(dry run, not written)" : ledgerFile}${dryRun ? "\nDRY RUN: nothing will be signed or sent" : ""}`);

// Params: reuse the bound ones (same policy), else pick a seed now.
let params: ReceiptParams;
const bound = ledger.params;
if (bound) {
  params = bound;
  if (bound.feeAddress !== feeAddress || bound.feeLovelace !== feeLovelace) console.log("note: the ledger already fixed the fee address/amount of this policy; using those, not the current .env values");
} else {
  const utxos = await provider.fetchAddressUTxOs(me);
  const seed = pickSeed(utxos.map((u) => ({ txHash: u.input.txHash, outputIndex: u.input.outputIndex, address: u.output.address, value: Object.fromEntries(u.output.amount.map((a) => [a.unit, BigInt(a.quantity)])) as never })));
  if (!seed) throw new ReceiptError("the wallet has no ADA-only UTxO to use as the seed; fund it from the faucet");
  params = { issuer: plan.issuer, feeAddress, feeLovelace, seed: { txHash: seed.txHash, outputIndex: seed.outputIndex } };
}
assertReceiptParams(params);

const minter = new ReceiptMinter({ plan, params, wallet, provider, network });
console.log(`policy id ${minter.script.policyId}\nasset name (plan hash) ${minter.assetNameHex}\nseed ${params.seed.txHash}#${params.seed.outputIndex}\nfee ${params.feeLovelace} lovelace -> ${params.feeAddress}`);

const state = await reconcileReceipt({ ledger, unit: minter.unit, chain: provider, ownAddress: me, now: Date.now() });
const finish = (evidence: { txHash: string; outputIndex: number }) => {
  const out = {
    network: "preprod",
    planHash: hash,
    policyId: minter.script.policyId,
    assetName: minter.assetNameHex,
    unit: minter.unit,
    issuer: params.issuer,
    feeAddress: params.feeAddress,
    feeLovelace: params.feeLovelace.toString(),
    seed: params.seed,
    mintTx: evidence.txHash,
    receiptOutput: `${evidence.txHash}#${evidence.outputIndex}`,
  };
  writeFileSync("receipt.preprod.json", JSON.stringify(out, null, 2));
  console.log(`\nRECEIPT CONFIRMED ${out.receiptOutput}\nhttps://preprod.cardanoscan.io/transaction/${evidence.txHash}\n\nAdd to the frontend env (.env.local):\nNEXT_PUBLIC_RECEIPT_POLICY_ID=${out.policyId}\n(non-secret params written to receipt.preprod.json)`);
};

if (state.kind === "confirmed") {
  console.log("\nthe receipt is already on chain; nothing to mint");
  if (!dryRun) finish(state.evidence);
  process.exit(0);
}
if (state.kind === "unknown") {
  console.error(`\nUNKNOWN state: ${state.reason}\nNot rebuilding. Check the explorer for the attempts in ${ledgerFile}, then retry.`);
  process.exit(2);
}
if (state.kind === "pending") {
  console.log(`\nan attempt is pending: ${state.txHash}`);
  if (dryRun) process.exit(0);
  await waitForTx(provider, state.txHash, me);
} else {
  if (!dryRun) ledger.bind(params);
  const built = await minter.buildMintTx();
  console.log(`\nbuilt mint tx ${built.txHash} (fee ${built.fee})`);
  if (dryRun) {
    console.log("dry run OK: the script evaluated and every guard passed. Nothing was sent.");
    process.exit(0);
  }
  ledger.recordAttempt(built.txHash, Date.now()); // BEFORE sending
  try {
    await built.sign();
    await built.submit();
  } catch (e) {
    console.log(`submit error: ${e instanceof Error ? e.message : String(e)} (the tx may still be in the mempool; reconciling)`);
  }
  await waitForTx(provider, built.txHash, me);
}
const after = await reconcileReceipt({ ledger, unit: minter.unit, chain: provider, ownAddress: me, now: Date.now() });
if (after.kind === "confirmed") finish(after.evidence);
else {
  console.error(`\nstate after sending: ${after.kind}${"reason" in after ? ` (${after.reason})` : ""}. Re-run this command to reconcile.`);
  process.exit(2);
}
