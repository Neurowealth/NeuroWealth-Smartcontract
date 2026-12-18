//! Slippage protection for user withdrawals from DEX pools (#463).
//!
//! `withdraw_with_min_out` / `withdraw_all_with_min_out` validate the amount
//! actually transferred to the user against an optional minimum. These tests
//! cover the idle path, the DEX-routed partial-fill path, and the revert
//! guarantees when the tolerance is not met.

use super::utils::*;
use crate::VaultError;
use soroban_sdk::{testutils::Address as _, Address, Env, Symbol};

const ONE_USDC: i128 = 10_000_000;

fn setup_dex_vault(env: &Env) -> (Address, Address, Address, Address, Address, NeuroWealthVaultClient) {
    let (vault_id, agent, owner, usdc_token, dex_pool) = setup_vault_with_token_and_dex(env);
    let client = NeuroWealthVaultClient::new(env, &vault_id);
    client.set_dex_pool(&owner, &dex_pool);
    (vault_id, agent, owner, usdc_token, dex_pool, client)
}

#[test]
fn test_withdraw_with_min_out_succeeds_when_min_is_met() {
    let env = Env::default();
    env.mock_all_auths();

    let (vault_id, _agent, _owner, usdc_token, _dex_pool, client) = setup_dex_vault(&env);
    let token = TestTokenClient::new(&env, &usdc_token);
    let user = Address::generate(&env);
    let deposit = 100 * ONE_USDC;

    mint_and_deposit(&env, &client, &usdc_token, &user, deposit);
    let shares_before = client.get_shares(&user);

    client.withdraw_with_min_out(&user, &(40 * ONE_USDC), &Some(40 * ONE_USDC));

    assert_eq!(token.balance(&user), 40 * ONE_USDC);
    assert_eq!(client.get_shares(&user), shares_before - 40 * ONE_USDC);
    let _ = vault_id;
}

#[test]
fn test_withdraw_with_min_out_none_matches_legacy_behaviour() {
    let env = Env::default();
    env.mock_all_auths();

    let (_vault_id, _agent, _owner, usdc_token, _dex_pool, client) = setup_dex_vault(&env);
    let token = TestTokenClient::new(&env, &usdc_token);
    let user = Address::generate(&env);

    mint_and_deposit(&env, &client, &usdc_token, &user, 100 * ONE_USDC);
    client.withdraw_with_min_out(&user, &(30 * ONE_USDC), &None::<i128>);

    assert_eq!(token.balance(&user), 30 * ONE_USDC);
    assert_eq!(client.get_balance(&user), 70 * ONE_USDC);
}

#[test]
fn test_withdraw_with_min_out_rejects_below_minimum_without_state_change() {
    let env = Env::default();
    env.mock_all_auths();

    let (vault_id, _agent, _owner, usdc_token, _dex_pool, client) = setup_dex_vault(&env);
    let token = TestTokenClient::new(&env, &usdc_token);
    let user = Address::generate(&env);
    let deposit = 100 * ONE_USDC;

    mint_and_deposit(&env, &client, &usdc_token, &user, deposit);
    let shares_before = client.get_shares(&user);

    let result = client.try_withdraw_with_min_out(&user, &(40 * ONE_USDC), &Some(50 * ONE_USDC));
    assert!(result.is_err(), "a payout below min_amount_out must be rejected");

    assert_eq!(client.get_shares(&user), shares_before, "shares must be unchanged on revert");
    assert_eq!(token.balance(&user), 0, "no funds may reach the user on revert");
    assert_eq!(client.get_balance(&user), deposit, "vault accounting must be unchanged");
    let _ = vault_id;
}

#[test]
#[should_panic(expected = "Error(Contract, #42)")]
fn test_withdraw_with_min_out_below_minimum_panics_with_min_out_not_met() {
    let env = Env::default();
    env.mock_all_auths();

    let (_vault_id, _agent, _owner, usdc_token, _dex_pool, client) = setup_dex_vault(&env);
    let user = Address::generate(&env);
    mint_and_deposit(&env, &client, &usdc_token, &user, 100 * ONE_USDC);

    client.withdraw_with_min_out(&user, &(40 * ONE_USDC), &Some(50 * ONE_USDC));
}

