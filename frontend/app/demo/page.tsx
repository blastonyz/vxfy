"use client";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import PlanForm from "../../components/PlanForm";
import { DemoApi, type StatusResponse } from "../../lib/demoClient";
import { claimNow, initialState, runAll, runStep, STEP_ORDER, STEP_TITLE, type FlowDeps, type FlowState, type StepId } from "../../lib/demoFlow";
import { formatLocalDateTime, formatUnits, shortHex } from "../../lib/format";
import { DEFAULT_FORM, validateForm, type FormState } from "../../lib/planForm";
import { EXPLORER_TX_URL } from "../../lib/config";
import { useInterval } from "../../lib/useTick";

const clock = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

export default function DemoPage() {
  const api = useMemo(() => new DemoApi(), []);
  const [form, setForm] = useState<FormState>(DEFAULT_FORM);
  const [flow, setFlow] = useState<FlowState>(initialState);
  const [formErrors, setFormErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(0);
  const [server, setServer] = useState<{ ok: true; status: StatusResponse } | { ok: false; error: string } | null>(null);
  const abort = useRef(false);
  const flowRef = useRef(flow);
  flowRef.current = flow;

  useInterval(() => setNow(Date.now()), 500);
  const refreshServer = () =>
    api.status().then((status) => setServer({ ok: true, status })).catch((e) => setServer({ ok: false, error: e instanceof Error ? e.message : String(e) }));
  useEffect(() => {
    void refreshServer();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Step 0 changes the balances: show the new ones as soon as it finishes (not only when the whole run ends).
  const topupStatus = flow.steps.topup.status;
  useEffect(() => {
    if (topupStatus === "done") void refreshServer();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topupStatus]);

  const deps = (): FlowDeps => ({
    api,
    now: Date.now,
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    onChange: (s) => {
      flowRef.current = s;
      setFlow(s);
    },
    isAborted: () => abort.current,
  });

  const planned = flow.plan !== undefined;
  async function withRequest(fn: (request: NonNullable<ReturnType<typeof requestOf>>) => Promise<void>) {
    // After the plan exists the request is fixed (the plan hash would change otherwise): reuse the one it was built from.
    const request = flowRef.current.request ?? requestOf(form, setFormErrors);
    if (!request) return;
    setFormErrors([]);
    abort.current = false;
    setBusy(true);
    try {
      await fn(request);
    } finally {
      setBusy(false);
      void refreshServer();
    }
  }
  const runAllClick = () => withRequest(async (req) => void (await runAll(flowRef.current, req, deps())));
  const runOne = (id: StepId) => withRequest(async (req) => void (await runStep(id, flowRef.current, req, deps())));
  const reset = () => {
    abort.current = true;
    setFlow(initialState());
    flowRef.current = initialState();
    setBusy(false);
  };

  return (
    <>
      <h1>Run the demo</h1>
      <p className="muted">
        A local demo server runs the real off-chain code on Cardano Preprod with throwaway demo wallets: plan, certificate, funding and withdrawals. It is a demo setup, not a production design (the server holds the demo keys).
        The same plan can be checked by anyone on <Link href="/verify">/verify</Link> without a wallet.
      </p>

      <ServerCard server={server} onRefresh={refreshServer} />

      <h2>Plan</h2>
      <PlanForm form={form} onChange={setForm} disabled={busy || planned} />
      {planned && <div className="muted">The plan is built: its hash fixes these values. Reset to change them.</div>}
      {formErrors.length > 0 && <div className="card bad"><b>Fix the form</b><ul>{formErrors.map((e) => <li key={e}>{e}</li>)}</ul></div>}

      <div className="row" style={{ margin: "12px 0" }}>
        <button type="button" className="primary" disabled={busy} onClick={runAllClick}>Run all</button>
        <button type="button" disabled={!busy} onClick={() => (abort.current = true)}>Stop</button>
        <button type="button" disabled={busy} onClick={reset}>Reset</button>
      </div>

      {STEP_ORDER.map((id) => {
        const s = flow.steps[id];
        return (
          <div className="card" key={id}>
            <div className="row">
              <b style={{ flex: 1 }}>{STEP_TITLE[id]}</b>
              <span className={s.status === "done" ? "ok" : s.status === "error" ? "bad" : s.status === "running" ? "warn" : "gray"}>
                {s.status === "idle" ? "not started" : s.status}
              </span>
              <button type="button" disabled={busy} onClick={() => runOne(id)}>{s.status === "error" ? "Retry" : "Run"}</button>
            </div>
            {s.note && <div>{s.note}</div>}
            {s.log.map((l, i) => <div key={i} className="muted">{l}</div>)}
            {s.error && <div className="bad"><b>Error:</b> {s.error}</div>}
            {id === "receipt" && flow.receipt && (
              <div className="muted">
                Policy <code>{flow.receipt.policyId}</code>
                {flow.receipt.txHash && <> · mint tx <a href={`${EXPLORER_TX_URL}${flow.receipt.txHash}`} target="_blank" rel="noreferrer"><code>{shortHex(flow.receipt.txHash)}</code></a></>}
              </div>
            )}
            {id === "verify" && flow.verifyPath && <div><a href={flow.verifyPath} target="_blank" rel="noreferrer">Open the verification page</a></div>}
            {id === "claims" && flow.claims.length > 0 && (
              <table style={{ marginTop: 8 }}>
                <thead><tr><th>Row</th><th>Beneficiary</th><th>Withdraws at</th><th>Status</th><th /></tr></thead>
                <tbody>
                  {flow.claims.map((c) => (
                    <tr key={c.rowId}>
                      <td>{c.rowId}</td>
                      <td>{c.who.length > 12 ? shortHex(c.who, 14, 6) : c.who}</td>
                      <td>
                        {formatLocalDateTime(c.claimAt)}
                        {c.status === "waiting" && now > 0 && <div className="muted">{now < c.claimAt ? `in ${clock(c.claimAt - now)}` : "due now"}</div>}
                      </td>
                      <td>
                        {c.status}
                        {c.amount && <div className="muted">amount {c.amount}</div>}
                        {c.txHash && <div><a href={`${EXPLORER_TX_URL}${c.txHash}`} target="_blank" rel="noreferrer"><code>{shortHex(c.txHash)}</code></a></div>}
                        {c.note && <div className="muted">{c.note}</div>}
                        {c.error && <div className="bad">{c.error}</div>}
                      </td>
                      <td>
                        {c.status !== "skipped" && c.status !== "done" && (
                          <button type="button" disabled={busy || c.status === "running"} onClick={() => withRequest(async () => void setFlow(await claimNow(flowRef.current, c.rowId, deps())))}>Withdraw now</button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        );
      })}
      {flow.plan && (
        <div className="muted">
          Calendar: starts {formatLocalDateTime(flow.plan.plan.allocations[0].startTime)}; row ends{" "}
          {flow.plan.plan.allocations.map((r) => `${r.id} ${formatLocalDateTime(r.endTime)}`).join(" · ")}. Fund before the first end, or the server refuses the plan.
        </div>
      )}
    </>
  );
}

function requestOf(form: FormState, setErrors: (e: string[]) => void) {
  const v = validateForm(form);
  if (!v.ok) {
    setErrors(v.errors);
    return null;
  }
  return v.request;
}

function ServerCard({ server, onRefresh }: { server: { ok: true; status: StatusResponse } | { ok: false; error: string } | null; onRefresh: () => void }) {
  if (!server) return <div className="card gray">Checking the demo server...</div>;
  if (!server.ok) {
    return (
      <div className="card bad">
        <b>Demo server not reachable.</b> {server.error}
        <div className="muted">Start it next to this app (see the README), then <button type="button" onClick={onRefresh}>check again</button>.</div>
      </div>
    );
  }
  const { status } = server;
  return (
    <div className="card">
      <div className="ok"><b>Demo server online</b> · {status.network}</div>
      <table style={{ marginTop: 6 }}>
        <thead><tr><th>Wallet</th><th>Address</th><th>tADA</th><th>Tokens</th></tr></thead>
        <tbody>
          {(["funder", "b1", "b2"] as const).map((k) => {
            const w = status.wallets[k];
            return (
              <tr key={k}>
                <td>{k}</td>
                <td className="mono" title={w.address}>{shortHex(w.address, 16, 8)}</td>
                <td>{/^\d+$/.test(w.lovelace) ? formatUnits(BigInt(w.lovelace)) : "?"}</td>
                <td>{w.tokens.length === 0 ? "none" : w.tokens.map((t) => `${shortHex(t.unit, 8, 6)}: ${t.quantity}`).join(", ")}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="muted">Step 0 tops up b1 and b2 from the funder when they hold less than 10 tADA (they need tADA for fees and collateral). If the funder itself is low, use the Preprod faucet.</div>
    </div>
  );
}
