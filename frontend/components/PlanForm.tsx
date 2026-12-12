"use client";
import { MAX_ROWS, type FormRow, type FormState } from "../lib/planForm";

export default function PlanForm({ form, onChange, disabled }: { form: FormState; onChange: (f: FormState) => void; disabled?: boolean }) {
  const setRow = (i: number, patch: Partial<FormRow>) => onChange({ ...form, rows: form.rows.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  return (
    <div className="card">
      <table>
        <thead>
          <tr><th>Row</th><th>Beneficiary</th><th>Asset</th><th>Amount</th><th>Ends (min after start)</th><th /></tr>
        </thead>
        <tbody>
          {form.rows.map((r, i) => (
            <tr key={i}>
              <td>g{String(i + 1).padStart(2, "0")}</td>
              <td>
                <input type="text" list="demo-beneficiaries" value={r.beneficiary} disabled={disabled} aria-label={`Beneficiary of row ${i + 1}`}
                  onChange={(e) => setRow(i, { beneficiary: e.target.value })} style={{ width: 220 }} />
              </td>
              <td>
                <select value={r.unit} disabled={disabled} aria-label={`Asset of row ${i + 1}`} onChange={(e) => setRow(i, { unit: e.target.value === "tusdm" ? "tusdm" : "ada" })}>
                  <option value="ada">ADA</option>
                  <option value="tusdm">tUSDM</option>
                </select>
              </td>
              <td>
                <input type="text" value={r.amount} disabled={disabled} aria-label={`Amount of row ${i + 1}`} onChange={(e) => setRow(i, { amount: e.target.value })} style={{ width: 110 }} />
                <div className="muted">{r.unit === "ada" ? "ADA" : "base units"}</div>
              </td>
              <td><input type="text" value={r.endsAfterMin} disabled={disabled} aria-label={`End of row ${i + 1}`} onChange={(e) => setRow(i, { endsAfterMin: e.target.value })} style={{ width: 70 }} /></td>
              <td>
                <button type="button" disabled={disabled || form.rows.length <= 1} onClick={() => onChange({ ...form, rows: form.rows.filter((_, j) => j !== i) })}>Remove</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <datalist id="demo-beneficiaries"><option value="b1" /><option value="b2" /></datalist>
      <div className="row" style={{ marginTop: 10 }}>
        <button type="button" disabled={disabled || form.rows.length >= MAX_ROWS}
          onClick={() => onChange({ ...form, rows: [...form.rows, { beneficiary: "", unit: "ada", amount: "", endsAfterMin: "1" }] })}>Add row</button>
        <label>Starts in (min) <input type="text" value={form.startInMin} disabled={disabled} onChange={(e) => onChange({ ...form, startInMin: e.target.value })} style={{ width: 60 }} /></label>
        <label>Recovery after the last end (min) <input type="text" value={form.recoveryAfterMin} disabled={disabled} onChange={(e) => onChange({ ...form, recoveryAfterMin: e.target.value })} style={{ width: 60 }} /></label>
      </div>
      <div className="muted" style={{ marginTop: 6 }}>
        b1 and b2 are throwaway demo wallets held by the local demo server (they can withdraw from the app). Any other beneficiary must be a preprod address and withdraws with its own wallet.
      </div>
    </div>
  );
}
