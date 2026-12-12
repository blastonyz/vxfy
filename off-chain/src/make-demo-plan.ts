// Generates the live demo plan (2 grants, releases staggered) from demo/accounts.json. ADA by default; a native token with --asset.
//   npx tsx src/make-demo-plan.ts [--locker <addr_test1...>] [--start-in 3] [--duration 5] [--stagger 1] [--recovery-after 10] [--out plan.demo.json] [--beneficiaries <addr1>,<addr2>]
//                                 [--asset <policyId>.<assetNameHex> --amounts 1000,500]
// Times in MINUTES. --amounts: ADA (default 50,30) or, with --asset, token base units (positive integers).
// Times are absolute POSIX ms, so generate it right before the demo.
import { readFileSync, writeFileSync } from "node:fs";
import { parseAmountsFlag, parseAssetFlag } from "./funding/demo-flags.js";
import { addressToCredential } from "./plan/address.js";
import { parseAndHashPlan } from "./plan/plan.js";

function arg(name: string, def: number): number {
  const i = process.argv.indexOf(`--${name}`);
  if (i < 0) return def;
  const v = Number(process.argv[i + 1]);
  if (!Number.isFinite(v) || v < 0) throw new Error(`--${name} must be a non-negative number (minutes)`);
  return v;
}
function text(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  if (i < 0) return undefined;
  const v = process.argv[i + 1];
  if (v === undefined || v.startsWith("--")) throw new Error(`--${name} needs a value`);
  return v;
}
const out = text("out") ?? "plan.demo.json";

const acc = JSON.parse(readFileSync(new URL("../demo/accounts.json", import.meta.url), "utf8")) as Record<string, string>;
// The locker should be the wallet that FUNDS (it is the only one that can cancel after recovery).
const locker = addressToCredential(text("locker") ?? acc.locker);
const MIN = 60_000;
const start = Date.now() + arg("start-in", 3) * MIN;
const dur = arg("duration", 5) * MIN;
const stagger = arg("stagger", 1) * MIN;
const rec = arg("recovery-after", 10) * MIN;

const assetFlag = text("asset");
const amountsFlag = text("amounts");
if (assetFlag !== undefined && amountsFlag === undefined) throw new Error("--asset needs --amounts (token base units, e.g. --amounts 1000,500)");
const asset = assetFlag === undefined ? { policyId: "", assetName: "" } : parseAssetFlag(assetFlag);
const isToken = assetFlag !== undefined;
const amounts = parseAmountsFlag(amountsFlag ?? "50,30", isToken ? "token" : "ada");
// --beneficiaries addr1,addr2 overrides demo/accounts.json (use throwaway wallets you control to try real claims).
const benFlag = text("beneficiaries");
const benAddrs = benFlag !== undefined ? benFlag.split(",").map((x) => x.trim()).filter(Boolean) : ["b1", "b2"].filter((k) => acc[k] !== undefined).map((k) => acc[k]);
if (amounts.length > benAddrs.length) throw new Error(`--amounts has ${amounts.length} values but there are ${benAddrs.length} receiving accounts`);

const row = (i: number) => {
  const end = start + dur + i * stagger;
  return {
    id: `g${String(i + 1).padStart(2, "0")}`,
    beneficiary: addressToCredential(benAddrs[i]),
    locker,
    asset,
    amount: amounts[i],
    startTime: Math.round(start),
    endTime: Math.round(end),
    recoveryTime: Math.round(end + rec),
  };
};

const plan = {
  schema: "vxfy.plan/1",
  network: "preprod",
  issuer: locker.hash,
  allocations: amounts.map((_, i) => row(i)),
};
const { hash } = parseAndHashPlan(JSON.stringify(plan)); // validates: throws PlanError on any defect
writeFileSync(out, JSON.stringify(plan, null, 2) + "\n");
console.log(`wrote ${out}\nplan hash: ${hash}`);
for (const r of plan.allocations) {
  const what = isToken ? `${r.amount} of ${r.asset.policyId}.${r.asset.assetName}` : `${Number(r.amount) / 1e6} ADA`;
  console.log(`${r.id}: ${what}  ${new Date(r.startTime).toISOString()} -> ${new Date(r.endTime).toISOString()}  recovery ${new Date(r.recoveryTime).toISOString()}`);
}
