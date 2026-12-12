// Jobs: long operations run in the background; the client polls. Two guarantees:
//  - the same operation (kind + plan + row) never runs twice at once: a second request gets the running job;
//  - operations that share a wallet run one after another (a "lane" per wallet), so two txs never fight for the
//    same UTxOs.
import { randomUUID } from "node:crypto";
import type { Redactor } from "./redact.js";

export type JobKind = "topup" | "receipt" | "fund" | "claim";
export type JobState = "running" | "done" | "error";
export type Lane = "funder" | "b1" | "b2";

export interface JobStep { at: string; text: string }
export interface JobView {
  id: string;
  kind: JobKind;
  state: JobState;
  steps: JobStep[];
  result?: unknown;
  error?: string;
}

export type JobLog = (text: string) => void;

const MAX_JOBS = 200;
const MAX_STEPS = 200;

export class JobManager {
  private jobs = new Map<string, JobView & { key: string }>();
  private lanes = new Map<Lane, Promise<unknown>>();

  constructor(private redact: Redactor, private now: () => Date = () => new Date()) {}

  /** Starts `run` (or returns the job already running for the same key). */
  start(args: { kind: JobKind; key: string; lane: Lane; run: (log: JobLog) => Promise<unknown> }): JobView {
    for (const j of this.jobs.values()) if (j.key === args.key && j.state === "running") return this.view(j);

    const job: JobView & { key: string } = { id: randomUUID(), key: args.key, kind: args.kind, state: "running", steps: [] };
    this.jobs.set(job.id, job);
    this.trim();
    const log: JobLog = (text) => {
      job.steps.push({ at: this.now().toISOString(), text: this.redact(text) });
      if (job.steps.length > MAX_STEPS) job.steps.splice(0, job.steps.length - MAX_STEPS);
    };
    const previous = this.lanes.get(args.lane) ?? Promise.resolve();
    const next = previous
      .catch(() => undefined)
      .then(async () => {
        log("started");
        try {
          const result = await args.run(log);
          job.result = result;
          job.state = "done";
          log("done");
        } catch (e) {
          job.state = "error";
          job.error = this.redact(e instanceof Error ? e.message : String(e));
          log(`error: ${job.error}`);
        }
      });
    this.lanes.set(args.lane, next);
    return this.view(job);
  }

  get(id: string): JobView | undefined {
    const j = this.jobs.get(id);
    return j ? this.view(j) : undefined;
  }

  /** Resolves when every started job has finished (tests). */
  async idle(): Promise<void> {
    await Promise.all([...this.lanes.values()].map((p) => p.catch(() => undefined)));
  }

  private view(j: JobView & { key: string }): JobView {
    const { key: _key, ...rest } = j;
    return { ...rest, steps: [...rest.steps] };
  }

  private trim() {
    if (this.jobs.size <= MAX_JOBS) return;
    for (const [id, j] of this.jobs) {
      if (this.jobs.size <= MAX_JOBS) break;
      if (j.state !== "running") this.jobs.delete(id);
    }
  }
}
