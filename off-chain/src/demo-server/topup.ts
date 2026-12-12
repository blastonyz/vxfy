// Step 0 of the demo: make sure the throwaway beneficiary wallets hold some tADA (a claim needs a fee and a
// collateral UTxO). The funder pays. Idempotent and never double-sends:
//  - the tx hash is written to .demo-state/topup.json BEFORE the tx is sent (ports.topup calls onBuilt first);
//  - a later call first waits for any attempt still marked pending and never builds a second tx while one is
//    unconfirmed (it fails with a clear message instead);
//  - the need is recomputed from the live balances, so a wallet that already holds enough is never paid again.
import type { JobLogFn, FlowPorts, TopupOutput } from "./ports.js";
import type { DemoState } from "./state.js";

/** A wallet below this balance gets a top-up. */
export const TOPUP_THRESHOLD = 10_000_000n;
/** What each wallet that needs it receives. */
export const TOPUP_AMOUNT = 15_000_000n;
/** The funder must keep at least this much after paying (it still has to fund the plan and the receipt). */
export const FUNDER_KEEP = 30_000_000n;

const FILE = "topup.json";
const ada = (l: bigint) => `${Number(l) / 1e6} ADA`;

interface Attempt {
  txHash: string;
  at: string;
  outputs: { who: "b1" | "b2"; lovelace: string }[];
  state: "pending" | "confirmed";
}
interface Ledger {
  attempts: Attempt[];
}

export interface TopupResult {
  sent: { wallet: "b1" | "b2"; txHash: string; lovelace: string }[];
  skipped: { wallet: "b1" | "b2"; lovelace: string; reason: string }[];
}

export async function runTopup(a: { ports: FlowPorts; state: DemoState; log: JobLogFn; now?: () => number }): Promise<TopupResult> {
  const { ports, state, log } = a;
  const now = a.now ?? (() => Date.now());
  const ledger: Ledger = state.readRootJson<Ledger>(FILE) ?? { attempts: [] };
  const save = () => state.writeRootJson(FILE, ledger);

  // 1. An earlier attempt that never reported back: wait for it, never send a second tx on top of it.
  for (const prior of ledger.attempts.filter((x) => x.state === "pending")) {
    log(`an earlier top-up tx is pending: ${prior.txHash}; waiting for it`);
    try {
      await ports.awaitTopup({ txHash: prior.txHash, who: prior.outputs.map((o) => o.who), log });
    } catch (e) {
      throw new Error(
        `A previous top-up tx (${prior.txHash}) is not confirmed yet, so no second one is sent. Wait and run this step again, check it in an explorer, or delete off-chain/.demo-state/topup.json if you know it will never land. (${e instanceof Error ? e.message : String(e)})`,
      );
    }
    prior.state = "confirmed";
    save();
    log("the earlier top-up is confirmed");
  }

  // 2. Who needs it (live balances).
  const wallets = await ports.wallets();
  const result: TopupResult = { sent: [], skipped: [] };
  const outputs: TopupOutput[] = [];
  for (const w of ["b1", "b2"] as const) {
    const have = BigInt(wallets[w].lovelace);
    if (have >= TOPUP_THRESHOLD) result.skipped.push({ wallet: w, lovelace: have.toString(), reason: `already holds ${ada(have)}` });
    else outputs.push({ who: w, lovelace: TOPUP_AMOUNT });
  }
  if (outputs.length === 0) {
    log("both demo wallets already hold enough tADA; nothing to send");
    return result;
  }

  // 3. Can the funder pay and still keep its floor?
  const total = outputs.reduce((s, o) => s + o.lovelace, 0n);
  const funder = BigInt(wallets.funder.lovelace);
  if (funder - total < FUNDER_KEEP) {
    throw new Error(
      `The funder wallet holds ${ada(funder)}: paying ${ada(total)} would leave it under ${ada(FUNDER_KEEP)}, which the plan and the receipt still need. Top up the funder (${wallets.funder.address}) from the Preprod faucet, or send the beneficiaries tADA by hand. Nothing was sent.`,
    );
  }

  // 4. One tx, two outputs at most. The attempt is recorded before it is sent.
  log(`sending ${outputs.map((o) => `${ada(o.lovelace)} to ${o.who}`).join(" and ")}`);
  const { txHash } = await ports.topup({
    outputs,
    log,
    onBuilt: (txHash) => {
      ledger.attempts.push({ txHash, at: new Date(now()).toISOString(), outputs: outputs.map((o) => ({ who: o.who, lovelace: o.lovelace.toString() })), state: "pending" });
      save();
    },
  });
  const mine = ledger.attempts.find((x) => x.txHash === txHash);
  if (mine) mine.state = "confirmed";
  save();
  for (const o of outputs) result.sent.push({ wallet: o.who, txHash, lovelace: o.lovelace.toString() });
  log(`top-up confirmed: ${txHash}`);
  return result;
}
