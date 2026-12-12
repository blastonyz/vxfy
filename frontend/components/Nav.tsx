import Link from "next/link";
import WalletButton from "./WalletButton";

export default function Nav() {
  return (
    <header className="nav">
      <strong>Vxfy</strong>
      <nav>
        <Link href="/">Home</Link>
        <Link href="/batch">DAO batch</Link>
        <Link href="/claim">Beneficiary</Link>
        <Link href="/plan">Plan</Link>
        <Link href="/demo">Demo</Link>
        <Link href="/verify">Verify</Link>
      </nav>
      <WalletButton />
    </header>
  );
}
