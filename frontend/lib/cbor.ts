// Minimal CBOR reader for Plutus Data (no dependencies). Only what an inline datum needs:
// uint/negint, bytes (definite or chunked), arrays (definite or indefinite), tags
// 121-127 / 1280-1400 / 102 (constructors) and bignums (tags 2/3). Anything else throws.

export type PData = bigint | { bytes: string } | PData[] | { constr: number; fields: PData[] };

const MAX_DEPTH = 32;
const MAX_LEN = 1 << 16;

const isHex = (s: string) => /^([0-9a-fA-F]{2})*$/.test(s);

export function decodePlutusData(hex: string): PData {
  if (!isHex(hex) || hex.length === 0 || hex.length > MAX_LEN * 2) throw new Error("not valid CBOR hex");
  const b = new Uint8Array(hex.length / 2);
  for (let i = 0; i < b.length; i++) b[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  let pos = 0;

  const byte = (): number => {
    if (pos >= b.length) throw new Error("unexpected end of CBOR");
    return b[pos++];
  };
  const uint = (n: number): bigint => {
    let v = 0n;
    for (let i = 0; i < n; i++) v = (v << 8n) | BigInt(byte());
    return v;
  };
  // Argument of an initial byte; null = indefinite length.
  const arg = (ai: number): bigint | null => {
    if (ai < 24) return BigInt(ai);
    if (ai === 24) return uint(1);
    if (ai === 25) return uint(2);
    if (ai === 26) return uint(4);
    if (ai === 27) return uint(8);
    if (ai === 31) return null;
    throw new Error("unsupported CBOR additional info");
  };
  const len = (n: bigint): number => {
    if (n > BigInt(MAX_LEN)) throw new Error("CBOR item too long");
    return Number(n);
  };
  const take = (n: number): string => {
    if (pos + n > b.length) throw new Error("unexpected end of CBOR");
    let s = "";
    for (let i = 0; i < n; i++) s += b[pos + i].toString(16).padStart(2, "0");
    pos += n;
    return s;
  };

  const bytesItem = (ai: number): string => {
    const n = arg(ai);
    if (n !== null) return take(len(n));
    let out = "";
    for (;;) {
      const h = byte();
      if (h === 0xff) return out;
      if (h >> 5 !== 2 || (h & 31) === 31) throw new Error("bad chunk in indefinite bytes");
      out += take(len(arg(h & 31) as bigint));
    }
  };

  const arrayItem = (ai: number, depth: number): PData[] => {
    const n = arg(ai);
    const items: PData[] = [];
    if (n !== null) {
      for (let i = 0; i < len(n); i++) items.push(item(depth + 1));
      return items;
    }
    for (;;) {
      if (pos < b.length && b[pos] === 0xff) {
        pos++;
        return items;
      }
      if (items.length > MAX_LEN) throw new Error("CBOR array too long");
      items.push(item(depth + 1));
    }
  };

  const item = (depth: number): PData => {
    if (depth > MAX_DEPTH) throw new Error("CBOR nested too deep");
    const h = byte();
    const major = h >> 5;
    const ai = h & 31;
    switch (major) {
      case 0: {
        const n = arg(ai);
        if (n === null) throw new Error("bad uint");
        return n;
      }
      case 1: {
        const n = arg(ai);
        if (n === null) throw new Error("bad negint");
        return -1n - n;
      }
      case 2:
        return { bytes: bytesItem(ai) };
      case 4:
        return arrayItem(ai, depth);
      case 6: {
        const tagBig = arg(ai);
        if (tagBig === null) throw new Error("bad tag");
        const tag = Number(tagBig);
        if (tag === 2 || tag === 3) {
          const h2 = byte();
          if (h2 >> 5 !== 2) throw new Error("bad bignum");
          const hex = bytesItem(h2 & 31);
          const v = hex === "" ? 0n : BigInt("0x" + hex);
          return tag === 2 ? v : -1n - v;
        }
        if (tag >= 121 && tag <= 127) return { constr: tag - 121, fields: asFields(item(depth + 1)) };
        if (tag >= 1280 && tag <= 1400) return { constr: tag - 1280 + 7, fields: asFields(item(depth + 1)) };
        if (tag === 102) {
          const pair = item(depth + 1);
          if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== "bigint") throw new Error("bad general constr");
          return { constr: Number(pair[0]), fields: asFields(pair[1]) };
        }
        throw new Error("unsupported CBOR tag");
      }
      default:
        throw new Error("unsupported CBOR type in Plutus data");
    }
  };

  const out = item(0);
  if (pos !== b.length) throw new Error("trailing bytes after CBOR item");
  return out;
}

function asFields(x: PData): PData[] {
  if (!Array.isArray(x)) throw new Error("constructor fields must be a list");
  return x;
}
