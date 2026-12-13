"use client";
import "@fontsource/anton/latin-400.css";
import "@fontsource/barlow-condensed/latin-700.css";
import "@fontsource/barlow-condensed/latin-800-italic.css";
import "@fontsource-variable/space-grotesk/index.css";
import "./landing.css";
import { useEffect, useMemo, useState } from "react";
import { DEMO_TX_REFS, PLAN_URL, PROVIDER_KIND } from "../lib/config";
import { mockVerifyPath } from "../lib/mockProvider";
import { parseAndHashPlan } from "../lib/plan";
import { PREPROD_DEMOS } from "../lib/preprodDemos";
import Hero from "../components/landing/Hero";
import Result from "../components/landing/Result";
import Markets from "../components/landing/Markets";
import Flow from "../components/landing/Flow";
import type { LandingData } from "../components/landing/types";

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

  const data = useMemo<LandingData>(() => {
    const mock = PROVIDER_KIND === "mock";
    if (mock) {
      return { mock, verifyLinks: [{ label: "Verify the simulated campaign", href: demoLink ?? "/verify" }], demoHref: null };
    }
    const verifyLinks = PREPROD_DEMOS.map(({ label, planHash, refs }) => ({
      label: `Verify the ${label} campaign`,
      href: `/verify?${new URLSearchParams({ plan: planHash, tx: refs.join(",") })}`,
    }));
    if (demoLink) verifyLinks.push({ label: "Verify the configured campaign", href: demoLink });
    return { mock, verifyLinks, demoHref: "/demo" };
  }, [demoLink]);

  return (
    <div className="landing">
      <Hero data={data} />
      <Result data={data} />
      <Markets data={data} />
      <Flow data={data} />
    </div>
  );
}
