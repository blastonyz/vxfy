"use client";

/**
 * PLACEHOLDER. No wallet is connected in this build: nothing is signed or sent.
 * TODO(real): CIP-30 via Mesh BrowserWallet (Lace / Eternl):
 *   - enable the wallet only after an explicit click
 *   - getNetworkId() must be 0 (preprod/testnet); otherwise block every signing action
 *   - expose address + signTx to the pages through a context
 *   - never ask for a seed phrase; use a fresh test wallet
 */
export default function WalletButton() {
  return (
    <button type="button" disabled title="Wallet connection is not wired yet (mock mode)">
      Connect wallet (not available in mock)
    </button>
  );
}
