import { fetchWireTx } from "../../../../../lib/chainProxy";

// Server-side proxy for the read path. The provider key lives only in server env vars
// (BLOCKFROST_URL, DEMETER_API_KEY); the browser only ever sees /api/chain/tx/<hash>.
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(_req: Request, ctx: { params: Promise<{ hash: string }> }) {
  const { hash } = await ctx.params;
  const { status, body } = await fetchWireTx(hash, {
    baseUrl: process.env.BLOCKFROST_URL,
    apiKey: process.env.DEMETER_API_KEY,
    keyHeader: process.env.BLOCKFROST_KEY_HEADER,
  });
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}
