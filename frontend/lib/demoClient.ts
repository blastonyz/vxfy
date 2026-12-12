// Client for the local demo server (docs/DEMO-API.md), reached through the Next proxy at /api/demo/*.
// No keys here: the browser only sees job state. Every call has a bounded wait: nothing spins forever.

export const DEMO_API_BASE = "/api/demo";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export class DemoApiError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = "DemoApiError";
  }
}

export type UnitKind = "ada" | "tusdm";

export interface PlanRowRequest {
  id?: string;
  /** "b1" | "b2" (demo wallets held by the server) or a preprod address. */
  beneficiary: string;
  unit: UnitKind;
  /** ADA decimal (e.g. "40" or "12.5") or token base units. */
  amount: string;
  endsAfterMin: number;
}

export interface PlanRequest {
  rows: PlanRowRequest[];
  startInMin: number;
  recoveryAfterMin: number;
}

export interface PlanResponse {
  hash: string;
  plan: unknown;
  canonical: string;
}

export interface WalletStatus {
  address: string;
  lovelace: string;
  tokens: { unit: string; quantity: string }[];
}
export interface StatusResponse {
  network: string;
  wallets: Record<"funder" | "b1" | "b2", WalletStatus>;
  plans: { hash: string; createdAt: number }[];
}

export type JobKind = "topup" | "receipt" | "fund" | "claim";
export interface Job {
  id: string;
  kind: string;
  state: "running" | "done" | "error";
  steps: { at: number; text: string }[];
  result?: Record<string, unknown>;
  error?: string;
}

export interface TopupResult {
  sent: { wallet: string; txHash: string; lovelace: string }[];
  skipped: { wallet: string; lovelace: string; reason: string }[];
}

export interface LinksResponse {
  verifyQuery: string;
}

async function readError(res: Response): Promise<string> {
  const text = await res.text().catch(() => "");
  try {
    const j = JSON.parse(text) as { error?: unknown };
    if (typeof j.error === "string" && j.error) return j.error;
  } catch {
    /* not JSON */
  }
  return text.slice(0, 200) || `HTTP ${res.status}`;
}

export class DemoApi {
  constructor(private readonly f: FetchLike = (i, init) => fetch(i, init), private readonly base = DEMO_API_BASE) {}

  private async json<T>(path: string, init?: RequestInit): Promise<T> {
    let res: Response;
    try {
      res = await this.f(`${this.base}${path}`, { cache: "no-store", ...init });
    } catch (e) {
      throw new DemoApiError(`Demo server is not reachable (${e instanceof Error ? e.message : String(e)})`);
    }
    if (!res.ok) throw new DemoApiError(await readError(res), res.status);
    try {
      return (await res.json()) as T;
    } catch {
      throw new DemoApiError("Demo server sent an invalid answer (not JSON)", res.status);
    }
  }

  private post<T>(path: string, body: unknown): Promise<T> {
    return this.json<T>(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  }

  status(): Promise<StatusResponse> {
    return this.json("/status");
  }
  createPlan(req: PlanRequest): Promise<PlanResponse> {
    return this.post("/plan", req);
  }
  links(hash: string): Promise<LinksResponse> {
    return this.json(`/plans/${encodeURIComponent(hash)}/links`);
  }
  job(id: string): Promise<Job> {
    return this.json(`/jobs/${encodeURIComponent(id)}`);
  }
  /** Starts a long operation and returns its job id. Accepts {id}, {jobId} or {job:{id}}. */
  async startJob(kind: JobKind, body: { hash?: string; row?: string }): Promise<string> {
    const r = await this.post<{ id?: unknown; jobId?: unknown; job?: { id?: unknown } }>(`/${kind}`, body);
    const id = r.id ?? r.jobId ?? r.job?.id;
    if (typeof id !== "string" || !id) throw new DemoApiError("Demo server did not return a job id");
    return id;
  }
}

export interface PollOptions {
  intervalMs?: number;
  /** Hard stop. A job still running after this is reported as an error, not waited on forever. */
  timeoutMs?: number;
  /** Consecutive failed polls tolerated before giving up (a single network blip is not fatal). */
  maxPollErrors?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  onUpdate?: (job: Job) => void;
  isAborted?: () => boolean;
}

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Polls a job until done. Throws DemoApiError when the job fails, times out, is aborted or polling keeps failing. */
export async function pollJob(api: Pick<DemoApi, "job">, id: string, opts: PollOptions = {}): Promise<Job> {
  const { intervalMs = 1000, timeoutMs = 5 * 60_000, maxPollErrors = 5, sleep = realSleep, now = Date.now, onUpdate, isAborted } = opts;
  const t0 = now();
  let errors = 0;
  for (;;) {
    if (isAborted?.()) throw new DemoApiError("Stopped");
    let job: Job | null = null;
    try {
      job = await api.job(id);
      errors = 0;
    } catch (e) {
      // A network blip or a 5xx while polling is not the job failing: tolerate a few, then give up.
      if (++errors > maxPollErrors) throw e instanceof DemoApiError ? e : new DemoApiError(String(e));
    }
    if (job) {
      onUpdate?.(job);
      if (job.state === "done") return job;
      if (job.state === "error") throw new DemoApiError(job.error || "The job failed");
    }
    if (now() - t0 > timeoutMs) throw new DemoApiError(`Timed out after ${Math.round(timeoutMs / 1000)} s waiting for job ${id}`);
    await sleep(intervalMs);
  }
}