#[test]
fn test_negative_min_amount_out_is_rejected() {
    let env = Env::default();
    env.mock_all_auths();

    let (_vault_id, _agent, _owner, usdc_token, _dex_pool, client) = setup_dex_vault(&env);
    let user = Address::generate(&env);
    mint_and_deposit(&env, &client, &usdc_token, &user, 100 * ONE_USDC);

    let result = client.try_withdraw_with_min_out(&user, &(40 * ONE_USDC), &Some(-1));
    assert_eq!(result, Err(Ok(VaultError::MinOutMustBeNonNegative)));
}

#[test]
fn test_dex_partial_fill_rejected_when_below_user_minimum() {
    let env = Env::default();
    env.mock_all_auths();

    let (vault_id, agent, _owner, usdc_token, dex_pool, client) = setup_dex_vault(&env);
    let token = TestTokenClient::new(&env, &usdc_token);
    let dex = MockDexPoolClient::new(&env, &dex_pool);
    let user = Address::generate(&env);
    let deposit = 100 * ONE_USDC;

    mint_and_deposit(&env, &client, &usdc_token, &user, deposit);
    client.rebalance(&agent, &Symbol::new(&env, "dex"), &850, &0_i128);
    assert_eq!(token.balance(&vault_id), 0);
    assert_eq!(token.balance(&dex_pool), deposit);

    // The pool can only return 40 USDC even though the user requests 60.
    dex.set_max_withdraw_limit(&(40 * ONE_USDC));

    let shares_before = client.get_shares(&user);
    let result = client.try_withdraw_with_min_out(&user, &(60 * ONE_USDC), &Some(60 * ONE_USDC));
    assert!(result.is_err(), "DEX partial fill below the minimum must revert");

    assert_eq!(client.get_shares(&user), shares_before, "shares must survive revert");
    assert_eq!(token.balance(&user), 0, "user must receive nothing on revert");
    assert_eq!(token.balance(&dex_pool), deposit, "DEX position must be untouched");
}

#[test]
fn test_dex_partial_fill_succeeds_when_user_opted_in() {
    let env = Env::default();
    env.mock_all_auths();

    let (vault_id, agent, _owner, usdc_token, dex_pool, client) = setup_dex_vault(&env);
    let token = TestTokenClient::new(&env, &usdc_token);
    let dex = MockDexPoolClient::new(&env, &dex_pool);
    let user = Address::generate(&env);
    let deposit = 100 * ONE_USDC;

    mint_and_deposit(&env, &client, &usdc_token, &user, deposit);
    client.rebalance(&agent, &Symbol::new(&env, "dex"), &850, &0_i128);
    dex.set_max_withdraw_limit(&(40 * ONE_USDC));

    // Request 60 but accept as little as 30: the 40 USDC partial fill is legal.
    client.withdraw_with_min_out(&user, &(60 * ONE_USDC), &Some(30 * ONE_USDC));

    assert_eq!(token.balance(&user), 40 * ONE_USDC);
    assert_eq!(token.balance(&dex_pool), 60 * ONE_USDC);
    assert_eq!(token.balance(&vault_id), 0);
}

#[test]
fn test_withdraw_all_with_min_out_enforced_on_dex_partial_fill() {
    let env = Env::default();
    env.mock_all_auths();

    let (vault_id, agent, _owner, usdc_token, dex_pool, client) = setup_dex_vault(&env);
    let token = TestTokenClient::new(&env, &usdc_token);
    let dex = MockDexPoolClient::new(&env, &dex_pool);
    let user = Address::generate(&env);
    let deposit = 100 * ONE_USDC;

    mint_and_deposit(&env, &client, &usdc_token, &user, deposit);
    client.rebalance(&agent, &Symbol::new(&env, "dex"), &850, &0_i128);
    dex.set_max_withdraw_limit(&(40 * ONE_USDC));

    let result = client.try_withdraw_all_with_min_out(&user, &Some(50 * ONE_USDC));
    assert!(result.is_err(), "withdraw_all must honour min_amount_out too");

    assert_eq!(client.get_shares(&user), deposit, "shares must survive revert");
    assert_eq!(token.balance(&user), 0);
    assert_eq!(token.balance(&dex_pool), deposit, "DEX position must be untouched");
    let _ = vault_id;
}
