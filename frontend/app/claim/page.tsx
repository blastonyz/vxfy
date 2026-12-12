"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import PlanLoader from "../../components/PlanLoader";
import { ASSET_DECIMALS } from "../../lib/config";
import { assetLabel, duration, formatDate, formatDateTime, formatUnits, parseUnits, shortHex } from "../../lib/format";
import { createProvider, type ChainProvider, type VestingPosition } from "../../lib/provider";
import type { Plan } from "../../lib/types";
import { useInterval } from "../../lib/useTick";
import { usePlan } from "../../lib/usePlan";
import { availableToWithdraw, vestedQuantity } from "../../lib/vesting";

const SPEED = 5000; // simulated seconds per real second in demo-clock mode

function Claim({ plan }: { plan: Plan }) {
  const provider: ChainProvider | Error = useMemo(() => {
    try {
      return createProvider(plan);
    } catch (e) {
      return e as Error;
    }
  }, [plan]);
  const [rowId, setRowId] = useState(plan.allocations[0].id);
  const row = plan.allocations.find((r) => r.id === rowId) ?? plan.allocations[0];
  const [clock, setClock] = useState<"demo" | "real">("demo");
  const t0 = useRef(Date.now());
  const [now, setNow] = useState(0);
  const [pos, setPos] = useState<VestingPosition | null>(null);
  const [amountText, setAmountText] = useState("");
  const [err, setErr] = useState<string | null>(null);

  // Mock clock: starts 2 days into the schedule and runs fast so the balance visibly grows.
  useEffect(() => {
    t0.current = Date.now();
  }, [clock, rowId]);
  const nowFor = () => (clock === "real" ? Date.now() : row.startTime + 2 * 86400_000 + (Date.now() - t0.current) * SPEED);

  useInterval(async () => {
    setNow(nowFor());
    if (provider instanceof Error) return;
    try {
      setPos(await provider.getVestingPosition(row));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }, 250);

  if (provider instanceof Error) return <p className="bad">{provider.message}</p>;
  if (!pos && err) return <p className="bad">{err} Use `npm run claim-grant` in off-chain/ for real claims on preprod.</p>;
  if (!pos || !now) return <p>Reading chain state...</p>;

  const pendingAmt = pos.pending?.amount ?? 0n;
  const vested = vestedQuantity(pos.total, row.startTime, row.endTime, now);
  const available = pos.funded ? availableToWithdraw(pos.total, pos.withdrawn + pendingAmt, row.startTime, row.endTime, now) : 0n;
  const locked = pos.total - vested;
  const label = assetLabel(row.asset);
  const typed = amountText.trim() === "" ? available : parseUnits(amountText);
  const amountOk = typed !== null && typed > 0n && typed <= available;

  async function withdraw() {
    if (provider instanceof Error || typed === null) return;
    setErr(null);
    try {
      await provider.submitWithdrawal(row, typed, nowFor());
      setAmountText("");
      setPos(await provider.getVestingPosition(row));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <>
      <div className="card row">
        <label>
          Viewing as beneficiary of grant{" "}
          <select value={rowId} onChange={(e) => setRowId(e.target.value)}>
            {plan.allocations.map((r) => (
              <option key={r.id} value={r.id}>{r.id} ({shortHex(r.beneficiary.hash, 6, 4)})</option>
            ))}
          </select>
        </label>
        <label>
          Clock{" "}
          <select value={clock} onChange={(e) => setClock(e.target.value as "demo" | "real")}>
            <option value="demo">Demo (day 2, x{SPEED})</option>
            <option value="real">Real time</option>
          </select>
        </label>
        <span className="muted">Simulated now: {formatDateTime(now)}</span>
      </div>

      <div className="card">
        <div className="kv">
          <span>Grant</span>
          <b>{formatUnits(pos.total)} {label} | {formatDate(row.startTime)} {"->"} {formatDate(row.endTime)}, linear</b>
          <span>Funding</span>
          <span className={pos.funded ? "ok" : "bad"}>{pos.funded ? "Funded" : "Not funded yet"}</span>
          <span>Vested so far</span>
          <span>{formatUnits(vested, ASSET_DECIMALS, 6)}</span>
          <span>Already withdrawn</span>
          <span>{formatUnits(pos.withdrawn, ASSET_DECIMALS, 6)}</span>
          <span>Still locked</span>
          <span>{formatUnits(locked, ASSET_DECIMALS, 6)} (releases until {formatDate(row.endTime)})</span>
        </div>
        <h2>Available to withdraw</h2>
        <div className="big">{formatUnits(available, ASSET_DECIMALS, 6)} {label}</div>
        {pos.funded && now < row.startTime && <p className="muted">Starts in {duration(row.startTime - now)}</p>}
        {!pos.funded && <p className="bad">This grant has not been funded, so nothing can be withdrawn.</p>}

        <div className="row">
          <input
            type="text"
            inputMode="decimal"
            placeholder={`amount (default: all, ${formatUnits(available, ASSET_DECIMALS, 6)})`}
            size={30}
            value={amountText}
            onChange={(e) => setAmountText(e.target.value)}
          />
          <button className="primary" disabled={!pos.funded || !!pos.pending || !amountOk} onClick={withdraw}>
            Withdraw {typed !== null && typed > 0n ? formatUnits(typed, ASSET_DECIMALS, 6) : ""}
          </button>
        </div>
        <p className="muted">The payout reaches your wallet when the withdrawal is confirmed.</p>
        {err && <p className="bad">{err}</p>}
        {pos.pending && (
          <p className="warn"><b>Pending confirmation</b> - withdrawing {formatUnits(pos.pending.amount, ASSET_DECIMALS, 6)} (tx {shortHex(pos.pending.txHash)})</p>
        )}
        {!pos.pending && pos.last && (
          <p className="ok"><b>Confirmed</b> - withdrew {formatUnits(pos.last.amount, ASSET_DECIMALS, 6)} (tx {shortHex(pos.last.txHash)})</p>
        )}
      </div>

      <p>Unclaimed balance recovery: after <b>{formatDate(row.recoveryTime)}</b>, by the funder.</p>
      <p className="muted">Mock: the withdrawal is simulated (no signature, no tx) and confirms after ~4 s. Real: claim tx built with claimParts, signed by the beneficiary wallet.</p>
    </>
  );
}

export default function ClaimPage() {
  const { state, setPlanText, loadDemo } = usePlan();
  return (
    <>
      <h1>Beneficiary</h1>
      {state.kind === "loading" && <p>Loading...</p>}
      {(state.kind === "empty" || state.kind === "error") && <PlanLoader onText={setPlanText} onDemo={loadDemo} />}
      {state.kind === "error" && <p className="bad">Invalid plan: {state.issues.join("; ")}</p>}
      {state.kind === "ok" && <Claim plan={state.plan} />}
    </>
  );
}
