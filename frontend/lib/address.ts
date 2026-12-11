import type { Credential } from "./types";

// Shelley address -> payment credential. Dependency-free bech32 (BIP-173, NOT bech32m).
// Used so plans can be written with addr_test1... instead of 56-char hex credentials.

export class AddressError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AddressError";
  }
}

const CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];

function polymod(values: number[]): number {
  let chk = 1;
  for (const v of values) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((top >>> i) & 1) chk ^= GEN[i];
  }
  return chk >>> 0;
}

const hrpExpand = (hrp: string) => [...[...hrp].map((c) => c.charCodeAt(0) >> 5), 0, ...[...hrp].map((c) => c.charCodeAt(0) & 31)];

/** Decodes bech32 to its hrp and raw bytes. Throws AddressError on any defect. */
export function bech32Decode(text: string): { hrp: string; bytes: Uint8Array } {
  const s = text.trim();
  if (s !== s.toLowerCase() && s !== s.toUpperCase()) throw new AddressError("mixed-case address");
  const t = s.toLowerCase();
  const sep = t.lastIndexOf("1");
  if (sep < 1 || t.length - sep < 7) throw new AddressError("not a bech32 string");
  const hrp = t.slice(0, sep);
  const data: number[] = [];
  for (const c of t.slice(sep + 1)) {
    const v = CHARSET.indexOf(c);
    if (v < 0) throw new AddressError(`invalid character "${c}"`);
    data.push(v);
  }
  if (polymod([...hrpExpand(hrp), ...data]) !== 1) throw new AddressError("bad checksum (typo?)");
  let acc = 0, bits = 0;
  const out: number[] = [];
  for (const v of data.slice(0, -6)) {
    acc = (acc << 5) | v;
    bits += 5;
    while (bits >= 8) {
      bits -= 8;
      out.push((acc >> bits) & 255);
    }
  }
  if (bits >= 5 || (acc & ((1 << bits) - 1)) !== 0) throw new AddressError("bad padding");
  return { hrp, bytes: Uint8Array.from(out) };
}

const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");

export interface ParsedAddress {
  /** What goes in the plan as beneficiary / locker. */
  payment: Credential;
  /** Stake credential if the address has one (base addresses). */
  stake?: Credential;
}

/**
 * Parses a PREPROD/testnet Shelley address (base or enterprise). Rejects mainnet,
 * pointer, Byron and reward addresses: Vxfy plans are preprod-only.
 */
export function parseAddress(text: string): ParsedAddress {
  const { hrp, bytes } = bech32Decode(text);
  if (hrp === "addr") throw new AddressError("this is a MAINNET address (addr1...); Vxfy is preprod only");
  if (hrp !== "addr_test") throw new AddressError(`unsupported prefix "${hrp}" (expected addr_test1...)`);
  if (bytes.length === 0) throw new AddressError("empty address");
  const header = bytes[0];
  const type = header >> 4;
  const network = header & 15;
  if (network !== 0) throw new AddressError("address is not a testnet address (network id must be 0)");
  const kind = (bit: number): "key" | "script" => ((type & bit) === 0 ? "key" : "script");
  if (type <= 3) {
    if (bytes.length !== 57) throw new AddressError("base address must be 57 bytes");
    return {
      payment: { kind: kind(1), hash: hex(bytes.slice(1, 29)) },
      stake: { kind: kind(2), hash: hex(bytes.slice(29, 57)) },
    };
  }
  if (type === 6 || type === 7) {
    if (bytes.length !== 29) throw new AddressError("enterprise address must be 29 bytes");
    return { payment: { kind: kind(1), hash: hex(bytes.slice(1, 29)) } };
  }
  throw new AddressError("unsupported address type (only base and enterprise addresses)");
}

/** Payment credential only; the value to put in a plan row. */
export const addressToCredential = (text: string): Credential => parseAddress(text).payment;
