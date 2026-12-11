import { describe, expect, it } from "vitest";
import { AddressError, addressToCredential, bech32Decode, parseAddress } from "./address";

// The three preprod addresses of the demo (locker + two beneficiaries).
const LOCKER = "addr_test1qpqfwec80qr2gtpymtaue8c9rgw39sy6xcm70znjma2hmwazw5cu08ns697d7lm4ue98lew8ypcttgt65stuadrzwjtqxp0qvy";
const BEN1 = "addr_test1qqdtt3jenaa2qwvz4n8kesfmfrzy5juklz47h6dcmqttvxgsg520apnvl45qgdru9q6p408ychg8szz7z3eq8qtknk2sy848c4";
const BEN2 = "addr_test1qpcvjpf5q77pn4vltmxhst3hfrhch6mmarprvvxh0dm5e4ajweljede7y4cnm77jj32jq5828q79d03a28cw9mxsa0sq4lktqm";

const CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
function polymod(v: number[]) {
  let c = 1;
  for (const x of v) {
    const t = c >>> 25;
    c = ((c & 0x1ffffff) << 5) ^ x;
    for (let i = 0; i < 5; i++) if ((t >>> i) & 1) c ^= GEN[i];
  }
  return c >>> 0;
}
// Test-only encoder to build addresses we cannot copy from a wallet (mainnet, enterprise, script).
function encode(hrp: string, bytes: number[]): string {
  const data: number[] = [];
  let acc = 0, bits = 0;
  for (const b of bytes) {
    acc = (acc << 8) | b;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      data.push((acc >> bits) & 31);
    }
  }
  if (bits > 0) data.push((acc << (5 - bits)) & 31);
  const exp = [...[...hrp].map((c) => c.charCodeAt(0) >> 5), 0, ...[...hrp].map((c) => c.charCodeAt(0) & 31)];
  const mod = polymod([...exp, ...data, 0, 0, 0, 0, 0, 0]) ^ 1;
  const chk = [0, 1, 2, 3, 4, 5].map((i) => (mod >>> (5 * (5 - i))) & 31);
  return hrp + "1" + [...data, ...chk].map((d) => CHARSET[d]).join("");
}
const h28 = (n: number) => Array.from({ length: 28 }, (_, i) => (n + i) & 255);

describe("parseAddress", () => {
  it("extracts the payment and stake key hashes of the demo addresses", () => {
    expect(parseAddress(LOCKER).payment).toEqual({ kind: "key", hash: "409767077806a42c24dafbcc9f051a1d12c09a3637e78a72df557dbb" });
    expect(parseAddress(LOCKER).stake).toEqual({ kind: "key", hash: "a27531c79e70d17cdf7f75e64a7fe5c72070b5a17aa417ceb4627496" });
    expect(addressToCredential(BEN1)).toEqual({ kind: "key", hash: "1ab5c6599f7aa03982accf6cc13b48c44a4b96f8abebe9b8d816b619" });
    expect(addressToCredential(BEN2)).toEqual({ kind: "key", hash: "70c9053407bc19d59f5ecd782e3748ef8beb7be8c23630d77b774cd7" });
  });
  it("accepts surrounding whitespace and all-uppercase, rejects mixed case", () => {
    expect(addressToCredential(`  ${BEN1}\n`).hash).toMatch(/^1ab5/);
    expect(addressToCredential(BEN1.toUpperCase()).hash).toMatch(/^1ab5/);
    expect(() => parseAddress(BEN1.slice(0, 20) + BEN1.slice(20).toUpperCase())).toThrow(/mixed-case/);
  });
  it("rejects a typo (checksum)", () => {
    const bad = BEN1.slice(0, -1) + (BEN1.endsWith("4") ? "5" : "4");
    expect(() => parseAddress(bad)).toThrow(AddressError);
    expect(() => parseAddress(bad)).toThrow(/checksum/);
  });
  it("rejects mainnet", () => {
    const main = encode("addr", [0x01, ...h28(1), ...h28(40)]);
    expect(() => parseAddress(main)).toThrow(/MAINNET/);
  });
  it("rejects a testnet hrp with a mainnet network id", () => {
    expect(() => parseAddress(encode("addr_test", [0x01, ...h28(1), ...h28(40)]))).toThrow(/network id/);
  });
  it("supports enterprise and script credentials", () => {
    expect(parseAddress(encode("addr_test", [0x60, ...h28(7)]))).toEqual({ payment: { kind: "key", hash: h28(7).map((b) => b.toString(16).padStart(2, "0")).join("") } });
    expect(parseAddress(encode("addr_test", [0x70, ...h28(7)])).payment.kind).toBe("script");
    expect(parseAddress(encode("addr_test", [0x10, ...h28(1), ...h28(9)])).payment.kind).toBe("script");
  });
  it("rejects pointer, reward and garbage inputs", () => {
    expect(() => parseAddress(encode("addr_test", [0x40, ...h28(1), 1, 2, 3]))).toThrow(/unsupported address type/);
    expect(() => parseAddress("stake_test1uqehkck0lajq8gr28t9uxnuvgcqrc6070x3k9r8048z8y5gssrtvn")).toThrow(AddressError);
    expect(() => parseAddress("hola")).toThrow(AddressError);
    expect(() => parseAddress("")).toThrow(AddressError);
  });
  it("bech32Decode round-trips with the test encoder", () => {
    const b = [0x00, ...h28(3), ...h28(9)];
    expect([...bech32Decode(encode("addr_test", b)).bytes]).toEqual(b);
  });
});
