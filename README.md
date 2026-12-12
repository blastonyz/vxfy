# Vxfy

> Vxfy permite a una DAO fondear grants en Cardano. Los beneficiarios retiran lo devengado durante el plazo y cualquiera puede verificar qué grants quedaron fondeados.
>
> *(EN)* Vxfy lets a DAO fund grants on Cardano. Beneficiaries withdraw what has vested over the term, and anyone can verify which grants ended up funded.

Cardano DevX Hackathon, "Build DeFi on Cardano". Categories: **Token launches and vesting** and **Payments and escrow**. Network: **preprod only**.

## Team

- Blas Antonio Zamora, one person (GitHub: [blastonyz](https://github.com/blastonyz)).
- **LLM-assisted development.** Code, tests and docs in this repository were written with the help of an LLM (Claude); the author directed, reviewed and ran them.

## What it does

A team or DAO treasury funds **fixed-amount, fixed-term, prefunded grants** as linear vesting. Each grant is one row of a versioned JSON plan (`vxfy.plan/1`): beneficiary, locker, asset, amount, start, end and recovery time. The plan has a deterministic hash (`blake2b_256("vxfy.plan/1\n" || canonical JSON)`).

1. **Fund.** The off-chain funder locks each row at the vesting script address as one UTxO per beneficiary, using one reserved input per row. A transaction hash is stored in a local ledger before it is sent, so a retry cannot fund a row twice.
2. **Withdraw.** Beneficiaries claim what has vested. The vesting validator comes from IOG's `contracts-library-aiken`.
3. **Verify.** A public `/verify` page (no wallet) compares the plan with the chain and reports, per grant, funded correctly, funded wrong, or missing, with `txHash#ix` evidence.

## Status (read this first)

| Piece | State |
| --- | --- |
| Plan schema, hash, bech32 address parsing (shared by frontend and off-chain) | Done, tested |
| Per-row funder with reserved inputs and chain reconciliation | Done. Tested on a local Yaci devnet and **run on preprod** (see [docs/EVIDENCE.md](docs/EVIDENCE.md)) |
| Public verifier (`/verify`) | Reads confirmed Preprod funding outputs through a server-side provider. The home page links to both funded campaigns, ADA and tUSDM. |
| Batch and beneficiary screens | Simulation in mock mode. Use the off-chain CLI for Preprod funding and withdrawals. |
| Beneficiary claim transaction builder | Implemented as `npm run claim-grant` in `off-chain/` and tested on devnet. **Not yet run on preprod** (pending the demo run). |
| Demo server and `/plan`, `/demo` pages | One-click end-to-end run on preprod with throwaway custodial wallets (see "Run the demo"). |
| Own validator (`vxfy_commitment` receipt) | Implemented with team-written tests. The ADA campaign receipt was minted on Preprod. |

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

**Organizer confirmation (2026-12-11, Spanish channel of the hackathon Discord):** a validator of the team's own, for any purpose, is valid for the contest; the idea is that teams build their own protocols using the library as parts.

## Deployed on preprod

| Item | Value |
| --- | --- |
| Vesting script address (contracts-library vesting) | `addr_test1wq3dukum8kmu960hemu584wg5mnxwxf3zsege9nkya4ghvg0mmkaq` |
| `vxfy_commitment` policy ID | `e5324cc722cb05627b8c4845da42986eea13f195b946cbe8e348d753` (parameterized per plan; asset name = plan hash `0f64561d…a0635`) |
| `vxfy_commitment` mint transaction | `665bfd778ac2ea1726bf2aff95fcee4be862b3d8df888123e8cd0c35620b7b9f` (receipt output `#1`, fee 5 tADA) |
| Demo funding transactions | [docs/EVIDENCE.md](docs/EVIDENCE.md) |

## Declared limits

- **Full prefunding.** Each grant must be locked in full up front. Nothing streams funds into grants.
- **One UTxO per beneficiary.** One lock output per grant.
- **ADA and one native token.** ADA rows (minimum 2 ADA) and tUSDM rows (exact token amount plus about 2 ADA) were funded on preprod. No other token was tried; token decimals were not verified.
- **Claim not yet run on preprod.** `claim-grant` is tested on a local devnet only until the demo run is done; the browser `/claim` screen is a simulation.
- **One receipt policy per plan.** The receipt policy takes a one-shot seed UTxO as a parameter, so every plan has its own policy ID. A receipt proves only that the issuer signed the plan hash and paid the fee, not DAO approval and not funding.
- **Demo mode is custodial.** The server signs with throwaway wallets; this is for the demo only.
- Threat model: [docs/threat-model.md](docs/threat-model.md).
- **Claim vs cancel race.** Once the recovery time has passed, the locker can cancel while the beneficiary can still claim; whichever transaction lands first wins.
- **Pre-release library.** `contracts-library-aiken` v0.1.0 and `@contracts-library/meshjs` 0.2.0 are pre-release and not audited.
- **Known dependency vulnerabilities.** `npm audit` in `off-chain/` reports 7 vulnerabilities, all from the `@meshsdk/core` dependency chain (undici, busboy, utxorpc), with no fix available at the pinned version. The frontend reported 0.
- Dependencies are pinned to exact versions.

## Business model (hypotheses, not data)

None of this has been validated with customers.

- **Who pays:** DAOs and teams that run grant rounds and want funding they can prove.
- **How it earns:** a fee collected by the planned `vxfy_commitment` receipt (draft proposal: 5 tADA for the preprod demo).
- **Unit-economics assumptions (placeholders):** price per lot 150, support cost 90, infrastructure 10, fixed costs 600 per month, which would put break-even near 12 paid lots per month. These are assumptions to be tested.
- **Why now:** pre-built vesting contracts exist in the Cardano contracts library, and on-chain evidence of who is funded is cheap to produce.
- **Alternatives:** custodial services (e.g. Toku), milestone vesting treasury contracts (SundaeSwap), and unfunded streaming proposals in Catalyst.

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
├── docs/           # EVIDENCE.md, DEMO-API.md, threat-model.md
└── spec/           # protocol notes
```

`off-chain/src/plan/` is a generated copy; edit `frontend/lib/` and run `just sync-plan` (`just check-plan` fails if they diverge).

Scaffolded with [cardano-init](https://github.com/input-output-hk/cardano-init).
