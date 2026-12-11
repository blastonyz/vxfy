# Vxfy frontend (raw, mock provider)

Next.js (App Router, TypeScript). Three screens over a **simulated chain**; no wallet, no network calls.

```bash
npm ci --ignore-scripts && npm run dev      # http://localhost:3000
npm test                                    # vitest (plan hash, coverage, vesting, verifier, mock)
npm run build && npm run start
```
Node 22. All dependency versions are pinned exactly; `.npmrc` sets `ignore-scripts=true`.

## Routes
| Route | What |
|---|---|
| `/` | Entry + demo link |
| `/batch` | DAO: load plan (.json or "Load demo plan"), plan hash, row status + evidence, two coverage numbers, "Fund missing (N)", recovery date |
| `/claim` | Beneficiary: "Available to withdraw" grows over time (simulated clock), partial withdraw: Pending confirmation -> Confirmed |
| `/verify?plan=<hash>&tx=<txHash#ix,...>` | Public: loads the plan from `NEXT_PUBLIC_PLAN_URL`, **recomputes** its hash and compares with the link; no wallet, no local state, no identity labels |

Demo link (2 of 3 funded): the home page builds it; shape is `/verify?plan=<hash>&tx=<tx1#0,tx2#0>`.

## Code map
- `lib/plan.ts` strict parse + canonical JSON + `plan_hash = blake2b_256("vxfy.plan/1\n" + canonical JSON)` (`@noble/hashes`)
- `lib/verifier.ts` provider-independent matcher (exact asset/quantity/datum/lock address, one output per row)
- `lib/coverage.ts`, `lib/vesting.ts` (own `vestedQuantity`, same formula as the library)
- `lib/provider.ts` the `ChainProvider` interface (with `TODO(real)` endpoints); `lib/mockProvider.ts` the mock
- `components/WalletButton.tsx` placeholder

## Mock caveats
- Funding/withdrawal state is in `localStorage` **only so the demo survives a reload**. The real flow must not depend on it
  (another device, cleared storage or an expired tx would duplicate funding): reserve one input per row before sending,
  persist the tx hash, and reconcile against the chain before rebuilding.
- Mock rule: on first sight of a plan, all rows except the last are already funded; the last was never funded. Txs confirm after ~4 s.
- In the mock, funding tx hashes are deterministic, so `/verify` can "read" them without state. A real chain obviously can't.
- Asset decimals are hardcoded (6) in `lib/config.ts`.

## To connect the real thing
1. `BlockfrostProvider` / `KoiosProvider` implementing `ChainProvider` (read endpoints are listed in `lib/provider.ts`); decode inline datums with Mesh and normalize to `DecodedDatum`; set the real `lockAddress`.
2. Wallet: CIP-30 via Mesh `BrowserWallet`; block signing unless `getNetworkId()` is testnet.
3. Write path: `lockParts` / `claimParts` from `@contracts-library/meshjs` (explicit `minUtxoLovelace`), one lock per tx, reserved input per row. Do NOT import `off-chain/src/node.ts` (uses `node:fs`).
4. Receipt check on `/verify` (commitment policy ID), and a definition of "confirmed" depth.
5. `NEXT_PUBLIC_*` values are public in the browser: use a restricted preprod key or a proxy.
