import { blake2b } from "@noble/hashes/blake2.js";
import { bytesToHex } from "@noble/hashes/utils.js";

const enc = new TextEncoder();

/** blake2b-256 (32-byte digest) of raw bytes, lowercase hex. */
export function blake2b256Hex(bytes: Uint8Array): string {
  return bytesToHex(blake2b(bytes, { dkLen: 32 }));
}

export function blake2b256HexOfString(s: string): string {
  return blake2b256Hex(enc.encode(s));
}
