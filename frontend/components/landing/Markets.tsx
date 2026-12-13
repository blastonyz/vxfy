"use client";

import { useRef, type ReactNode } from "react";
import Link from "next/link";
import gsap from "gsap";
import { useLandingMotion, reducedMotion } from "./motion";
import type { LandingData } from "./types";
import styles from "./Markets.module.css";

interface Market {
  name: string;
  application: string;
  pays: string;
  enters: string;
  icon: ReactNode;
  live?: boolean;
}

const svgProps = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.7,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
};

const MARKETS: Market[] = [
  {
    name: "Payroll and contractor settlements",
    application:
      "An operator already calculated what is owed for a period. Fund the batch and each recipient withdraws what the schedule allows, with no chasing individual transfers.",
    pays: "The crypto payroll platform or the company settling recurring payments.",
    enters: "after someone calculated the payout.",
    icon: (
      <svg {...svgProps}>
        <circle cx="9" cy="8" r="3" />
        <path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6" />
        <path d="M17 7v6m-3-3h6" />
      </svg>
    ),
  },
  {
    name: "RWA and yield products",
    application:
      "An issuer receives income, calculates the split and funds the approved distributions. The investor can check that their payment is backed and when they can withdraw it.",
    pays: "The issuer or administrator who runs several vehicles and must report to investors.",
    enters: "after the money was collected and the split approved.",
    icon: (
      <svg {...svgProps}>
        <path d="M3 20h18M5 20V10m5 10V10m4 10V10m5 10V10M2 10l10-6 10 6" />
      </svg>
    ),
  },
  {
    name: "Grants and incentives",
    application:
      "A DAO approves a program, funds the allocations and publishes a link where each beneficiary sees their backing.",
    pays: "The treasury or program administrator.",
    enters: "once the DAO approves the program and funds the allocations.",
    live: true,
    icon: (
      <svg {...svgProps}>
        <path d="M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.6 6.6 19.5l1.2-6L3.3 9.3l6.1-.7z" />
      </svg>
    ),
  },
];

export default function Markets({ data }: { data: LandingData }) {
  const ref = useRef<HTMLElement>(null);
  const verifyHref = data.verifyLinks[0]?.href ?? "/verify";

  useLandingMotion(ref, (root) => {
    const cards = Array.from(root.querySelectorAll<HTMLElement>("[data-market-card]"));
    const offs: Array<() => void> = [];
    const frames = Array.from(root.querySelectorAll<HTMLElement>("[data-frame]"));

    // Icon / numeral nudge on hover or keyboard focus (pointer-independent, cheap).
    if (!reducedMotion()) {
      cards.forEach((card) => {
        const icon = card.querySelector<HTMLElement>("[data-nudge-icon]");
        const num = card.querySelector<HTMLElement>("[data-nudge-num]");
        const over = () => {
          if (icon) gsap.to(icon, { y: -4, rotate: -6, scale: 1.08, duration: 0.4, ease: "power3.out", overwrite: "auto" });
          if (num) gsap.to(num, { x: -10, y: 6, duration: 0.7, ease: "power3.out", overwrite: "auto" });
        };
        const out = () => {
          if (icon) gsap.to(icon, { y: 0, rotate: 0, scale: 1, duration: 0.5, ease: "power3.out", overwrite: "auto" });
          if (num) gsap.to(num, { x: 0, y: 0, duration: 0.7, ease: "power3.out", overwrite: "auto" });
        };
        card.addEventListener("pointerenter", over);
        card.addEventListener("pointerleave", out);
        card.addEventListener("focusin", over);
        card.addEventListener("focusout", out);
        offs.push(() => {
          card.removeEventListener("pointerenter", over);
          card.removeEventListener("pointerleave", out);
          card.removeEventListener("focusin", over);
          card.removeEventListener("focusout", out);
        });
      });

      gsap.fromTo(
        root,
        { clipPath: "inset(100% 0% 0% 0%)" },
        {
          clipPath: "inset(0% 0% 0% 0%)",
          ease: "none",
          clearProps: "clipPath",
          scrollTrigger: { trigger: root, start: "top 98%", end: "top 38%", scrub: 0.5 },
        },
      );
      gsap.fromTo(
        frames,
        { clipPath: "inset(100% 0% 0% 0%)" },
        {
          clipPath: "inset(0% 0% 0% 0%)",
          duration: 1.1,
          ease: "power3.inOut",
          stagger: 0.18,
          scrollTrigger: { trigger: root.querySelector("[data-market-grid]"), start: "top 78%", once: true },
        },
      );
      gsap.from(cards, {
        y: 56,
        opacity: 0,
        duration: 0.9,
        ease: "power3.out",
        stagger: 0.14,
        clearProps: "opacity",
        scrollTrigger: { trigger: root.querySelector("[data-market-grid]"), start: "top 82%", once: true },
      });
      gsap.from("[data-market-head] > *", {
        y: 24,
        opacity: 0,
        duration: 0.7,
        ease: "power2.out",
        stagger: 0.1,
        clearProps: "opacity",
        scrollTrigger: { trigger: root.querySelector("[data-market-head]"), start: "top 85%", once: true },
      });
    }
    return () => offs.forEach((o) => o());
  });

  return (
    <section id="markets" ref={ref} className={`lp-section ${styles.section}`} aria-labelledby="markets-title">
      <div className="lp-inner">
        <div className={styles.head} data-market-head>
          <span className={styles.eyebrow}>Markets</span>
          <h2 id="markets-title" className={styles.title}>
            <span className="lp-display">Three markets,</span>
            <span className={`lp-ital ${styles.titleItal}`}>One flow</span>
          </h2>
        </div>

        <div className={styles.grid} data-market-grid>
          {MARKETS.map((m, i) => (
            <article key={m.name} className={`${styles.card}`} data-market-card>
              <span className={styles.frame} data-frame aria-hidden="true" />
              <span className={styles.cut} aria-hidden="true" />
              <span className={`lp-display ${styles.ghost}`} data-nudge-num aria-hidden="true">
                {String(i + 1).padStart(2, "0")}
              </span>
              <div className={styles.top}>
                <span className={styles.icon} data-nudge-icon>
                  {m.icon}
                </span>
                {m.live && <span className={styles.badge}>Live on Preprod today</span>}
              </div>
              <h3 className={`lp-display ${styles.name}`}>{m.name}</h3>
              <p className={styles.app}>{m.application}</p>
              <div className={styles.meta}>
                <div className={styles.metaRow}>
                  <span className={styles.label}>Who pays</span>
                  <p className={styles.value}>{m.pays}</p>
                </div>
                {m.enters && (
                  <p className={styles.enters}>
                    <strong>Vxfy enters</strong> {m.enters}
                  </p>
                )}
                {m.live && (
                  <Link href={verifyHref} className={`lp-btn lp-btn-primary ${styles.link}`} data-magnetic>
                    Verify a live campaign
                  </Link>
                )}
              </div>
            </article>
          ))}
        </div>

        <aside className={styles.note} aria-label="What Vxfy promises">
          <span className={styles.noteTag}>Honest scope</span>
          <p className={styles.noteText}>
            The promise Vxfy makes is verifiable: what amount is funded and when it can be withdrawn. Today&apos;s engine
            releases linearly; exact-date payments or discrete coupon calendars would need an additional mode.
          </p>
        </aside>
      </div>
    </section>
  );
}
