import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { assetLabel } from "./format";
import { parseAndHashPlan } from "./plan";
import { PREPROD_DEMOS } from "./preprodDemos";
import { parseTxRefs } from "./verifier";

it.each(PREPROD_DEMOS)("matches the $label demo to its bundled plan and funding references", (demo) => {
  const json = readFileSync(new URL(`../public${demo.planUrl}`, import.meta.url), "utf8");
  const { plan, hash } = parseAndHashPlan(json);
  const query = new URLSearchParams({ plan: hash, tx: demo.refs.join(",") });
  const { refs, invalid } = parseTxRefs(new URLSearchParams(query.toString()).get("tx") ?? "");

  expect(hash).toBe(demo.planHash);
  expect(invalid).toEqual([]);
  expect(refs).toHaveLength(plan.allocations.length);
  expect(plan.allocations.map((row) => assetLabel(row.asset))).toEqual(
    plan.allocations.map(() => demo.label),
  );
});
