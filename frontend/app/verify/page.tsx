"use client";
import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import StatusBadge from "../../components/StatusBadge";
import { computeCoverage, formatAmountCoverage, formatRowsCoverage } from "../../lib/coverage";
import { ASSET_DECIMALS, PLAN_URL, PROVIDER_KIND } from "../../lib/config";
import { assetLabel, formatDate, formatUnits, shortHex } from "../../lib/format";
import { parseAndHashPlan } from "../../lib/plan";
import { createProvider } from "../../lib/provider";
import type { Plan, RowReport, StrayOutput } from "../../lib/types";
import { describeError } from "../../lib/usePlan";
import { parseTxRefs, verifyFromRefsDetailed } from "../../lib/verifier";

type Result =
  | { kind: "loading" }
  | { kind: "empty" }
  | { kind: "error"; issues: string[] }
  | { kind: "mismatch"; linkHash: string; fileHash: string }
  | { kind: "ok"; plan: Plan; hash: string; reports: RowReport[]; strays: StrayOutput[]; invalidRefs: string[] };

function Verify() {
  const params = useSearchParams();
  const linkHash = (params.get("plan") ?? "").trim().toLowerCase();
  const txParam = params.get("tx") ?? "";
  const [res, setRes] = useState<Result>({ kind: "loading" });
  const [fileHash, setFileHash] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      if (!linkHash) return setRes({ kind: "empty" });
      try {
        // 1. Plan: fetch from the stable URL, RECOMPUTE the hash, compare with the link.
        //    No wallet and no local state anywhere in this page.
        const r = await fetch(PLAN_URL, { cache: "no-store" });
        if (!r.ok) throw new Error(`Could not load the plan from ${PLAN_URL} (${r.status})`);
        const { plan, hash } = parseAndHashPlan(await r.text());
        if (hash !== linkHash) return alive && setRes({ kind: "mismatch", linkHash, fileHash: hash });
        // 3. Funding: provider in public view (never touches local state).
        const { refs, invalid } = parseTxRefs(txParam);
        const provider = createProvider(plan, { publicView: true });
        const { reports, strays } = await verifyFromRefsDetailed(plan, provider, refs);
        if (alive) setRes({ kind: "ok", plan, hash, reports, strays, invalidRefs: invalid });
      } catch (e) {
        if (alive) setRes({ kind: "error", issues: describeError(e) });
      }
    })();
    return () => {
      alive = false;
    };
  }, [linkHash, txParam]);

  return (
    <>
      <h1>Proof of Distribution</h1>
      <p className="muted">Public view: no wallet, no local state, no identity labels. Verifies ONE campaign (plan + tx references); it does not discover all locks on the network. Data source: {PROVIDER_KIND === "mock" ? "mock (simulated chain)" : "Cardano preprod (read through a server-side proxy; no key in your browser)"}.</p>

      {res.kind === "loading" && <p>Verifying...</p>}
      {res.kind === "empty" && <p>Add a plan and tx references to verify a campaign: <code>/verify?plan=&lt;hash&gt;&amp;tx=&lt;txHash#index,...&gt;</code></p>}
      {res.kind === "error" && (
        <div className="card bad"><b>Could not verify</b><ul>{res.issues.map((i) => <li key={i}>{i}</li>)}</ul></div>
      )}
      {res.kind === "mismatch" && (
        <div className="card bad">
          <b>Plan hash does NOT match the link. Do not trust this plan.</b>
          <div>Hash in link: <code>{res.linkHash}</code></div>
          <div>Hash of file: <code>{res.fileHash}</code></div>
        </div>
      )}
      {res.kind === "ok" && <Report res={res} fileHash={fileHash} setFileHash={setFileHash} />}
    </>
  );
}

