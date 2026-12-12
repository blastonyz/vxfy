// The real ports: preprod through Demeter, with throwaway wallets held by this process. Every operation reuses the
// existing, tested flows (VestingFunder, ReceiptMinter, buildClaim) and their chain reconciliation; nothing here
// re-implements their logic. Same order as the CLI scripts fund-plan / mint-receipt / claim-grant.
import { output, TxBuilder } from "@meshsdk/core";
import { FundingLedger, VestingFunder, describeShortfalls, walletShortfalls } from "../funding/index.js";
import { buildClaim, NothingToClaimError } from "../claim/index.js";
import { createWalletFromEnv, FileStore, resolveNetwork, waitForTx, type GiftCardEnv } from "../node.js";
import { addressToCredential } from "../plan/address.js";
import { assertReceiptParams, DEFAULT_FEE_LOVELACE, ReceiptError, type ReceiptParams } from "../receipt/params.js";
import { ReceiptLedger } from "../receipt/ledger.js";
import { pickSeed, ReceiptMinter } from "../receipt/minter.js";
import { reconcileReceipt } from "../receipt/reconcile.js";
import { chainTime } from "../settings.js";
import type { DemoConfig } from "./config.js";
import type { DemoWalletKey } from "./plan-builder.js";
import type { ClaimResult, FlowPorts, FundRowResult, ReceiptResult, WalletInfo } from "./ports.js";

type Ctx = Awaited<ReturnType<typeof createWalletFromEnv>> & { address: string; network: () => ReturnType<typeof resolveNetwork>; env: GiftCardEnv };

async function makeCtx(env: GiftCardEnv): Promise<Ctx> {
  const { wallet, provider } = await createWalletFromEnv(env);
  const address = await wallet.getChangeAddress();
  if (!address.startsWith("addr_test1")) throw new Error("a demo wallet address is not a testnet address");
  let net: ReturnType<typeof resolveNetwork> | undefined;
  return { wallet, provider, address, env, network: () => (net ??= resolveNetwork(env, provider)) };
}

