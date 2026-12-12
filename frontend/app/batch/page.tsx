"use client";
import { useMemo, useState } from "react";
import PlanLoader from "../../components/PlanLoader";
import StatusBadge from "../../components/StatusBadge";
import { computeCoverage, formatAmountCoverage, formatRowsCoverage } from "../../lib/coverage";
import { ASSET_DECIMALS } from "../../lib/config";
import { assetLabel, formatLocalDateTime, formatUnits, shortHex } from "../../lib/format";
import { resetMockState } from "../../lib/mockProvider";
import { createProvider, type ChainProvider } from "../../lib/provider";
import type { ChainOutput, Plan, RowReport, StrayOutput } from "../../lib/types";
import { useInterval } from "../../lib/useTick";
import { usePlan } from "../../lib/usePlan";
import { findStrays, verifyPlan } from "../../lib/verifier";

function Batch({ plan, hash }: { plan: Plan; hash: string }) {
  const provider: ChainProvider | Error = useMemo(() => {
    try {
      return createProvider(plan);
    } catch (e) {
      return e as Error;
    }
  }, [plan]);
  const [reports, setReports] = useState<RowReport[] | null>(null);
  const [strays, setStrays] = useState<StrayOutput[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  async function refresh() {
    if (provider instanceof Error) return;
    const recs = await provider.getFundingRecords();
    const outputs: ChainOutput[] = [];
    const unresolved: string[] = [];
    const inflight: Record<string, string> = {};
    for (const rec of recs) {
      if (rec.status === "pending") {
        inflight[rec.rowId] = rec.txHash;
        continue;
      }
      const outs = await provider.getTxOutputs(rec.txHash);
      if (outs) outputs.push(...outs);
      else unresolved.push(rec.txHash);
    }
    setReports(verifyPlan(plan, outputs, { lockAddress: provider.lockAddress, complete: true, unresolvedRefs: unresolved, inflight }));
    setStrays(findStrays(plan, outputs, provider.lockAddress));
  }
  // Mock: poll fast. TODO(real): every ~20 s, max ~10 min per submitted tx (PRD section 5).
  useInterval(refresh, 1000);

  if (provider instanceof Error) return <p className="bad">{provider.message}</p>;

  const missing = (reports ?? []).filter((r) => r.status === "pending" && r.substatus === "pending_funding");
  const coverage = reports ? computeCoverage(plan, reports) : null;
  const maxRecovery = Math.max(...plan.allocations.map((r) => r.recoveryTime));
  const confirmedRefs = (reports ?? []).filter((r) => r.evidence).map((r) => `${r.evidence!.txHash}#${r.evidence!.outputIndex}`);
  const allRefs = [...confirmedRefs, ...strays.map((s) => `${s.evidence.txHash}#${s.evidence.outputIndex}`)];
  const verifyPath = `/verify?plan=${hash}&tx=${allRefs.join(",")}`;

  async function fundMissing() {
    if (provider instanceof Error) return;
    setBusy(true);
    setMsg(null);
    try {
      // The provider is idempotent per row: a row with a recorded tx is never funded twice.
      for (const m of missing) {
        const row = plan.allocations.find((r) => r.id === m.rowId)!;
        await provider.submitFunding(row);
      }
      await refresh();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="card">
        <div className="kv">
          <span>Plan hash</span>
          <code title={hash}>{hash}</code>
          <span>Issuer</span>
          <code>{shortHex(plan.issuer)}</code>
          <span>Recover unclaimed balance</span>
          <b>from {formatLocalDateTime(maxRecovery)} (by the locker)</b>
        </div>
      </div>

      {coverage && (
        <div className="card">
          <div>Coverage (rows): <b>{formatRowsCoverage(coverage)}</b></div>
          {coverage.amounts.map((a) => (
            <div key={a.asset.policyId + a.asset.assetName}>Coverage (amount): <b>{formatAmountCoverage(a, ASSET_DECIMALS)}</b></div>
          ))}
        </div>
      )}

      <table>
        <thead>
          <tr><th>#</th><th>Beneficiary (credential)</th><th>Amount</th><th>Schedule</th><th>Status</th><th>Evidence (txHash#index)</th></tr>
        </thead>
        <tbody>
          {plan.allocations.map((row, i) => {
            const rep = reports?.find((r) => r.rowId === row.id);
            return (
              <tr key={row.id}>
                <td>{i + 1} <span className="muted">{row.id}</span></td>
                <td className="mono">{shortHex(row.beneficiary.hash)}</td>
                <td>{formatUnits(BigInt(row.amount))} {assetLabel(row.asset)}</td>
                <td>{formatLocalDateTime(row.startTime)} {"->"} {formatLocalDateTime(row.endTime)}</td>
                <td>
                  {rep ? <StatusBadge report={rep} /> : "Loading..."}
                  {rep?.reason && <div className="muted">{rep.reason}</div>}
                </td>
                <td className="mono">{rep?.evidence ? `${shortHex(rep.evidence.txHash)}#${rep.evidence.outputIndex}` : "none yet"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <div className="row card">
        <button className="primary" disabled={busy || missing.length === 0} onClick={fundMissing}>
          Fund missing ({missing.length})
        </button>
        {reports && reports.some((r) => r.substatus === "tx_submitted") && (
          <span className="muted">A tx is in flight: those rows are never re-funded. (Mock: confirms after ~4 s.)</span>
        )}
        {msg && <span className="bad">{msg}</span>}
      </div>

      {strays.length > 0 && (
        <div className="card">
          <b className="bad">Outputs that do not match the plan</b>
          <table>
            <thead><tr><th>Evidence (txHash#index)</th><th>Closest row</th><th>Why it does not match</th><th>Locker can recover from</th></tr></thead>
            <tbody>
              {strays.map((s) => (
                <tr key={`${s.evidence.txHash}#${s.evidence.outputIndex}`}>
                  <td className="mono">{shortHex(s.evidence.txHash)}#{s.evidence.outputIndex}</td>
                  <td>{s.rowId ?? "none"}</td>
                  <td>{s.reason}</td>
                  <td>{s.recoveryTime ? formatLocalDateTime(s.recoveryTime) : "unknown"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="muted">Stranded: the vesting contract does not validate a lock when it is created, and the locker can only cancel after the recovery date. Verify BEFORE closing a disbursement.</div>
        </div>
      )}

      {allRefs.length > 0 && (
        <div className="card">
          <a href={verifyPath}>Public verification link</a>{" "}
          <button
            type="button"
            onClick={async () => {
              await navigator.clipboard.writeText(window.location.origin + verifyPath);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
          >
            {copied ? "Copied" : "Copy public verification link"}
          </button>
        </div>
      )}

      <p className="muted">
        Mock: wallet signing is simulated and the funding state is kept in this browser&apos;s localStorage only so a reload
        does not lose it. The real flow cannot rely on that (see README).{" "}
        <button type="button" onClick={() => { resetMockState(); location.reload(); }}>Reset mock state</button>
      </p>
    </>
  );
}

export default function BatchPage() {
  const { state, setPlanText, loadDemo, clear } = usePlan();
  return (
    <>
      <h1>DAO batch</h1>
      {state.kind === "loading" && <p>Loading...</p>}
      {state.kind === "empty" && <PlanLoader onText={setPlanText} onDemo={loadDemo} />}
      {state.kind === "error" && (
        <>
          <div className="card bad">
            <b>Invalid plan</b>
            <ul>{state.issues.map((i) => <li key={i}>{i}</li>)}</ul>
          </div>
          <PlanLoader onText={setPlanText} onDemo={loadDemo} />
        </>
      )}
      {state.kind === "ok" && (
        <>
          <p><button type="button" onClick={clear}>Load another plan</button></p>
          <Batch plan={state.plan} hash={state.hash} />
        </>
      )}
    </>
  );
}
