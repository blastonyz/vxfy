import { ASSET_DECIMALS } from "./config";
import type { AssetId } from "./types";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "30 Dec 2026" in UTC (UTC avoids server/client timezone mismatches). */
export function formatDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

export function formatDateTime(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${formatDate(ms)} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())} UTC`;
}

export function shortHex(h: string, head = 8, tail = 6): string {
  return h.length <= head + tail + 1 ? h : `${h.slice(0, head)}…${h.slice(-tail)}`;
}

/** Base units -> "1,234.500000" with `frac` fraction digits (truncated, not rounded). */
export function formatUnits(base: bigint, decimals = ASSET_DECIMALS, frac = 2): string {
  const neg = base < 0n;
  const abs = neg ? -base : base;
  const unit = 10n ** BigInt(decimals);
  const whole = (abs / unit).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const f = (abs % unit).toString().padStart(decimals, "0").slice(0, frac);
  return `${neg ? "-" : ""}${whole}${frac > 0 ? "." + f : ""}`;
}

/** Parses a user-typed decimal ("12.5") into base units. Returns null if invalid. */
export function parseUnits(s: string, decimals = ASSET_DECIMALS): bigint | null {
  const m = /^(\d+)(?:\.(\d{1,}))?$/.exec(s.trim());
  if (!m) return null;
  const frac = (m[2] ?? "").padEnd(decimals, "0");
  if (frac.length > decimals) return null;
  return BigInt(m[1]) * 10n ** BigInt(decimals) + BigInt(frac || "0");
}

/** "6d555344" -> "mUSD" when printable ASCII, else short hex. */
export function assetLabel(a: AssetId): string {
  if (a.policyId === "" && a.assetName === "") return "ADA";
  if (a.policyId === "e675b46e4d2242c991a8932a99db3044e80515ae14b4c4ccf6b3f4c9"
      && a.assetName === "0014df10745553444d") return "tUSDM";
  if (a.assetName && /^(?:[0-9a-f]{2})+$/.test(a.assetName)) {
    const s = a.assetName.match(/../g)!.map((b) => String.fromCharCode(parseInt(b, 16))).join("");
    if (/^[\x20-\x7e]+$/.test(s)) return s;
  }
  return a.assetName ? shortHex(a.assetName, 6, 0) : shortHex(a.policyId, 6, 0);
}

export function duration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m}m` : `${m}m ${s % 60}s`;
}

/**
 * "11 Dec 2026 18:54 GMT-3": date and time in the viewer's local zone (or `timeZone`), with the zone named.
 * Only for client-rendered data (never SSR'd), so the server/client zone difference cannot cause a mismatch.
 */
export function formatLocalDateTime(ms: number, timeZone?: string): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZoneName: "short", ...(timeZone ? { timeZone } : {}),
  }).formatToParts(new Date(ms));
  const g = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${g("day")} ${g("month")} ${g("year")} ${g("hour")}:${g("minute")} ${g("timeZoneName")}`;
}
