# Vxfy frontend

Next.js (App Router, TypeScript). `/verify` reads **real Cardano preprod** through a server-side proxy; `/batch` and `/claim` still run on the **simulated chain** (mock provider) until the write path exists.

## Run on preprod (one command)
```bash
cp frontend/.env.example frontend/.env.local   # then set DEMETER_API_KEY (server-only) in it
just frontend                                  # npm ci --ignore-scripts, build, serve on :3000
```
Open `/` and follow the demo link, or `/verify?plan=0f64561dc37b6466f2e1e2ada5065ab1b5e718317557bdbc2d8fc15ab60a0635&tx=638283e6...#0,7be0fe1a...#0`
(the real funding of 2 grants, see `.env.example`). Mock instead: `NEXT_PUBLIC_PROVIDER=mock` (and `NEXT_PUBLIC_PLAN_URL=/demo-plan.json`).

**The key never reaches the browser.** The browser calls `GET /api/chain/tx/<hash>`; the route handler (`app/api/chain/tx/[hash]/route.ts`, logic in `lib/chainProxy.ts`)
adds the `dmtr-api-key` header and calls `<BLOCKFROST_URL>/txs/<hash>/utxos` + `/txs/<hash>`. It only accepts a 64-hex hash (no open proxy), never echoes the key or the upstream body,
and answers 404 (tx not found) vs 502/503 (provider down / not configured). `BLOCKFROST_URL` and `DEMETER_API_KEY` are plain server env vars (not `NEXT_PUBLIC_*`).

**Provider down is "unknown", never "missing".** `lib/chainProvider.ts` returns `null` for an unreadable tx; the verifier turns that into `insufficient` ("Could not read N referenced tx"), and it takes precedence over near-misses on other outputs.
"Confirmed" here means the tx is included in a block (no depth threshold). Inline datums are decoded by `lib/cbor.ts` + `lib/datum.ts` (single-asset `VestingDatum` only; anything else is "not decodable").
Free tier is 5 req/s: `/verify` makes 2 upstream calls per tx.


```bash
npm ci --ignore-scripts && npm run dev      # http://localhost:3000 (reads .env.local)
npm test                                    # vitest (plan hash, coverage, vesting, verifier, mock, cbor/datum, chain provider + proxy)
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
1. DONE (read, `/verify`): `ChainReadProvider` over the proxy. TODO: `getVestingPosition` (live UTxO + continuation), a Koios fallback, a confirmation-depth rule.
2. Wallet: CIP-30 via Mesh `BrowserWallet`; block signing unless `getNetworkId()` is testnet.
3. Write path: `lockParts` / `claimParts` from `@contracts-library/meshjs` (explicit `minUtxoLovelace`), one lock per tx, reserved input per row. Do NOT import `off-chain/src/node.ts` (uses `node:fs`).
4. Receipt check on `/verify` (commitment policy ID), and a definition of "confirmed" depth.
5. `NEXT_PUBLIC_*` values are public in the browser: use a restricted preprod key or a proxy.