function Report({ res, fileHash, setFileHash }: { res: Extract<Result, { kind: "ok" }>; fileHash: string | null; setFileHash: (h: string | null) => void }) {
  const c = computeCoverage(res.plan, res.reports);
  return (
    <>
      <h2>1. Plan</h2>
      <div className="card">
        <div className="ok"><b>Hash recomputed from the plan file and it matches the link.</b></div>
        <div>Plan hash: <code>{res.hash}</code></div>
        <div className="muted">The hash fixes ONE version of the plan. That it is the official plan is stated by the issuer, not by the chain.</div>
        <div style={{ marginTop: 8 }}>
          Check your own copy:{" "}
          <input
            type="file"
            accept="application/json,.json"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              try { setFileHash(parseAndHashPlan(await f.text()).hash); } catch { setFileHash("invalid"); }
            }}
          />
          {fileHash && (
            <span className={fileHash === res.hash ? "ok" : "bad"}>
              {" "}{fileHash === res.hash ? "Same hash" : fileHash === "invalid" ? "Invalid plan file" : "Different hash"}
            </span>
          )}
        </div>
      </div>

      <h2>2. Commitment receipt</h2>
      <div className="card gray">
        Not checked in mock mode. A receipt would attest that the issuer committed to this plan version; it does NOT promise funding.
        {/* TODO(real): recompute the receipt policy ID (vxfy_commitment applied to issuer, fee params, seed), find the earliest mint of asset name = plan hash. */}
      </div>

      <h2>3. Funding</h2>
      <div className="card">
        <div>Coverage (rows): <b>{formatRowsCoverage(c)}</b></div>
        {c.amounts.map((a) => (
          <div key={a.asset.policyId + a.asset.assetName}>Coverage (amount): <b>{formatAmountCoverage(a, ASSET_DECIMALS)}</b></div>
        ))}
        {res.invalidRefs.length > 0 && <div className="bad">Ignored invalid tx references: {res.invalidRefs.join(", ")}</div>}
      </div>
      <table>
        <thead>
          <tr><th>Row</th><th>Credential</th><th>Amount</th><th>Start</th><th>End</th><th>Recovery</th><th>Status</th><th>Evidence</th></tr>
        </thead>
        <tbody>
          {res.plan.allocations.map((row) => {
            const rep = res.reports.find((r) => r.rowId === row.id)!;
            return (
              <tr key={row.id}>
                <td>{row.id}</td>
                <td className="mono" title={row.beneficiary.hash}>{shortHex(row.beneficiary.hash)}</td>
                <td>{formatUnits(BigInt(row.amount))} {assetLabel(row.asset)}</td>
                <td>{formatDate(row.startTime)}</td>
                <td>{formatDate(row.endTime)}</td>
                <td>{formatDate(row.recoveryTime)}</td>
                <td><StatusBadge report={rep} />{rep.reason && <div className="muted">{rep.reason}</div>}</td>
                <td className="mono">{rep.evidence ? `${shortHex(rep.evidence.txHash)}#${rep.evidence.outputIndex}` : "none"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {res.strays.length > 0 && (
        <>
          <h2>4. Outputs that do not match the plan</h2>
          <div className="card">
            <table>
              <thead><tr><th>Evidence</th><th>Closest row</th><th>Why it does not match</th><th>Locker can recover from</th></tr></thead>
              <tbody>
                {res.strays.map((s) => (
                  <tr key={`${s.evidence.txHash}#${s.evidence.outputIndex}`}>
                    <td className="mono">{shortHex(s.evidence.txHash)}#{s.evidence.outputIndex}</td>
                    <td>{s.rowId ?? "none"}</td>
                    <td className="bad">{s.reason}</td>
                    <td>{s.recoveryTime ? formatDate(s.recoveryTime) : "unknown"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="muted">These funds are stranded until the recovery date: the vesting contract does not validate a lock when it is created.</div>
          </div>
        </>
      )}
    </>
  );
}

export default function VerifyPage() {
  return (
    <Suspense fallback={<p>Loading...</p>}>
      <Verify />
    </Suspense>
  );
}
