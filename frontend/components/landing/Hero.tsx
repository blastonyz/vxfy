"use client";

import gsap from "gsap";
import Image from "next/image";
import Link from "next/link";
import { useRef, useState } from "react";
import CoinCanvas from "./CoinCanvas";
import BlockScene from "./BlockScene";
import { reducedMotion, useLandingMotion } from "./motion";
import type { LandingData } from "./types";
import styles from "./Hero.module.css";

export default function Hero({ data }: { data: LandingData }) {
  const root = useRef<HTMLElement>(null);
  const pulse = useRef(0);
  const [coin3d, setCoin3d] = useState(false);
  const verifyHref = data.verifyLinks[0]?.href ?? "/verify";
  const demoHref = data.demoHref ?? "/plan";
  const demoLabel = data.demoHref ? "Run the demo" : "Build a plan";

  useLandingMotion(root, (el) => {
    if (reducedMotion()) return;

    const q = <T extends HTMLElement>(sel: string) => el.querySelector<T>(`[data-h="${sel}"]`);
    const float = q("float");
    const tilt = q("tilt");
    const glow = q("glow");
    const halo = q("halo");
    const cue = q("cue");
    const mobile = window.matchMedia("(max-width: 859px)").matches;

    // Entrance (gsap.from: content stays visible if JS never runs)
    const tl = gsap.timeline({ defaults: { ease: "power3.out" } });
    tl.from("[data-in]", { y: 40, opacity: 0, duration: 0.8, stagger: 0.09 });
    if (float) tl.from(float, { scale: 0.85, opacity: 0, duration: 1.1 }, 0.15);

    // Idle loops, paused while off-screen
    const idle = gsap.timeline({ paused: true });
    if (halo) idle.to(halo, { scale: 1.15, opacity: 0.55, duration: 2.6, ease: "sine.inOut", yoyo: true, repeat: -1 }, 0);
    if (cue) idle.to(cue, { y: 6, duration: 1.1, ease: "sine.inOut", yoyo: true, repeat: -1 }, 0);

    const io = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) idle.play();
      else idle.pause();
    });
    io.observe(el);

    // Pointer parallax (fine pointers only)
    let offMove = () => {};
    if (!mobile && tilt && glow && window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
      gsap.set(tilt, { transformPerspective: 900 });
      const rx = gsap.quickTo(tilt, "rotationX", { duration: 0.6, ease: "power3.out" });
      const ry = gsap.quickTo(tilt, "rotationY", { duration: 0.6, ease: "power3.out" });
      const gx = gsap.quickTo(glow, "x", { duration: 0.8, ease: "power3.out" });
      const gy = gsap.quickTo(glow, "y", { duration: 0.8, ease: "power3.out" });
      const move = (e: PointerEvent) => {
        const r = el.getBoundingClientRect();
        const px = (e.clientX - r.left) / r.width - 0.5;
        const py = (e.clientY - r.top) / r.height - 0.5;
        ry(px * 22);
        rx(-py * 22);
        gx(-px * 50);
        gy(-py * 50);
      };
      const leave = () => {
        rx(0);
        ry(0);
        gx(0);
        gy(0);
      };
      el.addEventListener("pointermove", move);
      el.addEventListener("pointerleave", leave);
      offMove = () => {
        el.removeEventListener("pointermove", move);
        el.removeEventListener("pointerleave", leave);
      };
    }

    return () => {
      io.disconnect();
      offMove();
      idle.kill();
      tl.kill();
    };
  });

  return (
    <section ref={root} className={styles.hero} aria-labelledby="hero-title">
      <div className={styles.bg} aria-hidden="true" />
      <BlockScene rootRef={root} targetSelector='[data-h="float"]' pulse={pulse} className={styles.canvas} />
      <div className={styles.shade} aria-hidden="true" />
      <div className={`lp-inner ${styles.grid}`}>
        <div className={styles.copy}>
          <span className="lp-eyebrow" data-in>
            Vxfy · Cardano Preprod
          </span>
          <h1 id="hero-title" className={styles.title}>
            <span className={`lp-display ${styles.line}`} data-in>
              The next era
            </span>
            <span className={`lp-display ${styles.line}`} data-in>
              of payouts is
            </span>
            <span className={`lp-ital lp-lime ${styles.big}`} data-in>
              Funded.
            </span>
          </h1>
          <p className={`lp-lede ${styles.lede}`} data-in>
            Turn future payouts into funded, verifiable commitments on Cardano. Fund once, let recipients
            withdraw on schedule, and give finance a record it can reconcile.
          </p>
          <div className={styles.ctas} data-in>
            <Link href={verifyHref} className="lp-btn lp-btn-primary" data-magnetic>
              Verify a campaign
            </Link>
            <Link href={demoHref} className="lp-btn lp-btn-ghost" data-magnetic>
              {demoLabel}
            </Link>
          </div>
        </div>

        <div className={styles.stage}>
          <div className={styles.glowMove} data-h="glow">
            <div className={styles.halo} data-h="halo" />
          </div>
          <div className={styles.float} data-h="float">
            <div className={styles.tilt} data-h="tilt">
              <Image
                src="/landing/coin.webp"
                alt="A glowing green coin radiating light, representing a funded payout"
                width={1024}
                height={1024}
                priority
                sizes="(max-width: 859px) 70vw, 46vw"
                className={`${styles.coin} ${coin3d ? styles.coinHide : ""}`}
              />
            </div>
            <CoinCanvas pulse={pulse} onReady={() => setCoin3d(true)} className={styles.coin3d} />
          </div>
        </div>
      </div>

      <div className={styles.fade} aria-hidden="true" />
      <div className={styles.strip}>
        <span>Preprod · test funds only</span>
        <span className={styles.cue}>
          <span>Scroll</span>
          <span data-h="cue" className={styles.arrow} aria-hidden="true">
            ↓
          </span>
        </span>
      </div>
    </section>
  );
}
