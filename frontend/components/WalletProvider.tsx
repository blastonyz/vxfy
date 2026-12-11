"use client";
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { assertPreprod, connectWallet, type CardanoWindow, type Connected } from "../lib/wallet";

interface Ctx {
  wallet: Connected | null;
  error: string | null;
  connect: (id: string) => Promise<void>;
  disconnect: () => void;
  /** Throws unless connected AND on testnet. Call before any signing. */
  requirePreprod: () => Connected;
}
const WalletCtx = createContext<Ctx | null>(null);

export function WalletProvider({ children }: { children: ReactNode }) {
  const [wallet, setWallet] = useState<Connected | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Only ever called from a click handler: nothing is enabled on page load.
  const connect = useCallback(async (id: string) => {
    setError(null);
    try {
      setWallet(await connectWallet(window as unknown as CardanoWindow, id));
    } catch (e) {
      setWallet(null);
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);
  const disconnect = useCallback(() => {
    setWallet(null);
    setError(null);
  }, []);
  const requirePreprod = useCallback(() => {
    assertPreprod(wallet);
    return wallet;
  }, [wallet]);

  const value = useMemo(() => ({ wallet, error, connect, disconnect, requirePreprod }), [wallet, error, connect, disconnect, requirePreprod]);
  return <WalletCtx.Provider value={value}>{children}</WalletCtx.Provider>;
}

export function useWallet(): Ctx {
  const c = useContext(WalletCtx);
  if (!c) throw new Error("useWallet must be used inside <WalletProvider>.");
  return c;
}
