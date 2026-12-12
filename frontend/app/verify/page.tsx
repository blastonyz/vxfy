"use client";
import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import StatusBadge from "../../components/StatusBadge";
import { computeCoverage, formatAmountCoverage, formatRowsCoverage } from "../../lib/coverage";
import { ASSET_DECIMALS, EXPLORER_TX_URL, PLAN_URL, PROVIDER_KIND, RECEIPT_POLICY_ID } from "../../lib/config";
import { assetLabel, formatLocalDateTime, formatUnits, shortHex } from "../../lib/format";
import { parseAndHashPlan } from "../../lib/plan";
import { createProvider } from "../../lib/provider";
import { loadPlanForVerify, resolvePolicy } from "../../lib/verifyInputs";
import type { Plan, ReceiptReport, RowReport, StrayOutput } from "../../lib/types";
import { describeError } from "../../lib/usePlan";
import { parseTxRefs, verifyFromRefsDetailed, verifyReceiptFromProvider } from "../../lib/verifier";

type Result =
  | { kind: "loading" }
  | { kind: "empty" }
  | { kind: "error"; issues: string[] }
  | { kind: "mismatch"; linkHash: string; fileHash: string }
  | { kind: "ok"; plan: Plan; hash: string; reports: RowReport[]; strays: StrayOutput[]; receipt: ReceiptReport; invalidRefs: string[] };

function Verify() {
  const params = useSearchParams();
  const linkHash = (params.get("plan") ?? "").trim().toLowerCase();
  const policy = resolvePolicy(params.get("policy"), RECEIPT_POLICY_ID);
  // A raw "#" in the link starts the URL fragment and the browser cuts the query there, so links like
  // ...&tx=aaa#0,bbb#0 arrive as tx="aaa" + hash "#0,bbb#0". Re-join them so such links still work.
  const rawHash = typeof window === "undefined" ? "" : window.location.hash;
  const txParam = (params.get("tx") ?? "") + (rawHash && !(params.get("tx") ?? "").includes("#") ? rawHash : "");
  const [res, setRes] = useState<Result>({ kind: "loading" });
  const [fileHash, setFileHash] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      if (!linkHash) return setRes({ kind: "empty" });
      try {
        // 1. Plan: fetch from the stable URL, RECOMPUTE the hash, compare with the link.
        //    No wallet and no local state anywhere in this page.
        const src = await loadPlanForVerify({ linkHash, providerKind: PROVIDER_KIND, planUrl: PLAN_URL });
        const { plan, hash } = parseAndHashPlan(src.text);
        if (hash !== linkHash) return alive && setRes({ kind: "mismatch", linkHash, fileHash: hash });
        // 3. Funding: provider in public view (never touches local state).
        const { refs, invalid } = parseTxRefs(txParam);
        const provider = createProvider(plan, { publicView: true, receiptPolicyId: policy.policyId });
        const [{ reports, strays }, receipt] = await Promise.all([
          verifyFromRefsDetailed(plan, provider, refs),
          verifyReceiptFromProvider(hash, provider, policy.policyId),
        ]);
        if (alive) setRes({ kind: "ok", plan, hash, reports, strays, receipt, invalidRefs: invalid });
      } catch (e) {
        if (alive) setRes({ kind: "error", issues: describeError(e) });
      }
    })();
    return () => {
      alive = false;
    };
  }, [linkHash, policy.policyId, txParam]);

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
      {res.kind === "ok" && <Report res={res} fileHash={fileHash} setFileHash={setFileHash} policyNote={policy.note ?? (policy.fromLink ? "Receipt policy ID taken from the link (public data): check it matches the one the issuer published." : undefined)} />}
    </>
  );
}

function Report({ res, fileHash, setFileHash, policyNote }: { res: Extract<Result, { kind: "ok" }>; fileHash: string | null; setFileHash: (h: string | null) => void; policyNote?: string }) {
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
      <ReceiptCard receipt={res.receipt} />
      {policyNote && <div className="muted">{policyNote}</div>}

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
                <td>{formatLocalDateTime(row.startTime)}</td>
                <td>{formatLocalDateTime(row.endTime)}</td>
                <td>{formatLocalDateTime(row.recoveryTime)}</td>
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
                    <td>{s.recoveryTime ? formatLocalDateTime(s.recoveryTime) : "unknown"}</td>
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

function ReceiptCard({ receipt: r }: { receipt: ReceiptReport }) {
  const scope = (
    <div className="muted">
      A receipt attests that the issuer signed this plan hash (minting it requires the issuer&apos;s key). It does NOT mean the DAO approved the plan and it does NOT promise funding: funding is checked in section 3.
    </div>
  );
  switch (r.status) {
    case "found":
      return (
        <div className="card">
          <div className="ok"><b>Receipt found.</b></div>
          <div>Policy ID: <code>{r.policyId}</code></div>
          <div>Asset name (= plan hash): <code>{r.assetName}</code></div>
          <div>Mint tx: {r.mintTxHash ? <a href={`${EXPLORER_TX_URL}${r.mintTxHash}`} target="_blank" rel="noreferrer"><code>{shortHex(r.mintTxHash)}</code></a> : "not reported by the provider"}</div>
          <div className="muted">This page trusts the configured policy ID: it does not recompute it from the issuer, fee and seed parameters.</div>
          {scope}
        </div>
      );
    case "absent":
      return (
        <div className="card gray">
          <div><b>No receipt found</b> for this plan hash under policy <code>{shortHex(r.policyId, 10, 6)}</code>. The issuer has not minted one, or it was minted under another policy.</div>
          {scope}
        </div>
      );
    case "mismatch":
      return (
        <div className="card bad">
          <div><b>An asset with this plan hash exists under policy {shortHex(r.policyId, 10, 6)}, but it is not a valid receipt:</b> {r.reason}.</div>
          {scope}
        </div>
      );
    case "unknown":
      return (
        <div className="card warn">
          <div><b>Could not read the receipt</b> ({r.reason}). This does NOT mean there is none: try again later.</div>
          {scope}
        </div>
      );
    case "not-configured":
      return (
        <div className="card gray">
          <div>Receipt check is not configured on this deployment (<code>NEXT_PUBLIC_RECEIPT_POLICY_ID</code>){r.reason ? `: ${r.reason}` : ""}. The plan hash and the funding below do not depend on it.</div>
          {scope}
        </div>
      );
    case "not-checked":
      return (
        <div className="card gray">
          <div>Not checked: this view reads a simulated chain.</div>
          {scope}
        </div>
      );
  }
}

export default function VerifyPage() {
  return (
    <Suspense fallback={<p>Loading...</p>}>
      <Verify />
    </Suspense>
  );
}
