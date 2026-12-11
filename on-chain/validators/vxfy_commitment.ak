use aiken/collection/dict
use aiken/collection/list
use aiken/primitive/bytearray
use cardano/address.{Address}
use cardano/assets.{PolicyId, from_asset, from_lovelace, lovelace_of, merge}
use cardano/transaction.{
  NoDatum, Output, OutputReference, Transaction, placeholder,
}
use helpers.{mock_input, mock_output_reference, test_policy_id}

// vxfy_commitment: a receipt that an issuer committed to a grant plan.
//
// What it proves: the issuer's key signed a transaction that minted exactly one
// token whose asset name is the plan hash (blake2b_256 over "vxfy.plan/1\n" +
// canonical JSON, computed off-chain), and that the issuer paid the fee fixed
// in the policy parameters.
// What it does NOT prove: that the DAO approved the plan, that the grants were
// funded, or that the plan hash matches any particular JSON. The verifier
// checks those against the chain and the published plan.
//
// Rules:
//   Mint: issuer signature, the seed UTxO is spent (one-shot, so the policy can
//         mint only once), exactly one token of exactly one name, the name is
//         32 bytes, and some output pays at least `fee_lovelace` to
//         `fee_address`.
//   Burn: issuer signature and exactly one token burnt.
// All four parameters are baked into the policy id: changing the fee, the fee
// address, the issuer or the seed yields a different policy.

/// Redeemer for the commitment policy.
pub type Action {
  Mint
  Burn
}

/// Length of a plan hash (blake2b_256) in bytes.
pub const plan_hash_length = 32

validator vxfy_commitment(
  issuer: ByteArray,
  fee_address: Address,
  fee_lovelace: Int,
  seed: OutputReference,
) {
  mint(rdmr: Action, policy_id: PolicyId, tx: Transaction) {
    let Transaction { inputs, outputs, mint, extra_signatories, .. } = tx
    // Exactly one asset name under this policy, in either direction.
    expect [Pair(asset_name, amount)] = mint
      |> assets.tokens(policy_id)
      |> dict.to_pairs()
    let signed_by_issuer = list.has(extra_signatories, issuer)
    when rdmr is {
      Mint -> {
        let spends_seed = list.any(
          inputs,
          fn(input) { input.output_reference == seed },
        )
        let fee_paid = list.any(
          outputs,
          fn(output) {
            output.address == fee_address && lovelace_of(output.value) >= fee_lovelace
          },
        )
        signed_by_issuer && spends_seed && amount == 1 && bytearray.length(
          asset_name,
        ) == plan_hash_length && fee_paid
      }
      Burn -> signed_by_issuer && amount == -1
    }
  }

  else(_) {
    fail
  }
}

// --------------------------------- TESTS --------------------------------------
// ------------------------------------------------------------------------------

const issuer_key = #"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

const other_key = #"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

/// A 32-byte plan hash.
const plan_hash =
  #"0f64561dc37b6466f2e1e2ada5065ab1b5e718317557bdbc2d8fc15ab60a0635"

const other_plan_hash =
  #"92f6618d99106ed139ff0fe990944abc0abb22daf38f22f8099bdb3c3707c9d4"

const fee = 5_000_000

fn fee_address() -> Address {
  address.from_verification_key(
    #"cccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
  )
}

fn other_address() -> Address {
  address.from_verification_key(
    #"dddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
  )
}

fn pay(to: Address, lovelace: Int) -> Output {
  Output {
    address: to,
    value: from_lovelace(lovelace),
    datum: NoDatum,
    reference_script: None,
  }
}

/// A valid minting transaction, to be broken one field at a time.
fn good_mint_tx() -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [mock_input(mock_output_reference(0))],
    outputs: [pay(fee_address(), fee)],
    mint: from_asset(test_policy_id, plan_hash, 1),
    extra_signatories: [issuer_key],
  }
}

fn run_mint(tx: Transaction) -> Bool {
  vxfy_commitment.mint(
    issuer_key,
    fee_address(),
    fee,
    mock_output_reference(0),
    Mint,
    test_policy_id,
    tx,
  )
}

fn run_burn(tx: Transaction) -> Bool {
  vxfy_commitment.mint(
    issuer_key,
    fee_address(),
    fee,
    mock_output_reference(0),
    Burn,
    test_policy_id,
    tx,
  )
}

fn good_burn_tx() -> Transaction {
  Transaction {
    ..placeholder,
    mint: from_asset(test_policy_id, plan_hash, -1),
    extra_signatories: [issuer_key],
  }
}

