import { describe, expect, it, vi } from "vitest";
import { assertPreprod, connectWallet, isTestnet, listWallets, type CardanoWindow } from "./wallet";

const api = (net: number) => ({
  getNetworkId: async () => net,
  getChangeAddress: async () => "00aabbccddeeff00aabbccddeeff",
  signTx: async () => "",
});
const win = (net = 0, enable = vi.fn()): CardanoWindow => ({
  cardano: { lace: { name: "Lace", enable: enable.mockImplementation(async () => api(net)) }, junk: undefined },
});

describe("wallet (CIP-30)", () => {
  it("lists only entries with enable(), and does not call it", () => {
    const enable = vi.fn();
    expect(listWallets(win(0, enable))).toEqual([{ id: "lace", name: "Lace" }]);
    expect(enable).not.toHaveBeenCalled();
    expect(listWallets(undefined)).toEqual([]);
  });
  it("connects and reads network + address", async () => {
    const c = await connectWallet(win(0), "lace");
    expect(c.networkId).toBe(0);
    expect(c.addressHex).toMatch(/^00aa/);
    expect(() => assertPreprod(c)).not.toThrow();
  });
  it("blocks signing on mainnet and when not connected", async () => {
    const c = await connectWallet(win(1), "lace");
    expect(isTestnet(c.networkId)).toBe(false);
    expect(() => assertPreprod(c)).toThrow(/testnet/);
    expect(() => assertPreprod(null)).toThrow(/Connect/);
  });
  it("rejects unknown wallet ids", async () => {
    await expect(connectWallet(win(0), "nope")).rejects.toThrow(/not found/);
  });
});
