import { fetchWireAsset } from "../../../../../lib/chainProxy";

// Server-side proxy for the receipt read. Same key handling as app/api/chain/tx: the provider key lives only
// in server env vars; the browser only ever sees /api/chain/asset/<unit>.
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(_req: Request, ctx: { params: Promise<{ unit: string }> }) {
  const { unit } = await ctx.params;
  const { status, body } = await fetchWireAsset(unit, {
    baseUrl: process.env.BLOCKFROST_URL,
    apiKey: process.env.DEMETER_API_KEY,
    keyHeader: process.env.BLOCKFROST_KEY_HEADER,
  });
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}
