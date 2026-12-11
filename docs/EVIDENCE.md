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
