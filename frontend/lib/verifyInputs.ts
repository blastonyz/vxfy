// What /verify reads from the link and where it loads the plan from. The plan hash is ALWAYS recomputed by the
// caller from the text returned here, so a plan served by the demo server is no more trusted than any other file.
import type { FetchLike } from "./demoClient";
import { PREPROD_DEMOS } from "./preprodDemos";

const HEX64 = /^[0-9a-f]{64}$/;
const HEX56 = /^[0-9a-f]{56}$/;

/** `policy=` from the link (public data). Valid 56-hex wins over the build-time default; anything else is ignored with a note. */
export function resolvePolicy(linkPolicy: string | null, envPolicy: string): { policyId: string; fromLink: boolean; note?: string } {
  const p = (linkPolicy ?? "").trim().toLowerCase();
  if (p === "") return { policyId: envPolicy, fromLink: false };
  if (!HEX56.test(p)) return { policyId: envPolicy, fromLink: false, note: "Ignored the policy in the link: it is not 56 hex characters." };
  return { policyId: p, fromLink: true };
}

export interface PlanSource {
  text: string;
  url: string;
}

/**
 * Where the plan for `linkHash` comes from, in order:
 *  1. mock provider -> the bundled mock plan;
 *  2. a bundled preprod demo with that hash;
 *  3. the demo server (`/api/demo/plans/<hash>.json`), when the hash looks like one;
 *  4. the build-time plan URL.
 * A demo-server miss (404, proxy down, network error) falls through to 4; the caller then shows a hash mismatch if it is not the plan.
 */
export async function loadPlanForVerify(args: {
  linkHash: string;
  providerKind: string;
  planUrl: string;
  fetchImpl?: FetchLike;
}): Promise<PlanSource> {
  const f: FetchLike = args.fetchImpl ?? ((i, init) => fetch(i, init));
  const hash = args.linkHash.trim().toLowerCase();
  const get = async (url: string): Promise<string> => {
    const r = await f(url, { cache: "no-store" });
    if (!r.ok) throw new Error(`Could not load the plan from ${url} (${r.status})`);
    return r.text();
  };
  if (args.providerKind === "mock") return { url: args.planUrl, text: await get(args.planUrl) };
  const bundled = PREPROD_DEMOS.find((d) => d.planHash === hash);
  if (bundled) return { url: bundled.planUrl, text: await get(bundled.planUrl) };
  if (HEX64.test(hash)) {
    const url = `/api/demo/plans/${hash}.json`;
    try {
      return { url, text: await get(url) };
    } catch {
      /* fall through to the configured plan */
    }
  }
  return { url: args.planUrl, text: await get(args.planUrl) };
}
