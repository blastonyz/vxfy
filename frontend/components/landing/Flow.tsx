"use client";

import { useRef } from "react";
import Link from "next/link";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { reducedMotion, useLandingMotion } from "./motion";
import type { LandingData } from "./types";
import styles from "./Flow.module.css";

const STEPS = [
  {
    n: "01",
    title: "Fund",
    body: "The operator prefunds the batch: one reservation, then one lock per recipient. Nothing is promised that is not on chain.",
  },
  {
    n: "02",
    title: "Commit",
    body: "The plan is hashed and a receipt is minted on Cardano. The receipt proves the issuer signed the plan hash and paid the fee. It does not prove more than that.",
  },
  {
    n: "03",
    title: "Withdraw",
    body: "Recipients withdraw what has vested. Release is linear over the term; the chain's latest block time sets the exact amount.",
  },
  {
    n: "04",
    title: "Verify",
    body: "Anyone opens a link and sees, grant by grant, what is funded. No wallet, no account.",
  },
];

const LIMITS =
  "Preprod test funds only · Full prefund required · One UTxO per beneficiary · Pre-release contracts library · Demo mode wallets are custodial on the local server · Built by one developer with LLM assistance (see the README)";

export default function Flow({ data }: { data: LandingData }) {
  const ref = useRef<HTMLElement>(null);

  useLandingMotion(ref, (root) => {
    const steps = Array.from(root.querySelectorAll<HTMLElement>("[data-step]"));
    const fill = root.querySelector<HTMLElement>("[data-fill]");
    const list = root.querySelector<HTMLElement>("[data-steps]");
    if (!list || !fill) return;

    if (reducedMotion()) {
      steps.forEach((s) => s.classList.add(styles.active));
      return;
    }

    gsap.set(fill, { scaleY: 0 });
    steps.forEach((s) => s.classList.remove(styles.active));
    gsap.from(root.querySelectorAll("[data-head]"), {
      y: 30,
      opacity: 0,
      duration: 0.8,
      stagger: 0.1,
      ease: "power3.out",
      scrollTrigger: { trigger: root, start: "top 75%", once: true },
    });
    gsap.from(root.querySelectorAll("[data-try]"), {
      y: 30,
      opacity: 0,
      duration: 0.8,
      ease: "power3.out",
      scrollTrigger: { trigger: "[data-try]", start: "top 85%", once: true },
    });

    const setActive = (idx: number) =>
      steps.forEach((s, i) => s.classList.toggle(styles.active, i <= idx));

    const tween = gsap.to(fill, {
      scaleY: 1,
      ease: "none",
      scrollTrigger: {
        trigger: list,
        start: "top 60%",
        end: "bottom 60%",
        scrub: 0.5,
      },
    });

    const triggers = steps.map((s, i) =>
      ScrollTrigger.create({
        trigger: s,
        start: "top 65%",
        onEnter: () => setActive(i),
        onLeaveBack: () => setActive(i - 1),
      }),
    );

    return () => {
      tween.scrollTrigger?.kill();
      tween.kill();
      triggers.forEach((t) => t.kill());
    };
  });

  const links = data.verifyLinks.length > 0 ? data.verifyLinks : [{ label: "Open the verifier", href: "/verify" }];

  return (
    <section id="flow" ref={ref} className={`lp-section ${styles.flow}`} aria-labelledby="flow-title">
      <div className="lp-inner">
        <div className={styles.head} data-head>
          <span className="lp-eyebrow">How it works</span>
          <h2 id="flow-title" className={styles.title}>
            <span className="lp-display">From promise </span>
            <span className="lp-ital lp-lime">to proof</span>
          </h2>
        </div>

        <ol className={styles.steps} data-steps>
          <div className={styles.rail} aria-hidden="true">
            <div className={styles.fill} data-fill />
          </div>
          {STEPS.map((s) => (
            <li key={s.n} className={`${styles.step} ${styles.active}`} data-step>
              <div className={`lp-card ${styles.card}`} data-tilt>
                <span className={`lp-display ${styles.num}`} aria-hidden="true">
                  {s.n}
                </span>
                <h3 className={`lp-ital ${styles.stepTitle}`}>{s.title}</h3>
                <p className={styles.body}>{s.body}</p>
              </div>
            </li>
          ))}
        </ol>

        <div className={styles.try} data-try>
          <h3 className={`lp-display ${styles.tryTitle}`}>Try it on Preprod</h3>
          <div className={styles.actions}>
            {links.map((l, i) => (
              <Link
                key={l.href + l.label}
                href={l.href}
                className={`lp-btn ${i === 0 ? "lp-btn-primary" : "lp-btn-ghost"}`}
                data-magnetic
              >
                {l.label}
              </Link>
            ))}
            {data.demoHref !== null && (
              <span className={styles.demo}>
                <Link href={data.demoHref} className="lp-btn lp-btn-ghost" data-magnetic>
                  Run the demo
                </Link>
                <small className={styles.muted}>Needs the local demo server</small>
              </span>
            )}
            <Link href="/plan" className="lp-btn lp-btn-ghost" data-magnetic>
              Build a plan
            </Link>
          </div>
          {data.mock && <p className={styles.muted}>Simulated chain</p>}
        </div>

        <footer className={styles.limits}>
          <p>{LIMITS}</p>
          <a href="https://github.com/blastonyz/vxfy" target="_blank" rel="noopener noreferrer">
            Source on GitHub
          </a>
        </footer>
      </div>
    </section>
  );
}
