// Generates the live demo plan (ADA, 2 grants, releases staggered) from demo/accounts.json.
//   npx tsx src/make-demo-plan.ts [--locker <addr_test1...>] [--start-in 3] [--duration 5] [--stagger 1] [--recovery-after 10] [--out plan.demo.json]
// All values in MINUTES. Times are absolute POSIX ms, so generate it right before the demo.
import { readFileSync, writeFileSync } from "node:fs";
import { addressToCredential } from "./plan/address.js";
import { parseAndHashPlan } from "./plan/plan.js";

function arg(name: string, def: number): number {
  const i = process.argv.indexOf(`--${name}`);
  if (i < 0) return def;
  const v = Number(process.argv[i + 1]);
  if (!Number.isFinite(v) || v < 0) throw new Error(`--${name} must be a non-negative number (minutes)`);
  return v;
}
const outIdx = process.argv.indexOf("--out");
const out = outIdx > 0 ? process.argv[outIdx + 1] : "plan.demo.json";

const acc = JSON.parse(readFileSync(new URL("../demo/accounts.json", import.meta.url), "utf8")) as Record<string, string>;
const lockerIdx = process.argv.indexOf("--locker");
// The locker should be the wallet that FUNDS (it is the only one that can cancel after recovery).
const locker = addressToCredential(lockerIdx > 0 ? process.argv[lockerIdx + 1] : acc.locker);
const MIN = 60_000;
const start = Date.now() + arg("start-in", 3) * MIN;
const dur = arg("duration", 5) * MIN;
const stagger = arg("stagger", 1) * MIN;
const rec = arg("recovery-after", 10) * MIN;
const ADA = { policyId: "", assetName: "" };

const row = (id: string, who: string, ada: number, end: number) => ({
  id,
  beneficiary: addressToCredential(acc[who]),
  locker,
  asset: ADA,
  amount: String(ada * 1_000_000),
  startTime: Math.round(start),
  endTime: Math.round(end),
  recoveryTime: Math.round(end + rec),
});

const plan = {
  schema: "vxfy.plan/1",
  network: "preprod",
  issuer: locker.hash,
  allocations: [row("g01", "b1", 50, start + dur), row("g02", "b2", 30, start + dur + stagger)],
};
const { hash } = parseAndHashPlan(JSON.stringify(plan)); // validates: throws PlanError on any defect
writeFileSync(out, JSON.stringify(plan, null, 2) + "\n");
console.log(`wrote ${out}\nplan hash: ${hash}`);
for (const r of plan.allocations) {
  console.log(`${r.id}: ${Number(r.amount) / 1e6} ADA  ${new Date(r.startTime).toISOString()} -> ${new Date(r.endTime).toISOString()}  recovery ${new Date(r.recoveryTime).toISOString()}`);
}