export async function createRealPorts(cfg: DemoConfig): Promise<FlowPorts> {
  const ctx: Record<DemoWalletKey, Ctx> = {
    funder: await makeCtx(cfg.env),
    b1: await makeCtx({ ...cfg.env, mnemonic: cfg.benMnemonics.b1 }),
    b2: await makeCtx({ ...cfg.env, mnemonic: cfg.benMnemonics.b2 }),
  };
  const addresses = { funder: ctx.funder.address, b1: ctx.b1.address, b2: ctx.b2.address };
  if (new Set(Object.values(addresses)).size !== 3) throw new Error("funder, b1 and b2 must be three different wallets");

  const info = async (k: DemoWalletKey): Promise<WalletInfo> => {
    const utxos = await ctx[k].provider.fetchAddressUTxOs(ctx[k].address);
    const held: Record<string, bigint> = {};
    for (const u of utxos) for (const a of u.output.amount) held[a.unit] = (held[a.unit] ?? 0n) + BigInt(a.quantity);
    const { lovelace = 0n, ...rest } = held;
    return { address: ctx[k].address, lovelace: lovelace.toString(), tokens: Object.entries(rest).map(([unit, q]) => ({ unit, quantity: q.toString() })) };
  };

  // waitForTx also waits until the address lists the tx's outputs, so the next step sees fresh UTxOs.
  const awaitTopup: FlowPorts["awaitTopup"] = async ({ txHash, who, log }) => {
    for (const w of who) await waitForTx(ctx[w].provider, txHash, ctx[w].address);
    await waitForTx(ctx.funder.provider, txHash, ctx.funder.address);
    log("top-up visible in the wallets");
  };

  return {
    network: "preprod",
    addresses,

    async wallets() {
      const [funder, b1, b2] = await Promise.all([info("funder"), info("b1"), info("b2")]);
      return { funder, b1, b2 };
    },

    async topup({ outputs, onBuilt, log }) {
      const { wallet, provider, address: me } = ctx.funder;
      const network = await ctx.funder.network();
      const builder = new TxBuilder({ network, provider });
      const wanted = new Map(outputs.map((o) => [ctx[o.who].address, o.lovelace]));
      if (wanted.size !== outputs.length || wanted.has(me)) throw new Error("top-up destinations must be distinct demo beneficiary wallets");
      const built = await builder.build(
        outputs.map((o) => output({ address: ctx[o.who].address, value: { lovelace: o.lovelace }, label: `topup:${o.who}` })),
        { payer: wallet },
      );
      // Guard before signing: only the demo beneficiaries (exact amounts) and the funder's own change may receive.
      const got = new Map<string, bigint>();
      for (const out of built.outputs) {
        if (out.address === me) continue;
        if (!wanted.has(out.address)) throw new Error("the top-up tx would pay an address that is not a demo beneficiary; not sending");
        const v = out.value as unknown as Record<string, bigint>;
        if (Object.keys(v).some((k) => k !== "lovelace")) throw new Error("the top-up tx would move a token; not sending");
        got.set(out.address, (got.get(out.address) ?? 0n) + BigInt(v.lovelace ?? 0n));
      }
      for (const [addr, lovelace] of wanted) if (got.get(addr) !== lovelace) throw new Error("the top-up tx does not pay the exact planned amount; not sending");
      log(`top-up tx ${built.txHash}`);
      onBuilt(built.txHash); // the caller records the attempt BEFORE the tx is sent
      await built.sign();
      try {
        await built.submit();
      } catch (e) {
        log(`submit error: ${e instanceof Error ? e.message : String(e)} (the tx may still be in the mempool; waiting for it)`);
      }
      await awaitTopup({ txHash: built.txHash, who: outputs.map((o) => o.who), log });
      return { txHash: built.txHash };
    },

    awaitTopup,

    async fund({ plan, hash, ledgerPath, log }): Promise<FundRowResult[]> {
      const { wallet, provider, address: me } = ctx.funder;
      const mine = addressToCredential(me);
      for (const row of plan.allocations) {
        if (row.locker.hash !== mine.hash) throw new Error(`${row.id}: the plan's locker is not the funder wallet`);
      }
      const network = await ctx.funder.network();
      const ledger = FundingLedger.open(new FileStore(ledgerPath), hash, plan.allocations.map((x) => x.id));
      const funder = new VestingFunder({ provider, network, wallet, plan, ledger, visibilityRetries: 40, visibilityDelayMs: 3000 });
      log(`vesting address ${funder.vestingAddress}`);

      if (ledger.rowsWithoutReservation().length > 0) {
        const needy = new Set(ledger.rowsWithoutReservation());
        const short = walletShortfalls(plan.allocations.filter((x) => needy.has(x.id)), await provider.fetchAddressUTxOs(me));
        if (short.length > 0) throw new Error(`The funder wallet cannot fund this plan:\n${describeShortfalls(short)}\nTop up ${me} (nothing was built or sent).`);
        const reservation = await funder.buildReservationTx();
        log(`reservation tx ${reservation.txHash}`);
        await reservation.sign();
        await reservation.submit();
        await waitForTx(provider, reservation.txHash, me);
        log("reservation confirmed");
      }

      for (const row of plan.allocations) {
        const res = await funder.fundRow(row.id);
        if (res.sentTx) {
          log(`${row.id}: sent ${res.sentTx}${res.submitError ? ` (submit error: ${res.submitError}; the ledger reconciles)` : ""}`);
          await waitForTx(provider, res.sentTx);
        }
      }

      const out: FundRowResult[] = [];
      for (const row of plan.allocations) {
        const s = await funder.state(row.id);
        if (s.kind === "confirmed") out.push({ id: row.id, state: "confirmed", txHash: s.evidence.txHash, outputIndex: s.evidence.outputIndex });
        else out.push({ id: row.id, state: s.kind, ...("reason" in s ? { reason: s.reason } : {}) });
        log(`${row.id}: ${s.kind}`);
      }
      return out;
    },

    async mintReceipt({ plan, hash, ledgerPath, log }): Promise<ReceiptResult> {
      const { wallet, provider, address: me } = ctx.funder;
      if (!cfg.feeAddress) throw new Error("Missing RECEIPT_FEE_ADDRESS (a preprod addr_test1... that receives the receipt fee) in off-chain/.env.local");
      const feeLovelace = cfg.feeLovelace ?? DEFAULT_FEE_LOVELACE;
      const mine = addressToCredential(me);
      if (mine.kind !== "key" || mine.hash !== plan.issuer) throw new ReceiptError("the funder wallet is not this plan's issuer");
      const network = await ctx.funder.network();
      const ledger = ReceiptLedger.open(new FileStore(ledgerPath), hash);

      let params: ReceiptParams;
      const bound = ledger.params;
      if (bound) params = bound;
      else {
        const utxos = await provider.fetchAddressUTxOs(me);
        const seed = pickSeed(utxos.map((u) => ({ txHash: u.input.txHash, outputIndex: u.input.outputIndex, address: u.output.address, value: Object.fromEntries(u.output.amount.map((a) => [a.unit, BigInt(a.quantity)])) as never })));
        if (!seed) throw new ReceiptError("the funder wallet has no ADA-only UTxO to use as the seed; fund it from the faucet");
        params = { issuer: plan.issuer, feeAddress: cfg.feeAddress, feeLovelace, seed: { txHash: seed.txHash, outputIndex: seed.outputIndex } };
      }
      assertReceiptParams(params);
      const minter = new ReceiptMinter({ plan, params, wallet, provider, network });
      log(`policy id ${minter.script.policyId}`);

      const reconcile = () => reconcileReceipt({ ledger, unit: minter.unit, chain: provider, ownAddress: me, now: Date.now() });
      const done = (e: { txHash: string; outputIndex: number }): ReceiptResult => ({ policyId: minter.script.policyId, txHash: e.txHash, outputIndex: e.outputIndex });

      const state = await reconcile();
      if (state.kind === "confirmed") return done(state.evidence);
      if (state.kind === "unknown") throw new Error(`UNKNOWN receipt state: ${state.reason}. Not rebuilding; check the explorer for the attempts in the ledger.`);
      if (state.kind === "pending") {
        log(`an attempt is pending: ${state.txHash}`);
        await waitForTx(provider, state.txHash, me);
      } else {
        ledger.bind(params);
        const built = await minter.buildMintTx();
        log(`mint tx ${built.txHash}`);
        ledger.recordAttempt(built.txHash, Date.now()); // BEFORE sending
        try {
          await built.sign();
          await built.submit();
        } catch (e) {
          log(`submit error: ${e instanceof Error ? e.message : String(e)} (the tx may still be in the mempool; reconciling)`);
        }
        await waitForTx(provider, built.txHash, me);
      }
      // The tx is visible, but the indexer's asset lookup can trail it by a while: re-check for up to ~2 minutes (reads only).
      let after = await reconcile();
      for (let i = 0; i < 40 && after.kind === "pending"; i++) {
        if (i % 5 === 0) log("receipt tx is on chain; waiting for the indexer to show the minted asset...");
        await new Promise((r) => setTimeout(r, 3000));
        after = await reconcile();
      }
      if (after.kind === "confirmed") return done(after.evidence);
      throw new Error(`receipt state after sending: ${after.kind}${"reason" in after ? ` (${after.reason})` : ""}. Run it again to reconcile.`);
    },

    async claim({ plan, rowId, who, log }): Promise<ClaimResult> {
      const c = ctx[who];
      const row = plan.allocations.find((r) => r.id === rowId);
      if (!row) throw new Error(`the plan has no row "${rowId}"`);
      const network = await c.network();
      try {
        const validFrom = await chainTime(c.provider);
        const { built, accrual, utxo } = await buildClaim({ provider: c.provider, network, wallet: c.wallet, row, validFrom });
        log(`grant ${utxo.input.txHash}#${utxo.input.outputIndex}; claimable now ${Object.entries(accrual.claimable).map(([u, q]) => `${q} ${u}`).join(", ")}`);
        await built.sign();
        try {
          await built.submit();
        } catch (e) {
          log(`submit error: ${e instanceof Error ? e.message : String(e)} (checking the chain; the claim recomputes from what is still locked)`);
        }
        await waitForTx(c.provider, built.txHash, c.address);
        return { txHash: built.txHash, amount: Object.fromEntries(Object.entries(accrual.claimable).map(([u, q]) => [u, q.toString()])) };
      } catch (e) {
        if (e instanceof NothingToClaimError) return { nothingToClaim: true };
        throw e;
      }
    },
  };
}
