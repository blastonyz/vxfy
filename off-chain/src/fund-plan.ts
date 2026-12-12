// Funds a plan (e.g. plan.demo.json) on PREPROD: one reservation tx, then one lock tx per row.
// Safe to re-run: reconciles with the chain first and never funds a row twice.
//   npm run fund-plan -- [plan.demo.json]
import { readFileSync } from "node:fs";
import { createWalletFromEnv, FileStore, loadEnv, resolveNetwork, waitForTx } from "./node.js";
import { FundingLedger, VestingFunder, describeShortfalls, walletShortfalls } from "./funding/index.js";
import { addressToCredential } from "./plan/address.js";
import { parseAndHashPlan } from "./plan/plan.js";

const r = loadEnv();
if (!r.ok) {
  console.error(`Missing configuration: ${r.missing.join(", ")}`);
  process.exit(1);
}
const { env } = r;
if (env.network !== "preprod" || env.networkId !== 0) throw new Error(`Refusing to run: CARDANO_NETWORK must be preprod (got "${env.network}")`);

const file = process.argv[2] && !process.argv[2].startsWith("-") ? process.argv[2] : "plan.demo.json";
const { plan, hash } = parseAndHashPlan(readFileSync(file, "utf8"));
const { wallet, provider } = await createWalletFromEnv(env);
const me = await wallet.getChangeAddress();
if (!me.startsWith("addr_test1")) throw new Error("wallet address is not a testnet address");
const mine = addressToCredential(me);
for (const row of plan.allocations) {
  if (row.locker.hash !== mine.hash) {
    throw new Error(`${row.id}: the plan's locker is not this wallet. Regenerate it: npm run demo-plan -- --locker ${me}`);
  }
}
if (plan.allocations.some((x) => x.endTime < Date.now())) throw new Error("The plan's calendar already ended. Regenerate it right before funding (npm run demo-plan).");

const network = await resolveNetwork(env, provider);
const ledgerFile = `funding-ledger.${hash.slice(0, 12)}.json`;
const ledger = FundingLedger.open(new FileStore(ledgerFile), hash, plan.allocations.map((x) => x.id));
const funder = new VestingFunder({ provider, network, wallet, plan, ledger, visibilityRetries: 10, visibilityDelayMs: 3000 });
console.log(`plan ${hash}\nwallet ${me}\nledger ${ledgerFile}\nvesting address ${funder.vestingAddress}`);

if (ledger.rowsWithoutReservation().length > 0) {
  // Before building anything: the wallet must hold every token (exact base units) and the ADA the reservation needs.
  const needy = new Set(ledger.rowsWithoutReservation());
  const short = walletShortfalls(plan.allocations.filter((x) => needy.has(x.id)), await provider.fetchAddressUTxOs(me));
  if (short.length > 0) throw new Error(`The wallet cannot fund this plan:\n${describeShortfalls(short)}\nTop up ${me} and run it again (nothing was built or sent).`);
  const reservation = await funder.buildReservationTx();
  console.log(`reservation tx ${reservation.txHash} (fee ${reservation.fee})`);
  await reservation.sign();
  await reservation.submit();
  await waitForTx(provider, reservation.txHash, me);
  console.log("reservation confirmed");
}

for (const row of plan.allocations) {
  const res = await funder.fundRow(row.id);
  if (res.sentTx) {
    console.log(`${row.id}: sent ${res.sentTx}${res.submitError ? ` (submit error: ${res.submitError}; the ledger will reconcile)` : ""}`);
    await waitForTx(provider, res.sentTx);
  }
}

console.log("\nresult:");
const refs: string[] = [];
for (const row of plan.allocations) {
  const s = await funder.state(row.id);
  if (s.kind === "confirmed") {
    refs.push(`${s.evidence.txHash}#${s.evidence.outputIndex}`);
    console.log(`${row.id}: CONFIRMED ${s.evidence.txHash}#${s.evidence.outputIndex}`);
  } else console.log(`${row.id}: ${s.kind}${"reason" in s ? ` (${s.reason})` : ""}`);
}
console.log(`\n/verify?plan=${hash}&tx=${refs.join(",")}`);
