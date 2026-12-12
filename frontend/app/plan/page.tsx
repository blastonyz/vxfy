"use client";
import { useMemo, useState } from "react";
import PlanForm from "../../components/PlanForm";
import { DemoApi } from "../../lib/demoClient";
import { describeError } from "../../lib/usePlan";
import { checkServerPlan, DEFAULT_FORM, validateForm, type CheckedPlan, type FormState } from "../../lib/planForm";

export default function PlanPage() {
  const api = useMemo(() => new DemoApi(), []);
  const [form, setForm] = useState<FormState>(DEFAULT_FORM);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [built, setBuilt] = useState<CheckedPlan | null>(null);

  async function build() {
    setErrors([]);
    setBuilt(null);
    const v = validateForm(form);
    if (!v.ok) return setErrors(v.errors);
    setBusy(true);
    try {
      setBuilt(checkServerPlan(await api.createPlan(v.request)));
    } catch (e) {
      setErrors(describeError(e));
    } finally {
      setBusy(false);
    }
  }

  function download() {
    if (!built) return;
    const url = URL.createObjectURL(new Blob([built.file], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `vxfy-plan-${built.hash.slice(0, 8)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <>
      <h1>Build a plan</h1>
      <p className="muted">
        Add the beneficiaries and amounts. The plan is a JSON file; its hash is recomputed here from the file the server returns, so you do not have to trust the server for it.
        Funding and the certificate come next, on the <a href="/demo">demo</a> page.
      </p>
      <PlanForm form={form} onChange={setForm} disabled={busy} />
      <div className="row">
        <button type="button" className="primary" disabled={busy} onClick={build}>{busy ? "Building..." : "Build plan"}</button>
      </div>
      {errors.length > 0 && (
        <div className="card bad"><b>Could not build the plan</b><ul>{errors.map((e) => <li key={e}>{e}</li>)}</ul></div>
      )}
      {built && (
        <>
          <h2>Plan hash</h2>
          <div className="card">
            <div className="ok"><b>Hash recomputed in this page and it matches the server.</b></div>
            <div><code>{built.hash}</code></div>
            {built.warnings.map((w) => <div key={w} className="warn">{w}</div>)}
            <div className="row" style={{ marginTop: 8 }}>
              <button type="button" onClick={download}>Download plan.json</button>
              <a href={`/verify?plan=${built.hash}`}>Open in /verify</a>
            </div>
          </div>
          <h2>Canonical JSON (what is hashed)</h2>
          <div className="card"><code>{built.canonical}</code></div>
        </>
      )}
    </>
  );
}
