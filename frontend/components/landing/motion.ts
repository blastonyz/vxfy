import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useEffect, type RefObject } from "react";

if (typeof window !== "undefined") gsap.registerPlugin(ScrollTrigger);

export const reducedMotion = (): boolean =>
  typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const finePointer = (): boolean =>
  typeof window !== "undefined" && window.matchMedia("(hover: hover) and (pointer: fine)").matches;

type Off = () => void;
const noop: Off = () => {};

/** 3D tilt that follows the pointer + a moving highlight (--mx/--my, in %). Hover only. */
export function tiltOnHover(el: HTMLElement, max = 9): Off {
  if (reducedMotion() || !finePointer()) return noop;
  gsap.set(el, { transformPerspective: 900, transformOrigin: "50% 50%" });
  const rx = gsap.quickTo(el, "rotationX", { duration: 0.45, ease: "power3.out" });
  const ry = gsap.quickTo(el, "rotationY", { duration: 0.45, ease: "power3.out" });
  const move = (e: PointerEvent) => {
    const r = el.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width - 0.5;
    const py = (e.clientY - r.top) / r.height - 0.5;
    ry(px * max * 2);
    rx(-py * max * 2);
    el.style.setProperty("--mx", `${(px + 0.5) * 100}%`);
    el.style.setProperty("--my", `${(py + 0.5) * 100}%`);
  };
  const enter = () => {
    el.classList.add("is-hot");
    gsap.to(el, { scale: 1.025, duration: 0.35, ease: "power2.out", overwrite: "auto" });
  };
  const leave = () => {
    el.classList.remove("is-hot");
    rx(0);
    ry(0);
    gsap.to(el, { scale: 1, duration: 0.6, ease: "power3.out", overwrite: "auto" });
  };
  el.addEventListener("pointermove", move);
  el.addEventListener("pointerenter", enter);
  el.addEventListener("pointerleave", leave);
  return () => {
    el.removeEventListener("pointermove", move);
    el.removeEventListener("pointerenter", enter);
    el.removeEventListener("pointerleave", leave);
  };
}

/** Button/link pulled slightly toward the cursor. Hover only. */
export function magnetic(el: HTMLElement, strength = 0.28): Off {
  if (reducedMotion() || !finePointer()) return noop;
  const x = gsap.quickTo(el, "x", { duration: 0.4, ease: "power3.out" });
  const y = gsap.quickTo(el, "y", { duration: 0.4, ease: "power3.out" });
  const move = (e: PointerEvent) => {
    const r = el.getBoundingClientRect();
    x((e.clientX - (r.left + r.width / 2)) * strength);
    y((e.clientY - (r.top + r.height / 2)) * strength);
  };
  const leave = () => {
    x(0);
    y(0);
  };
  el.addEventListener("pointermove", move);
  el.addEventListener("pointerleave", leave);
  return () => {
    el.removeEventListener("pointermove", move);
    el.removeEventListener("pointerleave", leave);
  };
}

/**
 * Section motion hook. `setup` runs inside a gsap.context scoped to the section
 * (selectors are scoped, everything is reverted on unmount). Elements marked
 * data-tilt / data-magnetic get the hover effects for free.
 * `setup` should respect reducedMotion(): content must be fully visible without animation.
 */
export function useLandingMotion(
  scope: RefObject<HTMLElement | null>,
  setup?: (root: HTMLElement) => void | Off,
): void {
  useEffect(() => {
    const root = scope.current;
    if (!root) return;
    const offs: Off[] = [];
    const ctx = gsap.context(() => {
      root.querySelectorAll<HTMLElement>("[data-tilt]").forEach((el) => offs.push(tiltOnHover(el)));
      root.querySelectorAll<HTMLElement>("[data-magnetic]").forEach((el) => offs.push(magnetic(el)));
      const extra = setup?.(root);
      if (extra) offs.push(extra);
    }, root);
    return () => {
      offs.forEach((o) => o());
      ctx.revert();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
