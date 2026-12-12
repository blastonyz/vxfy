import { describe, expect, it } from "vitest";
import { proxyDemo } from "./demoProxy";

const ok = (calls: { url: string; init?: RequestInit }[]) => (async (url: string | URL | Request, init?: RequestInit) => {
  calls.push({ url: String(url), init });
  return new Response(JSON.stringify({ ok: true }), { status: 201, headers: { "content-type": "application/json" } });
}) as typeof fetch;

describe("proxyDemo", () => {
  it("forwards GET and POST to the fixed target", async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const g = await proxyDemo({ method: "GET", path: ["plans", `${"a".repeat(64)}.json`], fetchImpl: ok(calls) });
    expect(g.status).toBe(201);
    expect(calls[0].url).toBe(`http://127.0.0.1:8787/api/demo/plans/${"a".repeat(64)}.json`);
    await proxyDemo({ method: "POST", path: ["fund"], body: '{"hash":"x"}', baseUrl: "http://localhost:9999/", fetchImpl: ok(calls) });
    expect(calls[1].url).toBe("http://localhost:9999/api/demo/fund");
    expect(calls[1].init?.body).toBe('{"hash":"x"}');
  });
  it("rejects other methods, traversal, odd segments and big bodies without calling the server", async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const f = ok(calls);
    expect((await proxyDemo({ method: "DELETE", path: ["plan"], fetchImpl: f })).status).toBe(405);
    expect((await proxyDemo({ method: "GET", path: ["..", "status"], fetchImpl: f })).status).toBe(400);
    expect((await proxyDemo({ method: "GET", path: ["a%2Fb"], fetchImpl: f })).status).toBe(400);
    expect((await proxyDemo({ method: "GET", path: [], fetchImpl: f })).status).toBe(400);
    expect((await proxyDemo({ method: "POST", path: ["plan"], body: "x".repeat(70_000), fetchImpl: f })).status).toBe(413);
    expect(calls).toHaveLength(0);
  });
  it("answers 502 with a how-to when the demo server is down, and 404 when switched off", async () => {
    const down = (async () => { throw new Error("ECONNREFUSED"); }) as typeof fetch;
    const r = await proxyDemo({ method: "GET", path: ["status"], fetchImpl: down });
    expect(r.status).toBe(502);
    expect(JSON.parse(r.body).error).toMatch(/not reachable/);
    expect((await proxyDemo({ method: "GET", path: ["status"], baseUrl: "off", fetchImpl: down })).status).toBe(404);
  });
});
