// Headless end to end run against the LOCAL demo server (same calls the /demo page makes). No keys here: the server holds them.
//   terminal 1:  DEMO_SERVER=1 npm run demo-server
//   terminal 2:  npm run demo-e2e -- [--amounts 40,30] [--ends 1,2] [--start-in 8] [--recovery 20] [--base http://127.0.0.1:8787]
// Steps: wallet check -> top-up -> plan -> receipt -> fund (retries until confirmed) -> verify link -> timed claims.
const args = process.argv.slice(2);
const flag = (n: string, d: string) => { const i = args.indexOf(n); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const base = flag("--base", "http://127.0.0.1:8787");
const amounts = flag("--amounts", "40,30").split(",").map((x) => x.trim());
const ends = flag("--ends", "1,2").split(",").map((x) => Number(x));
const startIn = Number(flag("--start-in", "8"));
const recovery = Number(flag("--recovery", "20"));
if (amounts.length !== ends.length) throw new Error("--amounts and --ends need the same number of values");
const who = ["b1", "b2"];
if (amounts.length > who.length) throw new Error("the demo has two beneficiary wallets (b1, b2)");

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const log = (s: string) => console.log(`[${new Date().toLocaleTimeString()}] ${s}`);
async function call<T = any>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const res = await fetch(base + path, { method, headers: { "content-type": "application/json" }, body: method === "POST" ? JSON.stringify(body ?? {}) : undefined }).catch(() => {
    throw new Error(`cannot reach the demo server at ${base}. Start it in another terminal:  DEMO_SERVER=1 npm run demo-server`);
  });
  const j: any = await res.json().catch(() => ({}));
  if (!res.ok && res.status !== 202) throw new Error(`${method} ${path} -> ${res.status}: ${j.error ?? "error"}`);
  return j;
}
async function job(kind: string, path: string, body?: unknown, maxMs = 6 * 60_000): Promise<any> {
  let j = await call("POST", path, body);
  const t0 = Date.now();
  let seen = 0;
  while (j.state === "running") {
    if (Date.now() - t0 > maxMs) throw new Error(`${kind}: timed out after ${maxMs / 1000}s (the job keeps running on the server; re-run to resume)`);
    await sleep(3000);
    j = await call("GET", `/api/demo/jobs/${j.id}`);
    for (const s of (j.steps ?? []).slice(seen)) log(`  ${kind}: ${s.text}`);
    seen = (j.steps ?? []).length;
  }
  if (j.state === "error") throw new Error(`${kind}: ${j.error}`);
  return j;
}
const ada = (l: string) => Number(BigInt(l) / 1000n) / 1000;

const st = await call("GET", "/api/demo/status");
log(`network ${st.network}`);
for (const k of ["funder", "b1", "b2"]) log(`${k.padEnd(6)} ${ada(st.wallets[k].lovelace)} tADA  ${st.wallets[k].address}`);
const topupNeed = ["b1", "b2"].filter((k) => ada(st.wallets[k].lovelace) < 10).length * 15; // the server tops up only wallets under 10 ADA
const need = amounts.reduce((a, x) => a + Number(x), 0) + 5 + 5 + topupNeed + 5; // plan + reservation buffer + receipt fee + top-up + fees
if (ada(st.wallets.funder.lovelace) < need) throw new Error(`funder has ${ada(st.wallets.funder.lovelace)} tADA, this run needs about ${need} (plan ${amounts.join("+")} + 5 buffer + 5 receipt fee + ${topupNeed} wallet top-up + 5 fees). Get tADA from the Preprod faucet.`);

log("0. top-up");
await job("topup", "/api/demo/topup");
log("1. plan");
const p = await call("POST", "/api/demo/plan", {
  rows: amounts.map((a, i) => ({ beneficiary: who[i], unit: "ada", amount: a, endsAfterMin: ends[i] })),
  startInMin: startIn, recoveryAfterMin: recovery,
});
log(`   plan hash ${p.hash}`);
log("2. receipt");
const rc = await job("receipt", "/api/demo/receipt", { hash: p.hash });
log(`   policy ${rc.result.policyId}  tx ${rc.result.txHash}`);
log("3. fund");
let rows: any[] = [];
for (let attempt = 1; attempt <= 6; attempt++) {
  const f = await job("fund", "/api/demo/fund", { hash: p.hash }).catch((e) => { log(`   ${e.message}`); return null; });
  rows = f?.result?.rows ?? [];
  if (rows.length > 0 && rows.every((r) => r.state === "confirmed")) break;
  log(`   not all confirmed yet (${rows.map((r) => `${r.id}:${r.state}`).join(" ")}), retry ${attempt}/6 in 10 s`);
  await sleep(10_000);
}
if (!(rows.length > 0 && rows.every((r) => r.state === "confirmed"))) throw new Error("funding not confirmed; run again to resume (it never sends twice)");
const links = await call("GET", `/api/demo/plans/${p.hash}/links`);
log(`4. verify: http://localhost:3000/verify?${links.verifyQuery}`);

log("5. claims (each at its row end + 35 s)");
for (const row of p.plan.allocations) {
  const wait = row.endTime + 35_000 - Date.now(); // chain time trails the wall clock: a claim earlier than this pays only the part vested at the last block
  if (wait > 0) { log(`   ${row.id}: waiting ${Math.ceil(wait / 1000)} s`); await sleep(wait); }
  let res: any;
  for (let i = 0; i < 12; i++) {
    res = (await job(`claim ${row.id}`, "/api/demo/claim", { hash: p.hash, row: row.id })).result ?? {};
    if (!res.nothingToClaim) break;
    log(`   ${row.id}: nothing claimable yet, again in 5 s`);
    await sleep(5000);
  }
  log(res.nothingToClaim ? `   ${row.id}: nothing to claim` : `   ${row.id}: CLAIMED tx ${res.txHash}  https://preprod.cardanoscan.io/transaction/${res.txHash}`);
}
log("DONE");
