//! Native M-of-N multi-sig governance for sensitive owner operations (#464).
//!
//! While a configuration is installed, `set_tvl_cap` and `schedule_upgrade`
//! may only be reached through a proposal carrying `threshold` distinct
//! signer approvals. Approval records are stored, duplicates are rejected,
//! and proposals are single-use. With no configuration the legacy single-owner
//! behaviour is unchanged.

use super::utils::*;
use crate::VaultError;
use soroban_sdk::{
    testutils::{Address as _, Ledger as _},
    vec, Address, BytesN, Env, Symbol,
};

fn setup(env: &Env) -> (NeuroWealthVaultClient, Address, [Address; 3]) {
    let (contract_id, _agent, owner, _usdc_token) = setup_vault_with_token(env);
    let client = NeuroWealthVaultClient::new(env, &contract_id);
    let signers = [
        Address::generate(env),
        Address::generate(env),
        Address::generate(env),
    ];
    (client, owner, signers)
}

fn configure(client: &NeuroWealthVaultClient, owner: &Address, signers: &[Address; 3], threshold: u32) {
    client.configure_multisig(owner, &vec![client.env(), signers[0].clone(), signers[1].clone(), signers[2].clone()], &threshold);
}

fn approve_all(client: &NeuroWealthVaultClient, signers: &[Address; 3], proposal_id: u32, count: usize) {
    for signer in signers.iter().take(count) {
        client.approve_multisig_proposal(signer, &proposal_id);
    }
}

#[test]
fn test_configure_multisig_stores_config() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, owner, signers) = setup(&env);

    assert!(client.get_multisig_config().is_none(), "single-sig by default");
    configure(&client, &owner, &signers, 2);

    let config = client.get_multisig_config().unwrap();
    assert_eq!(config.threshold, 2);
    assert_eq!(config.signers.len(), 3);
    assert_eq!(config.signers.get(0), Some(signers[0].clone()));
}

#[test]
fn test_invalid_multisig_configurations_rejected() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, owner, signers) = setup(&env);

    assert_eq!(
        client.try_configure_multisig(&owner, &vec![&env], &1),
        Err(Ok(VaultError::MultisigNoSigners))
    );
    assert_eq!(
        client.try_configure_multisig(&owner, &vec![&env, signers[0].clone()], &0),
        Err(Ok(VaultError::MultisigThresholdInvalid))
    );
    assert_eq!(
        client.try_configure_multisig(&owner, &vec![&env, signers[0].clone()], &2),
        Err(Ok(VaultError::MultisigThresholdInvalid))
    );
    assert_eq!(
        client.try_configure_multisig(
            &owner,
            &vec![&env, signers[0].clone(), signers[0].clone()],
            &1,
        ),
        Err(Ok(VaultError::MultisigDuplicateSigner))
    );
    assert_eq!(
        client.try_configure_multisig(
            &Address::generate(&env),
            &vec![&env, signers[0].clone()],
            &1,
        ),
        Err(Ok(VaultError::CallerIsNotOwner))
    );
}

#[test]
fn test_duplicate_approval_rejected_and_counted_once() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, owner, signers) = setup(&env);
    configure(&client, &owner, &signers, 2);

    let id = client.create_multisig_proposal(&signers[0], &symbol_short!("tvl_cap"));
    client.approve_multisig_proposal(&signers[0], &id);
    assert_eq!(client.get_multisig_approval_count(&id), 1);

    assert_eq!(
        client.try_approve_multisig_proposal(&signers[0], &id),
        Err(Ok(VaultError::MultisigApprovalAlreadyExists))
    );
    assert_eq!(client.get_multisig_approval_count(&id), 1);
}

#[test]
fn test_non_signer_cannot_propose_or_approve() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, owner, signers) = setup(&env);
    configure(&client, &owner, &signers, 2);
    let outsider = Address::generate(&env);

    assert_eq!(
        client.try_create_multisig_proposal(&outsider, &symbol_short!("tvl_cap")),
        Err(Ok(VaultError::MultisigSignerNotAuthorized))
    );

    let id = client.create_multisig_proposal(&signers[0], &symbol_short!("tvl_cap"));
    assert_eq!(
        client.try_approve_multisig_proposal(&outsider, &id),
        Err(Ok(VaultError::MultisigSignerNotAuthorized))
    );
}

#[test]
fn test_threshold_not_met_blocks_sensitive_operation() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, owner, signers) = setup(&env);
    configure(&client, &owner, &signers, 2);

    let id = client.create_multisig_proposal(&signers[0], &symbol_short!("tvl_cap"));
    client.approve_multisig_proposal(&signers[0], &id);

    assert_eq!(
        client.try_set_tvl_cap_multisig(&id, &(50_000_000_000_i128)),
        Err(Ok(VaultError::MultisigThresholdNotMet))
    );
    assert!(client.get_multisig_proposal(&id).is_some(), "proposal survives a failed execution");
    assert_eq!(client.get_tvl_cap(), 100_000_000_000_i128, "cap unchanged");
}

