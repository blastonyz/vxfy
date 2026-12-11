"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { PLAN_URL, PROVIDER_KIND } from "../lib/config";
import { mockVerifyPath } from "../lib/mockProvider";
import { parseAndHashPlan } from "../lib/plan";

export default function Home() {
  const [demoLink, setDemoLink] = useState<string | null>(null);
  useEffect(() => {
    fetch(PLAN_URL)
      .then((r) => r.text())
      .then((t) => {
        const { plan } = parseAndHashPlan(t);
        const ids = plan.allocations.slice(0, -1).map((r) => r.id);
        setDemoLink(mockVerifyPath(plan, ids));
      })
      .catch(() => setDemoLink(null));
  }, []);

  return (
    <>
      <h1>Vxfy</h1>
      <p>
        A treasury or DAO prefunds grants as linear vesting; each beneficiary withdraws what has accrued; anyone can verify the
        funding per allocation (Proof of Distribution).
      </p>
      <p className="muted">Data provider: <b>{PROVIDER_KIND}</b> (simulated chain, no wallet, no network calls).</p>
      <div className="card">
        <ol>
          <li><Link href="/batch">DAO batch</Link> - load the plan, see which rows are funded, fund the missing one.</li>
          <li><Link href="/claim">Beneficiary</Link> - watch the available balance grow and withdraw part of it.</li>
          <li>
            <Link href="/verify">Public verification</Link>
            {demoLink && <> - <Link href={demoLink}>open the demo link (2 of 3 funded)</Link></>}
          </li>
        </ol>
      </div>
    </>
  );
}
