# Vxfy

> Vxfy permite a una DAO fondear grants en Cardano. Los beneficiarios retiran lo devengado durante el plazo y cualquiera puede verificar qué grants quedaron fondeados.
>
> *(EN)* Vxfy lets a DAO fund grants on Cardano. Beneficiaries withdraw what has vested over the term, and anyone can verify which grants ended up funded.

**Fund once. Withdraw on schedule. Prove it.**

Cardano DevX Hackathon, "Build DeFi on Cardano". Categories: **Token launches and vesting** and **Payments and escrow**. Network: **preprod only**.

Pitch material: [Pitch deck (PDF, 9 slides)](docs/pitch/Vxfy-Pitch.pdf) · [Business brief (PDF, 4 pages: problem, solution, numbers, market, close, sources and claim check)](docs/pitch/Vxfy-Business-Brief.pdf)

## Team

- Blas Antonio Zamora, one person (GitHub: [blastonyz](https://github.com/blastonyz)).
- **LLM-assisted development.** Code, tests and docs in this repository were written with the help of an LLM (Claude); the author directed, reviewed and ran them.

## Problem

An approved payout still turns into hand work and trust:

- **Operators** prepare, approve and reconcile a batch of N payments by hand. Typical failures: a duplicated row, the wrong asset, a batch sent halfway.
- **Recipients** hold a promise, not funds. Nothing on chain says that their grant is funded.
- **Third parties** have to read raw transactions and a spreadsheet to learn whether an approved grant was actually funded.

These pains are hypotheses: no operator has been interviewed yet. Context: in 2025 Cardano routed a ₳275M approved budget to 39 proposals through one administrator (Intersect), largely through milestone contracts and reporting, and from 2026 that administration costs 3% of the treasury withdrawals it handles ([sources](docs/pitch/Vxfy-Business-Brief.pdf)).

## Solution

A team or DAO treasury funds **fixed-amount, fixed-term, prefunded grants** as linear vesting. Each grant is one row of a versioned JSON plan (`vxfy.plan/1`): beneficiary, locker, asset, amount, start, end and recovery time. The plan has a deterministic hash (`blake2b_256("vxfy.plan/1\n" || canonical JSON)`).

1. **Fund.** The off-chain funder locks each row at the vesting script address as one UTxO per beneficiary, using one reserved input per row. A transaction hash is stored in a local ledger before it is sent, so a retry cannot fund a row twice.
2. **Withdraw.** Beneficiaries claim what has vested. The vesting validator comes from IOG's `contracts-library-aiken`.
3. **Verify.** A public `/verify` page (no wallet) compares the plan with the chain and reports, per grant, funded correctly, funded wrong, or missing, with `txHash#ix` evidence.

A validator of our own, `vxfy_commitment`, mints a receipt named by the plan hash. The receipt proves only that the issuer key signed the plan hash and paid the fee. It does not prove DAO approval and it does not prove funding: funding is proven only by the lock outputs.

## Proof: what already ran on Preprod

| Run | What happened |
| --- | --- |
| ADA campaign (2026-12-11) | 2 grants (50 + 30 ADA) locked at the vesting address, plus a commitment receipt (fee 5 tADA) |
| tUSDM campaign (2026-12-12) | 2 grants of a native token (3,000,000 and 2,000,000 base units) funded and verifiable |
| End-to-end run, `just demo-run` (2026-12-12) | Plan, receipt, funding, public check and two real partial withdrawals (12.74 of 20 ADA and 11.78 of 15 ADA); the rest stays claimable |

That is 3 funded campaigns, 2 assets, 2 commitment receipts and 2 real withdrawals, all with test funds. Hashes, explorer links and reproduction steps are in [docs/EVIDENCE.md](docs/EVIDENCE.md).

### Status (read this first)

| Piece | State |
| --- | --- |
| Plan schema, hash, bech32 address parsing (shared by frontend and off-chain) | Done, tested |
| Per-row funder with reserved inputs and chain reconciliation | Done. Tested on a local Yaci devnet and **run on preprod** (see [docs/EVIDENCE.md](docs/EVIDENCE.md)) |
| Public verifier (`/verify`) | Reads confirmed Preprod funding outputs through a server-side provider. The home page links to both funded campaigns, ADA and tUSDM. |
| Batch and beneficiary screens | Simulation in mock mode. Use the off-chain CLI or the demo server for Preprod funding and withdrawals. |
| Beneficiary claim transaction builder | Implemented as `npm run claim-grant` in `off-chain/`, tested on devnet and **run on preprod** through the demo server (two withdrawals, see [docs/EVIDENCE.md](docs/EVIDENCE.md)). The browser `/claim` screen is still a simulation. |
| Demo server and `/plan`, `/demo` pages | One-click end-to-end run on preprod with throwaway custodial wallets (see "Run the demo"). |
| Own validator (`vxfy_commitment` receipt) | Implemented with team-written tests. Receipts for the ADA campaign and for the end-to-end run were minted on Preprod. |

## Numbers and market (hypotheses, not data)

None of this has been validated with customers. The [business brief](docs/pitch/Vxfy-Business-Brief.pdf) has the sources and a claim-by-claim check.

**Market evidence (public figures, not revenue projections):**

| Figure | What it shows | What it does not show |
| --- | --- | --- |
| ₳275M, 39 proposals, one administrator (Intersect, 2025 budget) | Treasury money moves through administrators | That it is paid upfront: milestones dominate |
| 3% administration fee from 2026 (Intersect) | Administration already has a price | Willingness to pay for our slice: that fee also covers contracting and oversight |
| Catalyst Pilot 2026: 12 teams of 117 applications, 2M ADA pool | A small, active grant flow | A fit for fixed vesting: payouts were reported as tied to usage |
| About USD 30M paid by Deel to about 7,200 contractors on Tempo in a quarter (Bitwise) | On-chain contractor payouts are real demand | Cardano, or vesting: these are instant payments |
| USD 10M asset pool with MembersCap (Cardano Foundation, 2025) | A fund vehicle exists on Cardano | How much it distributes: no public figure found |

**Who pays and how it earns.** Operators of grant, treasury and contributor-payout programs with recurring batches. Revenue would come from a service fee per batch, not from the on-chain receipt fee (5 tADA, about USD 1, and skippable by using the open library directly).

**Unit economics (assumptions to test):**

| Variable | Assumption |
| --- | --- |
| Price per batch | USD 150 |
| Support per batch | USD 90 (1.5 h at USD 60 per hour) |
| Infrastructure per batch | USD 10 |
| Margin per batch | USD 50 |
| Fixed costs per month | USD 600 (tools 200, legal and accounting 200, audit reserve 200), founder time excluded |
| **Break-even** | **12 paid batches per month**, which is USD 21,600 of revenue per year |

Twelve batches a month can be 6 operators with 2 batches each or 3 platforms with 4. What breaks the model is support cost: at USD 30 per batch the break-even is 6 batches, at USD 120 it is 30, and from about USD 140 (2.3 h of manual help) there is no margin.

**Order of buyers.** (1) Grant and treasury operators with unconditional approved tranches (entry). (2) Contributor payout platforms with few, large recipients (next; the cost of one locker per beneficiary is still to be measured). (3) RWA and vault distributions (later; variable yield cannot be prefunded and would need a new release mode).

**Why now.** Pre-built vesting contracts exist in the Cardano contracts library, and on-chain evidence of who is funded is cheap to produce. Catalyst changed stewardship in 2026 and Intersect started charging for administration, which makes the cost of paying out visible. None of that proves demand for Vxfy.

**Alternatives.** Sundae Treasury (audited milestone contracts, the serious rival: we do not compete on milestones or disputes), Toku (a custodial-style service with its own records and tax handling), spreadsheet plus explorer (the status quo), Sablier (outside Cardano) and the unfunded C-Streaming proposal in Catalyst. We do not claim to be the first vesting tool on Cardano.

**Validation plan.** Interview 3 to 5 operators with recurring batches and test the hard objection: why lock the full amount upfront? Drop the thesis if they reconcile painlessly with a spreadsheet and an explorer, or if they pay only by milestones.

## Close

- **Ask.** Three operators of recurring grant or contributor payouts willing to review one real batch, and honest feedback on the prefund objection.
- **Next.** Validate the buyer, add cliff and periodic release, audit before any mainnet funds, and pilot one batch with a real operator.

### Declared limits

- **Full prefunding.** Each grant must be locked in full up front. Nothing streams funds into grants.
- **One UTxO per beneficiary.** One lock output per grant, so Vxfy fits few, large recipients, not campaigns of thousands.
- **ADA and one native token.** ADA rows (minimum 2 ADA) and tUSDM rows (exact token amount plus about 2 ADA) were funded on preprod. No other token was tried; token decimals were not verified.
- **Claims pay the vested part at the latest block time.** In the end-to-end run each claim paid part of the grant, because the chain's latest block time trails the wall clock by up to about 30 seconds. The rest stays claimable. The browser `/claim` screen is a simulation; use `npm run claim-grant` or the demo server.
- **One receipt policy per plan.** The receipt policy takes a one-shot seed UTxO as a parameter, so every plan has its own policy ID. A receipt proves only that the issuer signed the plan hash and paid the fee, not DAO approval and not funding.
- **Demo mode is custodial.** The server signs with throwaway wallets; this is for the demo only.
- Threat model: [docs/threat-model.md](docs/threat-model.md).
- **Claim vs cancel race.** Once the recovery time has passed, the locker can cancel while the beneficiary can still claim; whichever transaction lands first wins.
- **Pre-release library.** `contracts-library-aiken` v0.1.0 and `@contracts-library/meshjs` 0.2.0 are pre-release and not audited.
- **Known dependency vulnerabilities.** `npm audit` in `off-chain/` reports 7 vulnerabilities, all from the `@meshsdk/core` dependency chain (undici, busboy, utxorpc), with no fix available at the pinned version. The frontend reported 0.
- **No customers yet.** The business model above is a hypothesis.
- Dependencies are pinned to exact versions.

## Run it

Requirements: `just`, Node >= 22, Aiken v1.1.24 (the versions used here: node 22.19.0, just 1.59.0).

```bash
just build        # on-chain (Aiken) then off-chain (TypeScript)
just test         # plan sync check, on-chain, off-chain, then the devnet integration test (takes several minutes)
just frontend     # install (npm ci --ignore-scripts), build and serve the frontend (Next.js)
```

For the live verifier, copy `frontend/.env.example` to `frontend/.env.local` and set `DEMETER_API_KEY` to your Preprod provider key. See the example for the endpoint and header settings. The key stays on the server. Run `just frontend`, open `http://localhost:3000` and select **Verify the ADA campaign** or **Verify the tUSDM campaign**. Each should show **2 of 2 grants confirmed**. Verification requires a provider key and network access. It does not require a wallet or test funds.

`just test-integration` needs the Yaci DevKit devnet that `devnet/Justfile` starts and stops itself.

### Fund a plan on preprod (off-chain scripts)

From `off-chain/`:

```bash
npm ci --ignore-scripts
# create off-chain/.env.local (gitignored) with DEMETER_API_KEY and BLOCKFROST_URL
npm run new-wallet     # throwaway preprod wallet; mnemonic is appended to .env.local, only the address is printed
npm run check-chain    # read-only: network, chain tip, wallet address and balance
# fund the printed address with preprod tADA from the Cardano testnet faucet (Preprod, not Preview)
npm run demo-plan -- --locker <that address>   # writes plan.demo.json (calendar starts 3 minutes from now)
npm run fund-plan                              # reservation tx + one lock tx per grant; re-run safe
```

`fund-plan` refuses to run unless the network is preprod, the plan's locker is the wallet, and the plan calendar has not ended. The preprod endpoint is Demeter's Blockfrost-compatible API (`BLOCKFROST_URL` plus `DEMETER_API_KEY`, sent as the `dmtr-api-key` header).

Never put a real seed phrase or key in this repository. The root `.env` is committed on purpose and must hold no secrets.

## Run the demo (preprod, one click)

> **Demo mode is not a production design.** The demo server holds throwaway preprod wallets (the funder and two beneficiaries) and signs for them, so the browser needs no wallet. Never put a real seed or key in these files. Mnemonics are never printed or returned by the API and the beneficiary wallets live outside the repository (`~/vxfy-bene/`).

```bash
# once: create the two throwaway beneficiary wallets (never overwrites) and print their addresses
just demo-setup
# fund the funder wallet (npm run new-wallet / check-chain, see above) and both printed beneficiary
# addresses with preprod tADA from the faucet (Preprod, not Preview); 20 tADA each beneficiary is enough for fees and collateral

# terminal 1
just demo-server        # 127.0.0.1:8787, preprod only, requires DEMO_SERVER=1 (set by the recipe)
# terminal 2
just frontend           # then open http://localhost:3000/demo
```

`/plan` builds a plan from beneficiary rows and shows its canonical JSON and hash. `/demo` runs the guided flow: plan, certificate (receipt), funding, verification link, then timed withdrawals (first row at +1 minute, second at +2 minutes). The API contract is in [docs/DEMO-API.md](docs/DEMO-API.md). Frontend env: copy `frontend/.env.example` to `frontend/.env.local`.

For a non-interactive end-to-end run against Preprod (needs the demo server prerequisites above and test funds): `just demo-run --amounts 20,15 --ends 1,2 --start-in 8`. The run documented in [docs/EVIDENCE.md](docs/EVIDENCE.md) used this command. It is not part of `just test` because it needs credentials and test funds.

**Organizer confirmation (2026-12-11, Spanish channel of the hackathon Discord):** a validator of the team's own, for any purpose, is valid for the contest; the idea is that teams build their own protocols using the library as parts.

## Deployed on preprod

| Item | Value |
| --- | --- |
| Vesting script address (contracts-library vesting) | `addr_test1wq3dukum8kmu960hemu584wg5mnxwxf3zsege9nkya4ghvg0mmkaq` |
| `vxfy_commitment` policy ID | `e5324cc722cb05627b8c4845da42986eea13f195b946cbe8e348d753` (parameterized per plan; asset name = plan hash `0f64561d…a0635`) |
| `vxfy_commitment` mint transaction | `665bfd778ac2ea1726bf2aff95fcee4be862b3d8df888123e8cd0c35620b7b9f` (receipt output `#1`, fee 5 tADA) |
| Demo funding transactions | [docs/EVIDENCE.md](docs/EVIDENCE.md) |

## Repository layout

```
vxfy/
├── Justfile        # build / test / frontend / demo-setup / demo-server / sync-plan / check-plan
├── on-chain/       # Aiken (v1.1.24, Plutus v3)
├── off-chain/      # MeshJS funder and plan scripts (TypeScript)
├── frontend/       # Next.js app; frontend/lib is the source of truth for the plan code
├── devnet/         # Yaci DevKit integration test
├── blueprint/      # CIP-57 blueprint produced by the on-chain build
├── scripts/        # sync-plan.mjs (copies frontend/lib plan code into off-chain/src/plan), clean-clone-check.sh
├── docs/           # EVIDENCE.md, DEMO-API.md, threat-model.md, pitch/ (pitch deck and business brief PDFs)
└── spec/           # protocol notes
```

`off-chain/src/plan/` is a generated copy; edit `frontend/lib/` and run `just sync-plan` (`just check-plan` fails if they diverge).

Scaffolded with [cardano-init](https://github.com/input-output-hk/cardano-init).
