"use client";
import { useEffect, useState } from "react";
import { isTestnet, listWallets, shortAddr, type CardanoWindow, type WalletInfo } from "../lib/wallet";
import { useWallet } from "./WalletProvider";

/**
 * CIP-30 connect. Wallets are only LISTED on load; `enable()` runs after an explicit click.
 * Signing is not wired yet (provider.ts TODO(real)); a mainnet wallet is flagged and blocked.
 * Never asks for a seed phrase: use a fresh preprod test wallet.
 */
export default function WalletButton() {
  const { wallet, error, connect, disconnect } = useWallet();
  const [wallets, setWallets] = useState<WalletInfo[] | null>(null);
  const [pick, setPick] = useState("");

  useEffect(() => {
    // Extensions inject late: re-scan briefly.
    const scan = () => setWallets(listWallets(window as unknown as CardanoWindow));
    scan();
    const t = setTimeout(scan, 800);
    return () => clearTimeout(t);
  }, []);

  if (wallet) {
    const ok = isTestnet(wallet.networkId);
    return (
      <span className="row">
        <span title={wallet.addressHex}>
          {wallet.name} <code>{shortAddr(wallet.addressHex)}</code>{" "}
          <b className={ok ? "ok" : "bad"}>{ok ? "preprod" : "MAINNET - signing blocked"}</b>
        </span>
        <button type="button" className="wb" onClick={disconnect}>Disconnect</button>
      </span>
    );
  }
  if (wallets === null) return <button type="button" className="wb wb-off" disabled>Wallet...</button>;
  if (wallets.length === 0) {
    return <button type="button" className="wb wb-off" disabled title="Install a CIP-30 wallet (Lace, Eternl) and reload">No wallet detected</button>;
  }
  const sel = pick || wallets[0].id;
  return (
    <span className="row">
      <select value={sel} onChange={(e) => setPick(e.target.value)} aria-label="Wallet">
        {wallets.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
      </select>
      <button type="button" className="wb wb-go" onClick={() => connect(sel)}>Connect wallet</button>
      {error && <span className="bad">{error}</span>}
    </span>
  );
}
