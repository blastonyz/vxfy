// The demo HTTP server (contract: docs/DEMO-API.md). Plain node:http, local only.
// Hardening, because it can move (testnet) funds on request: only 127.0.0.1/localhost Host and Origin values are
// accepted (blocks a web page or a DNS-rebinding trick from driving it), POST needs application/json (so a
// cross-site form cannot reach it), bodies are capped, and every string that leaves is redacted.
import { createServer, type IncomingMessage, type Server } from "node:http";
import { addressToCredential } from "../plan/address.js";
import { parseAndHashPlan } from "../plan/plan.js";
import type { Plan } from "../plan/types.js";
import { JobManager } from "./jobs.js";
import { BadRequest, buildDemoPlan, parsePlanRequest } from "./plan-builder.js";
import type { FlowPorts, FundRowResult, ReceiptResult } from "./ports.js";
import type { Redactor } from "./redact.js";
import { DemoState, PLAN_HASH_RE } from "./state.js";
import { runTopup } from "./topup.js";

export interface DemoDeps {
  ports: FlowPorts;
  state: DemoState;
  redact: Redactor;
  jobs?: JobManager;
  now?: () => number;
}

export interface Req {
  method: string;
  path: string;
  headers: Record<string, string | string[] | undefined>;
  /** Raw body text ("" when none). */
  body: string;
}
export interface Res {
  status: number;
  /** application/json unless `text` is set. */
  json?: unknown;
  text?: string;
}

const MAX_BODY = 64 * 1024;
const LOCAL_HOST = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i;
const LOCAL_ORIGIN = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i;

const header = (h: Req["headers"], k: string): string => {
  const v = h[k];
  return Array.isArray(v) ? (v[0] ?? "") : (v ?? "");
};

