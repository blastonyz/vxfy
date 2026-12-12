"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { DEMO_TX_REFS, PLAN_URL, PROVIDER_KIND } from "../lib/config";
import { mockVerifyPath } from "../lib/mockProvider";
import { parseAndHashPlan } from "../lib/plan";
import { PREPROD_DEMOS } from "../lib/preprodDemos";

export default function Home() {
  const [demoLink, setDemoLink] = useState<string | null>(null);
  useEffect(() => {
    if (PROVIDER_KIND !== "mock" && !DEMO_TX_REFS) return;
    fetch(PLAN_URL)
      .then((r) => r.text())
      .then((t) => {
        const { plan, hash } = parseAndHashPlan(t);
        if (PROVIDER_KIND !== "mock") return setDemoLink(DEMO_TX_REFS ? `/verify?plan=${hash}&tx=${encodeURIComponent(DEMO_TX_REFS)}` : null);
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
      <p className="muted">{PROVIDER_KIND === "mock" ? "Simulated chain." : "Cardano Preprod · Live verification"}</p>
      <div className="card">
        {PROVIDER_KIND === "mock" ? (
          <ul>
            <li><Link href={demoLink ?? "/verify"}>Verify the simulated campaign</Link></li>
            <li><Link href="/batch">Simulate batch funding</Link></li>
            <li><Link href="/claim">Simulate a withdrawal</Link></li>
          </ul>
        ) : (
          <>
            <ul>
              {PREPROD_DEMOS.map(({ label, planHash, refs }) => (
                <li key={planHash}>
                  <Link href={`/verify?${new URLSearchParams({ plan: planHash, tx: refs.join(",") })}`}>
                    Verify the {label} campaign
                  </Link>
                </li>
              ))}
              {demoLink && <li><Link href={demoLink}>Verify the configured campaign</Link></li>}
            </ul>
            <ul>
              <li><Link href="/demo">Run the demo</Link> <span className="muted">(plan, certificate, funding and timed withdrawals; needs the local demo server)</span></li>
              <li><Link href="/plan">Build a plan</Link></li>
            </ul>
            <p className="muted">Without the demo server, preprod funding and withdrawals use the off-chain CLI.</p>
          </>
        )}
      </div>
    </>
  );
}
