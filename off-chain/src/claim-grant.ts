// The beneficiary withdraws what has vested of a funded plan row, on PREPROD.
//   npm run claim-grant -- [plan.demo.json] [--row g01] [--utxo <txHash>#<ix>] [--env-file <path>] [--dry-run]
// With no --row, claims every row whose beneficiary is THIS wallet. The wallet comes from MNEMONIC (.env.local, or
// --env-file if the beneficiary is another throwaway wallet); the mnemonic is never printed.
// --dry-run builds and prints the claim without signing or sending.
import { readFileSync } from "node:fs";
import { NothingToClaimError, buildClaim, type UtxoRef } from "./claim/index.js";
import { createWalletFromEnv, loadEnv, resolveNetwork, waitForTx } from "./node.js";
import { addressToCredential } from "./plan/address.js";
import { parseAndHashPlan } from "./plan/plan.js";
import { chainTime } from "./settings.js";

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const file = args.find((a, i) => !a.startsWith("-") && !["--row", "--utxo", "--env-file"].includes(args[i - 1] ?? "")) ?? "plan.demo.json";
const rowId = flag("--row");
const dryRun = args.includes("--dry-run");
const envFile = flag("--env-file");
let pinned: UtxoRef | undefined;
const utxoArg = flag("--utxo");
if (utxoArg) {
  const m = /^([0-9a-fA-F]{64})#(\d+)$/.exec(utxoArg);
  if (!m) throw new Error("--utxo must look like <txHash>#<outputIndex>");
  pinned = { txHash: m[1].toLowerCase(), outputIndex: Number(m[2]) };
  if (!rowId) throw new Error("--utxo needs --row");
}

const r = loadEnv(envFile ? [envFile, "../.env", ".env.local", ".env"] : undefined);
if (!r.ok) {
  console.error(`Missing configuration: ${r.missing.join(", ")}`);
  process.exit(1);
}
const { env } = r;
if (env.network !== "preprod" || env.networkId !== 0) throw new Error(`Refusing to run: CARDANO_NETWORK must be preprod (got "${env.network}")`);

const { plan, hash } = parseAndHashPlan(readFileSync(file, "utf8"));
const { wallet, provider } = await createWalletFromEnv(env);
const me = await wallet.getChangeAddress();
if (!me.startsWith("addr_test1")) throw new Error("wallet address is not a testnet address");
const mine = addressToCredential(me);
const network = await resolveNetwork(env, provider);

const rows = plan.allocations.filter((x) => (rowId ? x.id === rowId : x.beneficiary.kind === "key" && x.beneficiary.hash === mine.hash));
if (rowId && rows.length === 0) throw new Error(`the plan has no row "${rowId}"`);
if (rows.length === 0) throw new Error(`no row of this plan has this wallet (${me}) as beneficiary; pass --env-file with the beneficiary's mnemonic`);
console.log(`plan ${hash}\nbeneficiary wallet ${me}${dryRun ? "\nDRY RUN: nothing will be signed or sent" : ""}`);

let failed = 0;
for (const row of rows) {
  try {
    // The chain's "now": the validity start never runs ahead of the slot the node checks it against.
    const validFrom = await chainTime(provider);
    const { built, accrual, utxo, continuingOutputIndex } = await buildClaim({ provider, network, wallet, row, validFrom, utxo: pinned });
    const ada = (q?: bigint) => (q === undefined ? "0" : `${Number(q) / 1e6}`);
    console.log(`\n${row.id}: grant ${utxo.input.txHash}#${utxo.input.outputIndex}`);
    console.log(`  vested so far: ${Object.entries(accrual.vested).map(([u, q]) => `${u === "lovelace" ? ada(q) + " ADA" : q + " " + u}`).join(", ")}`);
    console.log(`  claimable now: ${Object.entries(accrual.claimable).map(([u, q]) => `${u === "lovelace" ? ada(q) + " ADA" : q + " " + u}`).join(", ")} (before fee)`);
    console.log(`  stays locked:  ${accrual.fullyVested ? "nothing (fully vested)" : Object.entries(accrual.locked).map(([u, q]) => `${u === "lovelace" ? ada(q) + " ADA" : q + " " + u}`).join(", ")}`);
    if ((accrual.claimable.lovelace ?? 0n) < 1_000_000n && Object.keys(accrual.claimable).length === 1) console.log("  note: under 1 ADA; the fee may eat most of it");
    console.log(`  tx ${built.txHash} (fee ${built.fee})`);
    if (dryRun) continue;
    await built.sign();
    try {
      await built.submit();
    } catch (e) {
      // A timeout is not a failure: the tx may be in the mempool. Check the chain before doing anything else.
      console.log(`  submit error: ${e instanceof Error ? e.message : String(e)} (checking the chain; do NOT re-run blindly)`);
    }
    await waitForTx(provider, built.txHash, me);
    console.log(`  CLAIMED ${built.txHash}`);
    if (continuingOutputIndex !== undefined) console.log(`  remaining lock: ${built.txHash}#${continuingOutputIndex}`);
    console.log(`  https://preprod.cardanoscan.io/transaction/${built.txHash}`);
  } catch (e) {
    if (e instanceof NothingToClaimError) console.log(`\n${e.message}`);
    else {
      failed++;
      console.error(`\n${row.id}: ${e instanceof Error ? e.message : String(e)}`);
      if (e instanceof Error && /INSUFFICIENT_FUNDS|collateral/i.test(e.message + JSON.stringify((e as { details?: unknown }).details ?? ""))) {
        console.error("  hint: the beneficiary wallet needs a few plain tADA (fee + collateral); send ~10 tADA to it first");
      }
    }
  }
}
if (failed > 0) process.exit(1);