export function createDemoHandler(deps: DemoDeps) {
  const { ports, state, redact } = deps;
  const now = deps.now ?? (() => Date.now());
  const jobs = deps.jobs ?? new JobManager(redact);
  const benCreds = {
    b1: addressToCredential(ports.addresses.b1),
    b2: addressToCredential(ports.addresses.b2),
  };

  const loadPlan = (hash: unknown): { plan: Plan; hash: string } => {
    if (typeof hash !== "string" || !PLAN_HASH_RE.test(hash)) throw new BadRequest("hash must be 64 lowercase hex chars");
    const text = state.readText(hash, "plan.json");
    if (text === null) throw new BadRequest(`unknown plan ${hash}`, 404);
    const parsed = parseAndHashPlan(text);
    if (parsed.hash !== hash) throw new BadRequest("stored plan does not match its hash", 500);
    return { plan: parsed.plan, hash };
  };

  const parseBody = (req: Req): Record<string, unknown> => {
    if (!/^application\/json\b/i.test(header(req.headers, "content-type"))) throw new BadRequest("Content-Type must be application/json", 415);
    let v: unknown;
    try {
      v = req.body === "" ? {} : JSON.parse(req.body);
    } catch {
      throw new BadRequest("body is not valid JSON");
    }
    if (typeof v !== "object" || v === null || Array.isArray(v)) throw new BadRequest("body must be a JSON object");
    return v as Record<string, unknown>;
  };

  async function route(req: Req): Promise<Res> {
    const { method, path } = req;

    if (method === "GET" && path === "/api/demo/status") {
      const wallets = await ports.wallets();
      return { status: 200, json: { network: ports.network, wallets, plans: state.list() } };
    }

    if (method === "POST" && path === "/api/demo/plan") {
      const body = parseBody(req);
      const built = buildDemoPlan(parsePlanRequest(body), { addresses: ports.addresses, now: now() });
      const exists = state.hasPlan(built.hash);
      state.writeText(built.hash, "plan.json", JSON.stringify(built.plan, null, 2) + "\n");
      if (!exists) state.writeJson(built.hash, "meta.json", { createdAt: new Date(now()).toISOString() });
      return { status: 200, json: { hash: built.hash, plan: built.plan, canonical: built.canonical } };
    }

    let m = /^\/api\/demo\/plans\/([0-9a-f]{64})\.json$/.exec(path);
    if (method === "GET" && m) {
      const text = state.readText(m[1], "plan.json");
      if (text === null) throw new BadRequest(`unknown plan ${m[1]}`, 404);
      return { status: 200, text };
    }

    m = /^\/api\/demo\/plans\/([0-9a-f]{64})\/links$/.exec(path);
    if (method === "GET" && m) {
      loadPlan(m[1]);
      const funding = state.readJson<{ rows: FundRowResult[] }>(m[1], "funding.json");
      const refs = (funding?.rows ?? []).filter((r) => r.state === "confirmed" && r.txHash !== undefined && r.outputIndex !== undefined).map((r) => `${r.txHash}#${r.outputIndex}`);
      if (refs.length === 0) throw new BadRequest("no confirmed funding yet: run /api/demo/fund first", 409);
      const receipt = state.readJson<ReceiptResult>(m[1], "receipt.json");
      const q = `plan=${m[1]}&tx=${encodeURIComponent(refs.join(","))}${receipt ? `&policy=${receipt.policyId}` : ""}`;
      return { status: 200, json: { verifyQuery: q } };
    }

    if (method === "POST" && path === "/api/demo/topup") {
      parseBody(req); // JSON content-type guard; the body is ignored: the destinations are fixed to b1/b2
      const job = jobs.start({
        kind: "topup",
        key: "topup",
        lane: "funder",
        run: (log) => runTopup({ ports, state, log, now }),
      });
      return { status: 202, json: job };
    }

    if (method === "POST" && path === "/api/demo/receipt") {
      const { plan, hash } = loadPlan(parseBody(req).hash);
      const job = jobs.start({
        kind: "receipt",
        key: `receipt:${hash}`,
        lane: "funder",
        run: async (log) => {
          const prior = state.readJson<ReceiptResult>(hash, "receipt.json");
          if (prior) {
            log("receipt already minted for this plan; nothing to do");
            return prior;
          }
          const res = await ports.mintReceipt({ plan, hash, ledgerPath: state.path(hash, "receipt-ledger.json"), log });
          state.writeJson(hash, "receipt.json", res);
          return res;
        },
      });
      return { status: 202, json: job };
    }

    if (method === "POST" && path === "/api/demo/fund") {
      const { plan, hash } = loadPlan(parseBody(req).hash);
      const job = jobs.start({
        kind: "fund",
        key: `fund:${hash}`,
        lane: "funder",
        run: async (log) => {
          const prior = state.readJson<{ rows: FundRowResult[] }>(hash, "funding.json");
          if (prior && prior.rows.length === plan.allocations.length && prior.rows.every((r) => r.state === "confirmed")) {
            log("every row is already funded; nothing to do");
            return prior;
          }
          if (plan.allocations.some((r) => r.endTime < now())) {
            throw new Error("The plan's calendar already ended. Build a new plan right before funding.");
          }
          const rows = await ports.fund({ plan, hash, ledgerPath: state.path(hash, "funding-ledger.json"), log });
          const result = { rows };
          state.writeJson(hash, "funding.json", result);
          return result;
        },
      });
      return { status: 202, json: job };
    }

    if (method === "POST" && path === "/api/demo/claim") {
      const body = parseBody(req);
      const { plan, hash } = loadPlan(body.hash);
      if (typeof body.row !== "string") throw new BadRequest("row must be a row id");
      const row = plan.allocations.find((r) => r.id === body.row);
      if (!row) throw new BadRequest(`the plan has no row "${body.row}"`, 404);
      const who = row.beneficiary.kind === "key" && row.beneficiary.hash === benCreds.b1.hash ? "b1" : row.beneficiary.kind === "key" && row.beneficiary.hash === benCreds.b2.hash ? "b2" : null;
      if (!who) throw new BadRequest("this row's beneficiary is not a demo wallet (b1/b2): the server only signs for its own throwaway wallets", 403);
      const job = jobs.start({
        kind: "claim",
        key: `claim:${hash}:${row.id}`,
        lane: who,
        run: (log) => ports.claim({ plan, hash, rowId: row.id, who, log }),
      });
      return { status: 202, json: job };
    }

    m = /^\/api\/demo\/jobs\/([0-9a-f-]{36})$/.exec(path);
    if (method === "GET" && m) {
      const j = jobs.get(m[1]);
      if (!j) throw new BadRequest("unknown job", 404);
      return { status: 200, json: j };
    }

    throw new BadRequest("not found", 404);
  }

  async function handle(req: Req): Promise<Res> {
    try {
      if (!LOCAL_HOST.test(header(req.headers, "host"))) throw new BadRequest("forbidden host", 403);
      const origin = header(req.headers, "origin");
      if (origin && !LOCAL_ORIGIN.test(origin)) throw new BadRequest("forbidden origin", 403);
      const res = await route(req);
      // Belt and braces: whatever the handler produced is scrubbed once more before it leaves.
      return res.text !== undefined ? { ...res, text: res.text } : { ...res, json: JSON.parse(redact(JSON.stringify(res.json))) };
    } catch (e) {
      if (e instanceof BadRequest) return { status: e.status, json: { error: redact(e.message) } };
      return { status: 500, json: { error: redact(e instanceof Error ? e.message : "internal error") } };
    }
  }

  return { handle, jobs };
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > MAX_BODY) throw new BadRequest("body too large", 413);
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** Wraps the handler in node:http. Binds ONLY to 127.0.0.1. */
export function createDemoServer(deps: DemoDeps): { server: Server; jobs: JobManager; listen: (port: number) => Promise<number> } {
  const { handle, jobs } = createDemoHandler(deps);
  const server = createServer(async (req, res) => {
    let r: Res;
    try {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const body = req.method === "POST" ? await readBody(req) : "";
      r = await handle({ method: req.method ?? "GET", path: url.pathname, headers: req.headers, body });
    } catch (e) {
      r = e instanceof BadRequest ? { status: e.status, json: { error: e.message } } : { status: 500, json: { error: "internal error" } };
    }
    res.writeHead(r.status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
    res.end(r.text !== undefined ? r.text : JSON.stringify(r.json));
  });
  const listen = (port: number) =>
    new Promise<number>((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, "127.0.0.1", () => {
        const a = server.address();
        resolve(typeof a === "object" && a ? a.port : port);
      });
    });
  return { server, jobs, listen };
}
