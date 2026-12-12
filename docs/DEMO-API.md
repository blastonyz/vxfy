# Demo server API (contract between off-chain server and frontend)

Purpose: one-click, end-to-end demo on PREPROD with no manual steps. A small local Node server runs the existing
off-chain flows (plan, receipt, funding, claim). The frontend only calls it. DEMO WALLETS ARE THROWAWAY AND
CUSTODIAL ON THE SERVER (demo mode). Not a production design; say so in the README.

## Rules
- Server: `off-chain/src/demo-server/`, plain `node:http`, binds 127.0.0.1:8787, no new dependencies.
- Starts only with `DEMO_SERVER=1`; refuses to run unless CARDANO_NETWORK=preprod.
- Keys: funder = MNEMONIC from `off-chain/.env.local`; beneficiaries = throwaway wallets whose env files live OUTSIDE the
  repo (default `~/vxfy-bene/b1/.env.local`, `~/vxfy-bene/b2/.env.local`; override with DEMO_B1_ENV / DEMO_B2_ENV).
  `npm run demo-setup` creates them if missing (never overwrites), prints ONLY addresses and balances.
- Mnemonics, API keys and private keys NEVER appear in responses, logs, errors or state files.
- State (plans, ledgers, job logs) in `off-chain/.demo-state/<planHash>/` (gitignored).
- Every mutating endpoint is idempotent (re-calling resumes/reconciles; never double-funds, double-mints or double-claims).
- Long operations return a job; poll `GET /api/demo/jobs/:id`.

## Endpoints (JSON)
- `GET  /api/demo/status` -> `{ network, wallets: { funder, b1, b2: { address, lovelace, tokens:[{unit,quantity}] } }, plans: [{hash, createdAt}] }`
- `POST /api/demo/topup` (no body) -> job; result `{ sent:[{wallet, txHash, lovelace}], skipped:[...] }`. The funder pays 15 ADA to each of b1/b2 whose balance is under 10 ADA, in ONE tx; the attempt is recorded before sending and reconciled before any resend. `/demo` runs it as step 0 (skipped when both wallets already hold >= 10 ADA).
- `POST /api/demo/plan` body `{ rows:[{ id?, beneficiary:"b1"|"b2"|"addr_test1...", unit:"ada"|"tusdm", amount:"<ADA decimal or token base units string>", endsAfterMin:number }], startInMin:number, recoveryAfterMin:number }`
  -> `{ hash, plan, canonical }`; also persists plan. Validation errors -> 400 `{ error }`. unit "tusdm" = policy e675b46e4d2242c991a8932a99db3044e80515ae14b4c4ccf6b3f4c9, assetNameHex 0014df10745553444d.
- `GET  /api/demo/plans/:hash.json` -> the plan file exactly as stored (the public verifier recomputes its hash).
- `POST /api/demo/receipt` body `{ hash }` -> job; result `{ policyId, txHash, outputIndex }` (new seed UTxO per plan, so policy id is per plan; persisted in state).
- `POST /api/demo/fund` body `{ hash }` -> job; result `{ rows:[{id, txHash, outputIndex, state}] }`.
- `POST /api/demo/claim` body `{ hash, row }` -> job; result `{ txHash, amount }` or `{ nothingToClaim:true }`. Only rows whose beneficiary is b1/b2.
- `GET  /api/demo/jobs/:id` -> `{ id, kind, state:"running"|"done"|"error", steps:[{at, text}], result?, error? }`
- `GET  /api/demo/plans/:hash/links` -> `{ verifyQuery:"plan=<hash>&tx=<enc refs>&policy=<policyId>" }` (what /verify needs).

## Frontend side
- Next.js proxies `/api/demo/*` to the server (server-side only). Pages: `/plan` (build plan from rows, show canonical JSON + hash, download plan.json),
  `/demo` (guided run: plan -> certificate -> fund -> verify link -> timed claims, with a live clock and Run all).
- `/verify` accepts `plan=<hash>` and loads `/api/demo/plans/<hash>.json` when present (else the build-time PLAN_URL), and accepts `policy=<policyId>`
  (public data) overriding NEXT_PUBLIC_RECEIPT_POLICY_ID. Hash is always recomputed; mismatch stays an error.
- Home keeps the two existing verify entries (ADA / tUSDM) and adds "Run the demo".
