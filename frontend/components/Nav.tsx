"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import WalletButton from "./WalletButton";

export default function Nav() {
  const path = usePathname();
  const ref = useRef<HTMLElement>(null);
  const [light, setLight] = useState(false);

  // Over a white section (data-nav-light) the glass bar switches to dark ink.
  useEffect(() => {
    let raf = 0;
    const probe = () => {
      raf = 0;
      const nav = ref.current;
      if (!nav) return;
      const r = nav.getBoundingClientRect();
      const y = Math.min(window.innerHeight - 1, r.top + r.height / 2);
      const hit = document.elementsFromPoint(window.innerWidth / 2, y).find((e) => !nav.contains(e));
      setLight(Boolean(hit?.closest("[data-nav-light]")));
    };
    const on = () => { if (!raf) raf = requestAnimationFrame(probe); };
    probe();
    window.addEventListener("scroll", on, { passive: true });
    window.addEventListener("resize", on);
    return () => {
      window.removeEventListener("scroll", on);
      window.removeEventListener("resize", on);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [path]);

  return (
    <header ref={ref} className={`nav${light ? " nav-light" : ""}`}>
      <Link href="/" className="nav-brand" aria-label="Vxfy home">
        <svg width="30" height="30" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="3.2" fill="currentColor" />
          <circle cx="12" cy="12" r="7.6" fill="none" stroke="currentColor" strokeWidth="1.4" strokeDasharray="1.2 3.1" strokeLinecap="round" />
          <circle cx="12" cy="3" r="1.4" fill="currentColor" />
          <circle cx="19.8" cy="16.5" r="1.4" fill="currentColor" />
        </svg>
        <span>Vxfy</span>
      </Link>
      <nav className="nav-links" aria-label="Primary">
        <Link href="/demo" className="nav-link" aria-current={path === "/demo" ? "page" : undefined}>
          Demo
        </Link>
      </nav>
      <span className="nav-env" title="Cardano Preprod testnet: test funds only">Preprod · test funds</span>
      <Link href="/verify" className="nav-cta" aria-current={path === "/verify" ? "page" : undefined}>
        Verify
      </Link>
      <WalletButton />
    </header>
  );
}
