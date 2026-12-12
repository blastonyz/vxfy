# On-chain evidence: preprod funding run, 2026-12-11

A real run of `npm run fund-plan` on **Cardano preprod**: one reservation transaction, then one lock transaction per grant at the vesting script address. Values below are copied from the command output.

## Plan

- Schema: `vxfy.plan/1`
- Plan hash: `0f64561dc37b6466f2e1e2ada5065ab1b5e718317557bdbc2d8fc15ab60a0635`
- Funding wallet (also the locker): `addr_test1qz6lg9hlsvxql266yq6ldf4tj64yp9kk7kupvjaty607p9cf3ad3q7z88u530qq90yqyjdh6y9x0ascnzy9ctt5kld4qvlrcfj`
- Vesting script address: `addr_test1wq3dukum8kmu960hemu584wg5mnxwxf3zsege9nkya4ghvg0mmkaq`

| Grant | Amount | Start (UTC) | End (UTC) | Recovery (UTC) |
| --- | --- | --- | --- | --- |
| g01 | 50 ADA | 2026-12-11T21:54:50.520Z | 2026-12-11T21:59:50.520Z | 2026-12-11T22:09:50.520Z |
| g02 | 30 ADA | 2026-12-11T21:54:50.520Z | 2026-12-11T22:00:50.520Z | 2026-12-11T22:10:50.520Z |

## Transactions

| Step | Reference |
| --- | --- |
| Reservation tx (splits the wallet into one UTxO per grant, fee 171001 lovelace) | `599d590dbfdbfd50708ab70f991241003eb67cbfc1dddf609b879f8778c05bef` |
| g01 lock, 50 ADA | `638283e64ff63e4d2d95b8652dfa745c9ea5390e6fe512b8484b1d1aedca76cf#0` |
| g02 lock, 30 ADA | `7be0fe1a0740a15009a228a3f8d0fb5fe7a3df62cb12da6eb0cf3295b35572f9#0` |

The tool reported both locks as `CONFIRMED` with those `txHash#ix` references.

Verify link emitted by the run (path of the frontend `/verify` page):

```
/verify?plan=0f64561dc37b6466f2e1e2ada5065ab1b5e718317557bdbc2d8fc15ab60a0635&tx=638283e64ff63e4d2d95b8652dfa745c9ea5390e6fe512b8484b1d1aedca76cf#0,7be0fe1a0740a15009a228a3f8d0fb5fe7a3df62cb12da6eb0cf3295b35572f9#0
```

Note: the frontend currently runs with a mock provider, so that page does not yet read these transactions from the chain. To check them independently, open each transaction in a preprod explorer and compare the output address, lovelace amount and inline datum with the plan.

## How to reproduce

Needs a Demeter preprod API key and a throwaway wallet funded with preprod tADA (about 91 tADA are required for these two grants: 80 ADA locked, a 5 ADA buffer per grant, and fees).

```bash
cd off-chain
npm ci --ignore-scripts
# off-chain/.env.local (gitignored): DEMETER_API_KEY=..., BLOCKFROST_URL=https://cardano-preprod.blockfrost-m1.dmtr.host/api/v0
npm run new-wallet
npm run check-chain
npm run demo-plan -- --locker <address printed by new-wallet>
npm run fund-plan
```

The plan calendar starts 3 minutes after `demo-plan` and lasts 5 to 6 minutes, and `fund-plan` refuses to run after it ends: run `fund-plan` right after `demo-plan`. A new run gives a new plan hash and new transactions.

## Related checks

- A devnet integration test (`VestingFunder on a Yaci devnet`) passed: reservation plus funding of two rows, each lock confirmed with exact amount, a second funder with the same ledger sent nothing, and a forced rebuild was rejected.

## Commitment receipt (vxfy_commitment) — preprod, 2026-12-12

- Policy ID: `e5324cc722cb05627b8c4845da42986eea13f195b946cbe8e348d753`
- Asset name = plan hash: `0f64561dc37b6466f2e1e2ada5065ab1b5e718317557bdbc2d8fc15ab60a0635`
- Mint tx: `665bfd778ac2ea1726bf2aff95fcee4be862b3d8df888123e8cd0c35620b7b9f` (receipt output `#1`)
- Parameters (public): issuer key hash `b5f416ff830c0fab5a2035f6a6ab96aa4096d6f5b8164bab269fe097`, fee 5,000,000 lovelace to `addr_test1qzqp4wezg6e09me7k2s5e4ydads33h2rqwkxk7u3flqvfqjuyzyqfn0ysl0nmsdwypmxpz24dutv73rkdl49rsd3k7ss6406wl`, seed UTxO `599d590dbfdbfd50708ab70f991241003eb67cbfc1dddf609b879f8778c05bef#2`
- Explorer: https://preprod.cardanoscan.io/transaction/665bfd778ac2ea1726bf2aff95fcee4be862b3d8df888123e8cd0c35620b7b9f
- Reproduce: `cd off-chain && npm run mint-receipt -- plan.demo.json --dry-run`

