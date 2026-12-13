"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import WalletButton from "./WalletButton";

export default function Nav() {
  const path = usePathname();
  return (
    <header className="nav">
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
