import { TX_HASH_RE, type WireOutput, type WireTx } from "./chainWire";

export interface ProxyEnv {
  /** e.g. https://cardano-preprod.blockfrost-m1.dmtr.host/api/v0 (server-only, never NEXT_PUBLIC). */
  baseUrl?: string;
  apiKey?: string;
  /** Header that carries the key. Demeter: "dmtr-api-key". Blockfrost.io: "project_id". */
  keyHeader?: string;
}

export interface ProxyResult { status: number; body: unknown }

const TIMEOUT_MS = 10_000;

/**
 * Server side of the read path. Read-only and allow-listed: it only ever asks the upstream for
 * /txs/{hash}/utxos and /txs/{hash} of a validated 64-hex hash, so the public route cannot be used as
 * an open proxy. The upstream body and the key are never echoed back.
 */
export async function fetchWireTx(rawHash: string, env: ProxyEnv, fetchImpl: typeof fetch = fetch): Promise<ProxyResult> {
  const hash = rawHash.toLowerCase();
  if (!TX_HASH_RE.test(hash)) return { status: 400, body: { error: "invalid tx hash" } };
  if (!env.baseUrl || !env.apiKey) return { status: 503, body: { error: "chain provider not configured" } };

  const base = env.baseUrl.replace(/\/+$/, "");
  const headers: Record<string, string> = { [env.keyHeader || "dmtr-api-key"]: env.apiKey, accept: "application/json" };
  const get = async (path: string) => {
    try {
      return await fetchImpl(`${base}${path}`, { headers, cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      return null;
    }
  };

  const [utxos, tx] = await Promise.all([get(`/txs/${hash}/utxos`), get(`/txs/${hash}`)]);
  if (!utxos || !tx) return { status: 502, body: { error: "upstream unreachable" } };
  if (utxos.status === 404 || tx.status === 404) return { status: 404, body: { error: "tx not found" } };
  if (!utxos.ok || !tx.ok) return { status: 502, body: { error: "upstream error" } };

  let u: unknown, t: unknown;
  try {
    [u, t] = await Promise.all([utxos.json(), tx.json()]);
  } catch {
    return { status: 502, body: { error: "upstream returned invalid JSON" } };
  }
  const outs = (u as { outputs?: unknown })?.outputs;
  const height = (t as { block_height?: unknown })?.block_height;
  if (!Array.isArray(outs) || typeof height !== "number") return { status: 502, body: { error: "unexpected upstream shape" } };

  const outputs: WireOutput[] = [];
  for (const o of outs as Record<string, unknown>[]) {
    if (o.collateral === true) continue; // collateral return is not a real output of a successful tx
    const amount = Array.isArray(o.amount) ? (o.amount as Record<string, unknown>[]) : null;
    if (typeof o.address !== "string" || typeof o.output_index !== "number" || !amount) return { status: 502, body: { error: "unexpected upstream shape" } };
    outputs.push({
      index: o.output_index,
      address: o.address,
      inlineDatum: typeof o.inline_datum === "string" ? o.inline_datum : null,
      amount: amount.map((a) => ({ unit: String(a.unit), quantity: String(a.quantity) })),
    });
  }
  const body: WireTx = { txHash: hash, blockHeight: height, outputs };
  return { status: 200, body };
}