What it proves: the issuer key signed this plan hash and paid the fee. It does NOT prove the DAO approved the plan, and it does NOT promise funding (see /verify for funding evidence).

## Native-token grants (tUSDM) — preprod, 2026-12-12

Same flow with a native token instead of ADA (the library's vesting supports any asset).

- Plan hash: `f4517e5e9ccf9fd2bc80f529cc21ee3b5c52411fa3a98e7cf10093b47368282b` (file: `frontend/public/preprod-token-plan.json`)
- Asset: policy `e675b46e4d2242c991a8932a99db3044e80515ae14b4c4ccf6b3f4c9`, asset name (hex) `0014df10745553444d` (CIP-67 fungible label + "tUSDM"). Amounts are in base units; the token's decimals were not verified.
- Reservation tx: `1a35b7014ba3b77c8b1598902f64c6d3fed1df68d7af9cd902c6a0bdfe5fdd34`
- g01 (3,000,000 base units): `8ea19af2159d9c33a7d02bb905c13adb4ecbcceb31d829169d2b9374317b26ca#0`
- g02 (2,000,000 base units): `876cd32013c3652fc7797b0c90e2dfa1f3b0e5a8065e70f8971fb33597b7231b#0`
- Vesting address: `addr_test1wq3dukum8kmu960hemu584wg5mnxwxf3zsege9nkya4ghvg0mmkaq`
- Calendar: 30-minute window (ends 2026-12-12 06:25-06:26 UTC, recovery 20 minutes later).
- Reproduce: `npm run demo-plan -- --locker <wallet> --asset <policyId>.<nameHex> --amounts 3000000,2000000 && npm run fund-plan`
- No commitment receipt was minted for this plan (the receipt above belongs to the ADA plan).

## End-to-end run through the demo server (`just demo-run`) — preprod, 2026-12-12

One non-interactive command ran the whole flow against Cardano preprod: plan, commitment receipt, funding, public verification link and two real withdrawals by the beneficiaries. Command: `just demo-run --amounts 20,15 --ends 1,2 --start-in 8`.

- Plan hash: `f2df3790050657270140a69c56dd19cfa53198c432433b441d332d187b0ea2fc` (2 grants, 20 ADA and 15 ADA, ending 1 and 2 minutes after the start).
- Commitment receipt: policy `c55d3dc739796b553cba503fd285241baf2dd36bb79ca2e43ff817fb`, mint tx `437d346dd7848ced5d71501ab4fcd4a64c42a8a6ba1b7d6eb5aa2ea5a440392d`.
- Funding: reservation tx `8cfa1380d9854c529ca7e04f8277ee0227b217b8db4364bd704328a0a6f52cd8`; g01 lock tx `4f329b2c76bd8bc29374b628495fa65471cd3c8abd18d95376749eb193ab5638#0`; g02 lock tx `daea217456b99113f1da712ccfb7059f08f19a6bda617175e8c69346b6d52dc0#0`.
- Withdrawals (signed by the beneficiary wallets): g01 `4edb0c161eb07a5bc52a19785e3ffeb882300fae8302b4a7740029bdbce74e1e`; g02 `49b2bfb4aca2be8ccc0eb94fa2c1b7054ce97abddaf76a3f0918f9dfb9c6f511`.
- Public check (no wallet): `/verify?plan=f2df3790050657270140a69c56dd19cfa53198c432433b441d332d187b0ea2fc&policy=c55d3dc739796b553cba503fd285241baf2dd36bb79ca2e43ff817fb&tx=4f329b2c76bd8bc29374b628495fa65471cd3c8abd18d95376749eb193ab5638%230%2Cdaea217456b99113f1da712ccfb7059f08f19a6bda617175e8c69346b6d52dc0%230` (served by the local demo server for this plan; the plan file lives in the server state, not in the repo).
- Honest note on amounts: each claim pays what had vested at the chain's latest block time, which trails the wall clock by up to ~30 s. Both claims ran a few seconds after the row end and paid part of the grant (g01 12.743666 of 20 ADA, g02 11.778875 of 15 ADA); the rest stays claimable. The margin was raised to 35 s afterwards.
- This run needs credentials and test funds (a funded preprod wallet and a Demeter key), so it is documented here instead of being part of `just test`.