#[test]
fn test_two_of_three_approvals_execute_config_change_and_consume_proposal() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, owner, signers) = setup(&env);
    configure(&client, &owner, &signers, 2);

    let id = client.create_multisig_proposal(&signers[0], &symbol_short!("tvl_cap"));
    approve_all(&client, &signers, id, 2);

    client.set_tvl_cap_multisig(&id, &(50_000_000_000_i128));

    assert_eq!(client.get_tvl_cap(), 50_000_000_000_i128);
    assert!(client.get_multisig_proposal(&id).is_none(), "proposal must be consumed");
    assert_eq!(client.get_multisig_approval_count(&id), 0);
    assert_eq!(
        client.try_set_tvl_cap_multisig(&id, &(1_i128)),
        Err(Ok(VaultError::MultisigProposalNotFound)),
        "approvals must not be reusable"
    );
}

#[test]
fn test_legacy_single_owner_path_is_blocked_while_multisig_active() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, owner, signers) = setup(&env);
    configure(&client, &owner, &signers, 2);

    assert_eq!(
        client.try_set_tvl_cap(&owner, &(5_000_000_000_i128)),
        Err(Ok(VaultError::MultisigRequired))
    );
    assert_eq!(
        client.try_schedule_upgrade(&owner, &BytesN::from_array(&env, &[7u8; 32])),
        Err(Ok(VaultError::MultisigRequired))
    );
    assert_eq!(client.get_tvl_cap(), 100_000_000_000_i128);
}

#[test]
fn test_operation_mismatch_rejected() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, owner, signers) = setup(&env);
    configure(&client, &owner, &signers, 2);

    let id = client.create_multisig_proposal(&signers[0], &symbol_short!("tvl_cap"));
    approve_all(&client, &signers, id, 2);

    assert_eq!(
        client.try_schedule_upgrade_multisig(&id, &BytesN::from_array(&env, &[7u8; 32])),
        Err(Ok(VaultError::MultisigOperationMismatch))
    );
    assert!(client.get_multisig_proposal(&id).is_some(), "failed execution must keep the proposal");
}

#[test]
fn test_revoke_approval_and_single_use_proposal_ids() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, owner, signers) = setup(&env);
    configure(&client, &owner, &signers, 2);

    let first = client.create_multisig_proposal(&signers[0], &symbol_short!("tvl_cap"));
    let second = client.create_multisig_proposal(&signers[0], &symbol_short!("tvl_cap"));
    assert_eq!(second, first + 1, "proposal ids must increment");

    client.approve_multisig_proposal(&signers[0], &first);
    client.revoke_multisig_approval(&signers[0], &first);
    assert_eq!(client.get_multisig_approval_count(&first), 0);
    assert_eq!(
        client.try_revoke_multisig_approval(&signers[0], &first),
        Err(Ok(VaultError::MultisigApprovalNotFound))
    );
    assert_eq!(
        client.try_set_tvl_cap_multisig(&first, &(1_i128)),
        Err(Ok(VaultError::MultisigThresholdNotMet))
    );

    approve_all(&client, &signers, second, 3);
    client.set_tvl_cap_multisig(&second, &(20_000_000_000_i128));
    assert_eq!(client.get_tvl_cap(), 20_000_000_000_i128);
}

#[test]
fn test_multisig_upgrade_keeps_two_step_timelock() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, owner, signers) = setup(&env);
    configure(&client, &owner, &signers, 2);

    let hash = BytesN::from_array(&env, &[7u8; 32]);
    let id = client.create_multisig_proposal(&signers[0], &symbol_short!("upg_sched"));
    approve_all(&client, &signers, id, 2);

    let sequence = env.ledger().sequence();
    client.schedule_upgrade_multisig(&id, &hash);

    let pending = client.get_pending_upgrade().expect("upgrade scheduled");
    assert_eq!(pending.0, hash);
    assert!(pending.1 > sequence, "timelock expiry must remain in the future");

    assert_eq!(
        client.try_execute_upgrade(&owner),
        Err(Ok(VaultError::TimelockNotExpired))
    );
}

#[test]
fn test_disable_multisig_restores_single_owner_and_invalidates_proposals() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, owner, signers) = setup(&env);
    configure(&client, &owner, &signers, 2);

    let id = client.create_multisig_proposal(&signers[0], &symbol_short!("tvl_cap"));
    approve_all(&client, &signers, id, 2);
    client.disable_multisig(&owner);

    assert!(client.get_multisig_config().is_none());
    assert_eq!(
        client.try_set_tvl_cap_multisig(&id, &(1_i128)),
        Err(Ok(VaultError::MultisigNotConfigured))
    );

    // Single-owner config changes work again after disabling.
    client.set_tvl_cap(&owner, &(5_000_000_000_i128));
    assert_eq!(client.get_tvl_cap(), 5_000_000_000_i128);
}