test success_mint() {
  run_mint(good_mint_tx())
}

test success_mint_with_fee_above_minimum() {
  run_mint(
    Transaction { ..good_mint_tx(), outputs: [pay(fee_address(), fee + 1)] },
  )
}

test success_mint_with_other_outputs_around_the_fee() {
  run_mint(
    Transaction {
      ..good_mint_tx(),
      outputs: [pay(other_address(), 2_000_000), pay(fee_address(), fee)],
    },
  )
}

test success_mint_with_extra_signer() {
  run_mint(
    Transaction { ..good_mint_tx(), extra_signatories: [other_key, issuer_key] },
  )
}

test fail_mint_without_issuer_signature() fail {
  run_mint(Transaction { ..good_mint_tx(), extra_signatories: [] })
}

test fail_mint_signed_by_someone_else() fail {
  run_mint(Transaction { ..good_mint_tx(), extra_signatories: [other_key] })
}

test fail_mint_without_fee_output() fail {
  run_mint(Transaction { ..good_mint_tx(), outputs: [] })
}

test fail_mint_with_insufficient_fee() fail {
  run_mint(
    Transaction { ..good_mint_tx(), outputs: [pay(fee_address(), fee - 1)] },
  )
}

test fail_mint_with_fee_to_wrong_address() fail {
  run_mint(
    Transaction { ..good_mint_tx(), outputs: [pay(other_address(), fee)] },
  )
}

test fail_mint_with_fee_split_across_outputs() fail {
  // Two outputs of fee/2 do not add up: one output must cover the fee.
  run_mint(
    Transaction {
      ..good_mint_tx(),
      outputs: [pay(fee_address(), fee / 2), pay(fee_address(), fee / 2)],
    },
  )
}

test fail_mint_without_seed_input() fail {
  run_mint(
    Transaction {
      ..good_mint_tx(),
      inputs: [mock_input(mock_output_reference(1))],
    },
  )
}

test fail_mint_without_any_input() fail {
  run_mint(Transaction { ..good_mint_tx(), inputs: [] })
}

test fail_mint_with_short_asset_name() fail {
  run_mint(
    Transaction {
      ..good_mint_tx(),
      mint: from_asset(test_policy_id, "vxfy", 1),
    },
  )
}

test fail_mint_with_long_asset_name() fail {
  run_mint(
    Transaction {
      ..good_mint_tx(),
      mint: from_asset(test_policy_id, bytearray.concat(plan_hash, #"00"), 1),
    },
  )
}

test fail_mint_with_empty_asset_name() fail {
  run_mint(
    Transaction { ..good_mint_tx(), mint: from_asset(test_policy_id, "", 1) },
  )
}

test fail_mint_two_units() fail {
  run_mint(
    Transaction {
      ..good_mint_tx(),
      mint: from_asset(test_policy_id, plan_hash, 2),
    },
  )
}

test fail_mint_zero_units() fail {
  run_mint(
    Transaction {
      ..good_mint_tx(),
      mint: from_asset(test_policy_id, plan_hash, 0),
    },
  )
}

test fail_mint_two_different_names() fail {
  run_mint(
    Transaction {
      ..good_mint_tx(),
      mint: from_asset(test_policy_id, plan_hash, 1)
        |> merge(from_asset(test_policy_id, other_plan_hash, 1)),
    },
  )
}

test fail_mint_when_nothing_of_this_policy_is_minted() fail {
  run_mint(
    Transaction {
      ..good_mint_tx(),
      mint: from_asset(
        #"22222222222222222222222222222222222222222222222222222222",
        plan_hash,
        1,
      ),
    },
  )
}

test success_burn_with_issuer_signature() {
  run_burn(good_burn_tx())
}

test fail_burn_without_signature() fail {
  run_burn(Transaction { ..good_burn_tx(), extra_signatories: [] })
}

test fail_burn_signed_by_someone_else() fail {
  run_burn(Transaction { ..good_burn_tx(), extra_signatories: [other_key] })
}

test fail_burn_more_than_one() fail {
  run_burn(
    Transaction {
      ..good_burn_tx(),
      mint: from_asset(test_policy_id, plan_hash, -2),
    },
  )
}

test fail_burn_redeemer_cannot_mint() fail {
  // A transaction that mints, presented with the Burn redeemer.
  run_burn(Transaction { ..good_mint_tx(), extra_signatories: [issuer_key] })
}

test fail_mint_redeemer_cannot_burn() fail {
  run_mint(Transaction { ..good_burn_tx(), outputs: [pay(fee_address(), fee)] })
}
