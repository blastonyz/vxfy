import { proxyDemo } from "../../../../lib/demoProxy";

// Same-origin proxy to the local demo server (see docs/DEMO-API.md). DEMO_SERVER_URL is server-only;
// set it to "off" to disable the proxy on a deployment that must not expose the demo.
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Ctx = { params: Promise<{ path: string[] }> };

async function handle(req: Request, ctx: Ctx) {
  const { path } = await ctx.params;
  const body = req.method === "POST" ? await req.text() : undefined;
  const r = await proxyDemo({ method: req.method, path, body, baseUrl: process.env.DEMO_SERVER_URL });
  return new Response(r.body, { status: r.status, headers: { "content-type": r.contentType, "cache-control": "no-store" } });
}

export const GET = handle;
export const POST = handle;
