import { describe, expect, it } from "vitest";
import { DemoApi, DemoApiError, pollJob, type Job } from "./demoClient";
import { fakeDemoServer } from "./testing/fakeDemoServer";

const noSleep = async () => {};

describe("DemoApi", () => {
  it("starts a job and returns its id (also {jobId} and {job:{id}})", async () => {
    const s = fakeDemoServer();
    expect(await new DemoApi(s.fetchImpl).startJob("receipt", { hash: "a".repeat(64) })).toMatch(/^job/);
    for (const answer of [{ jobId: "x1" }, { job: { id: "x2" } }]) {
      const api = new DemoApi(async () => new Response(JSON.stringify(answer)));
      expect(await api.startJob("fund", { hash: "a".repeat(64) })).toBe(Object.values(answer)[0] instanceof Object ? "x2" : "x1");
    }
  });
  it("turns an unreachable server into a readable error", async () => {
    const api = new DemoApi(async () => {
      throw new Error("ECONNREFUSED");
    });
    await expect(api.status()).rejects.toThrow(/not reachable.*ECONNREFUSED/);
  });
  it("reads {error} from a failed answer and keeps the status", async () => {
    const api = new DemoApi(async () => new Response(JSON.stringify({ error: "calendar already ended" }), { status: 400 }));
    await expect(api.createPlan({ rows: [], startInMin: 1, recoveryAfterMin: 1 })).rejects.toMatchObject({ message: "calendar already ended", status: 400 });
  });
  it("rejects a job answer without id and a non-JSON answer", async () => {
    await expect(new DemoApi(async () => new Response("{}")).startJob("claim", { hash: "a".repeat(64), row: "g01" })).rejects.toThrow(/job id/);
    await expect(new DemoApi(async () => new Response("<html>")).status()).rejects.toThrow(/not JSON/);
  });
});

describe("pollJob", () => {
  it("polls until done and reports progress", async () => {
    const s = fakeDemoServer({ runningPolls: 2 });
    const api = new DemoApi(s.fetchImpl);
    const id = await api.startJob("fund", { hash: "a".repeat(64) });
    const seen: string[] = [];
    const job = await pollJob(api, id, { sleep: noSleep, onUpdate: (j) => seen.push(j.state) });
    expect(job.state).toBe("done");
    expect(seen).toEqual(["running", "running", "done"]);
  });
  it("throws the server's message when the job fails", async () => {
    const s = fakeDemoServer({ failKind: "fund" });
    const api = new DemoApi(s.fetchImpl);
    const id = await api.startJob("fund", { hash: "a".repeat(64) });
    await expect(pollJob(api, id, { sleep: noSleep })).rejects.toThrow("fund failed on purpose");
  });
  it("gives up at the timeout instead of waiting forever", async () => {
    let t = 0;
    const never = { job: async (): Promise<Job> => ({ id: "j", kind: "fund", state: "running", steps: [] }) };
    await expect(pollJob(never, "j", { timeoutMs: 5000, now: () => t, sleep: async (ms) => void (t += ms), intervalMs: 1000 })).rejects.toThrow(/Timed out/);
  });
  it("tolerates a few failed polls, then gives up", async () => {
    let calls = 0;
    const flaky = {
      job: async (): Promise<Job> => {
        calls += 1;
        if (calls <= 2) throw new DemoApiError("Demo server is not reachable (blip)");
        return { id: "j", kind: "x", state: "done", steps: [] };
      },
    };
    expect((await pollJob(flaky, "j", { sleep: noSleep })).state).toBe("done");
    const dead = { job: async (): Promise<Job> => { throw new DemoApiError("Demo server is not reachable (down)"); } };
    await expect(pollJob(dead, "j", { sleep: noSleep, maxPollErrors: 2 })).rejects.toThrow(/not reachable/);
  });
  it("stops when aborted", async () => {
    const api = { job: async (): Promise<Job> => ({ id: "j", kind: "x", state: "running", steps: [] }) };
    await expect(pollJob(api, "j", { sleep: noSleep, isAborted: () => true })).rejects.toThrow("Stopped");
  });
});
