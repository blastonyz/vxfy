// Minimal CIP-30 client (no dependencies). Nothing here runs until the user clicks "Connect".

/** Subset of the CIP-30 API that Vxfy uses. */
export interface Cip30Api {
  getNetworkId(): Promise<number>;
  getChangeAddress(): Promise<string>;
  signTx(txCbor: string, partialSign?: boolean): Promise<string>;
  submitTx?(txCbor: string): Promise<string>;
}
export interface Cip30Entry {
  name?: string;
  icon?: string;
  enable(): Promise<Cip30Api>;
}
export type CardanoWindow = { cardano?: Record<string, Cip30Entry | undefined> };

export interface WalletInfo { id: string; name: string }
export interface Connected {
  id: string;
  name: string;
  /** 0 = testnets (preprod), 1 = mainnet. */
  networkId: number;
  /** Change address, hex CBOR as CIP-30 returns it. */
  addressHex: string;
  api: Cip30Api;
}

/** Preprod/testnet only. Mainnet (1) or anything unknown blocks every signing action. */
export const isTestnet = (networkId: number) => networkId === 0;

export function listWallets(w: CardanoWindow | undefined): WalletInfo[] {
  const c = w?.cardano;
  if (!c) return [];
  return Object.entries(c)
    .filter(([, e]) => e && typeof e.enable === "function")
    .map(([id, e]) => ({ id, name: e!.name ?? id }));
}

export async function connectWallet(w: CardanoWindow | undefined, id: string): Promise<Connected> {
  const entry = w?.cardano?.[id];
  if (!entry || typeof entry.enable !== "function") throw new Error(`Wallet "${id}" not found in this browser.`);
  const api = await entry.enable();
  const networkId = await api.getNetworkId();
  const addressHex = await api.getChangeAddress();
  return { id, name: entry.name ?? id, networkId, addressHex, api };
}

/** Throws unless the wallet is on a testnet: call before ANY signing. */
export function assertPreprod(c: Connected | null): asserts c is Connected {
  if (!c) throw new Error("Connect a wallet first.");
  if (!isTestnet(c.networkId)) throw new Error("Wallet is not on a testnet/preprod network. Switch to a fresh test wallet.");
}

export const shortAddr = (hex: string) => (hex.length > 16 ? `${hex.slice(0, 8)}...${hex.slice(-6)}` : hex);
