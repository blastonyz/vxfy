"use client";

import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import Link from "next/link";
import { useRef } from "react";
import { reducedMotion, useLandingMotion } from "./motion";
import type { LandingData } from "./types";
import s from "./Result.module.css";

const STEPS = [
  { n: "01", title: "Fund once", text: "Prefund the batch. Each recipient's amount is locked before anyone is told to wait." },
  { n: "02", title: "Withdraw on schedule", text: "Linear release: recipients take what has vested, when they want." },
  { n: "03", title: "Reconcile", text: "Anyone checks, grant by grant, what is funded. No wallet needed." },
] as const;

const FACTS = [
  "Live on Cardano Preprod",
  "Two campaigns verifiable today (ADA and tUSDM)",
  "Receipt fee: 5 tADA",
  "Verification needs no wallet",
] as const;

export default function Result({ data }: { data: LandingData }) {
  const ref = useRef<HTMLElement>(null);

  useLandingMotion(ref, (root) => {
    const q = <T extends Element>(sel: string) => root.querySelector<T>(sel);
    const stage = q<HTMLElement>("[data-stage]");
    const art = q<HTMLElement>("[data-art]");
    const glow = q<HTMLElement>("[data-glow]");
    const cleanups: Array<() => void> = [];

    if (reducedMotion()) return;

    gsap.from("[data-reveal]", {
      opacity: 0,
      y: 36,
      duration: 0.9,
      ease: "power3.out",
      stagger: 0.1,
      scrollTrigger: { trigger: root, start: "top 70%", once: true },
    });
    gsap.from("[data-card]", {
      opacity: 0,
      y: 50,
      duration: 0.9,
      ease: "power3.out",
      stagger: 0.14,
      scrollTrigger: { trigger: "[data-cards]", start: "top 85%", once: true },
    });

    if (!stage || !art) return;

    // Scroll scrub on the stage (outer), so it never fights float/tilt on inner layers.
    gsap.fromTo(
      stage,
      { scale: 0.92, y: 24 },
      {
        scale: 1,
        y: -12,
        ease: "none",
        scrollTrigger: { trigger: root, start: "top bottom", end: "bottom top", scrub: 0.6 },
      },
    );

    // Slow float, paused while off-screen.
    const float = gsap.to(art, { y: -16, duration: 4.2, ease: "sine.inOut", yoyo: true, repeat: -1, paused: true });
    const st = ScrollTrigger.create({
      trigger: root,
      start: "top bottom",
      end: "bottom top",
      onToggle: (self) => (self.isActive ? float.play() : float.pause()),
    });
    cleanups.push(() => {
      st.kill();
      float.kill();
    });

    // Pointer-driven tilt + glow (fine pointers only).
    if (window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
      gsap.set(art, { transformPerspective: 1000 });
      const rx = gsap.quickTo(art, "rotationX", { duration: 0.6, ease: "power3.out" });
      const ry = gsap.quickTo(art, "rotationY", { duration: 0.6, ease: "power3.out" });
      const gx = glow ? gsap.quickTo(glow, "xPercent", { duration: 0.6, ease: "power3.out" }) : null;
      const gy = glow ? gsap.quickTo(glow, "yPercent", { duration: 0.6, ease: "power3.out" }) : null;
      const move = (e: PointerEvent) => {
        const r = stage.getBoundingClientRect();
        const px = (e.clientX - r.left) / r.width - 0.5;
        const py = (e.clientY - r.top) / r.height - 0.5;
        ry(px * 20);
        rx(-py * 14);
        gx?.(px * 40);
        gy?.(py * 24);
      };
      const leave = () => {
        rx(0);
        ry(0);
        gx?.(0);
        gy?.(0);
      };
      stage.addEventListener("pointermove", move);
      stage.addEventListener("pointerleave", leave);
      cleanups.push(() => {
        stage.removeEventListener("pointermove", move);
        stage.removeEventListener("pointerleave", leave);
      });
    }

    return () => cleanups.forEach((c) => c());
  });

  return (
    <section id="result" ref={ref} className={`lp-section ${s.section}`} aria-labelledby="result-title">
      <div className={`lp-inner ${s.inner}`}>
        <header className={s.head}>
          <span className="lp-eyebrow" data-reveal>The result</span>
          <h2 id="result-title" className={s.title} data-reveal>
            <span className={`lp-display ${s.t1}`}>The locker is the mechanism.</span>
            <span className={`lp-display ${s.t2}`}>
              The product is programmed,{" "}
              <span className="lp-ital lp-lime">verifiable settlement</span>
            </span>
          </h2>
          <p className={`lp-lede ${s.lede}`} data-reveal>
            A promise to pay becomes funds on chain: the recipient can check them and withdraw on schedule, and finance
            gets a record it can reconcile.
          </p>
        </header>

        <div className={s.featured} data-reveal>
          <Link className={`lp-btn lp-btn-primary ${s.bigCta}`} href={data.verifyLinks[0]?.href ?? "/verify"} data-magnetic>
            Verify a campaign
          </Link>
          <p className={s.ctaNote}>Opens a live Preprod campaign. No wallet needed.</p>
        </div>

        <div className={s.body}>
          <div className={s.stage} data-stage>
            <div className={s.backlight} aria-hidden="true" />
            <div className={s.rim}>
              <div className={s.wall}>
                <div className={s.dome} aria-hidden="true" />
                <div className={s.glow} data-glow aria-hidden="true" />
                <div className={s.art} data-art>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                className={s.img}
                src="/landing/vault.webp"
                width={1024}
                height={1024}
                alt="Holographic glass vault releasing coins as beams of light"
                loading="lazy"
                decoding="async"
              />
                </div>
                <div className={s.floor} aria-hidden="true" />
                <div className={s.shade} aria-hidden="true" />
              </div>
            </div>
          </div>

          <ol className={s.cards} data-cards>
            {STEPS.map((st) => (
              <li key={st.n} className={s.cardWrap} data-card>
                <div className={`lp-card ${s.card}`} data-tilt>
                  <span className={`lp-display lp-lime ${s.num}`} aria-hidden="true">{st.n}</span>
                  <div>
                    <h3 className={`lp-display ${s.cardTitle}`}>{st.title}</h3>
                    <p className={s.cardText}>{st.text}</p>
                  </div>
                </div>
              </li>
            ))}
          </ol>
        </div>

        <ul className={s.facts} data-reveal aria-label="Verified facts">
          {FACTS.map((f) => (
            <li key={f} className={s.fact}>{f}</li>
          ))}
        </ul>

      </div>
    </section>
  );
}
