// Server-side proxy to the local demo server. Runs only in the Next route handler (never in the browser).
// Narrow on purpose: GET/POST, path segments of [A-Za-z0-9._-], bounded body, fixed target. The demo server
// holds the throwaway demo wallets; this layer adds no secrets and forwards none.

export const DEFAULT_DEMO_SERVER = "http://127.0.0.1:8787";
const SEGMENT = /^[A-Za-z0-9._-]{1,80}$/;
const MAX_BODY = 64 * 1024;

export interface ProxyResult {
  status: number;
  body: string;
  contentType: string;
}

const err = (status: number, error: string): ProxyResult => ({ status, body: JSON.stringify({ error }), contentType: "application/json" });

export async function proxyDemo(args: {
  method: string;
  path: string[];
  body?: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}): Promise<ProxyResult> {
  const method = args.method.toUpperCase();
  if (method !== "GET" && method !== "POST") return err(405, "Method not allowed");
  const base = (args.baseUrl ?? DEFAULT_DEMO_SERVER).replace(/\/+$/, "");
  if (base.toLowerCase() === "off") return err(404, "The demo proxy is disabled on this deployment");
  if (args.path.length === 0 || args.path.length > 4 || !args.path.every((s) => SEGMENT.test(s) && s !== "." && s !== "..")) {
    return err(400, "Bad demo path");
  }
  if (method === "POST" && (args.body ?? "").length > MAX_BODY) return err(413, "Request body too large");
  const url = `${base}/api/demo/${args.path.join("/")}`;
  try {
    const res = await (args.fetchImpl ?? fetch)(url, {
      method,
      headers: method === "POST" ? { "content-type": "application/json" } : undefined,
      body: method === "POST" ? args.body ?? "" : undefined,
      cache: "no-store",
    });
    const text = await res.text();
    return { status: res.status, body: text, contentType: res.headers.get("content-type") ?? "application/json" };
  } catch {
    return err(502, `Demo server is not reachable at ${base}. Start it with: just demo-server`);
  }
}
