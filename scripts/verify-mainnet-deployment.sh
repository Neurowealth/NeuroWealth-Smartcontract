#!/usr/bin/env bash
# =============================================================================
# NeuroWealth Vault — Mainnet Deployment Verification
# =============================================================================
#
# Read-only post-deployment verification for checks from MAINNET_CHECKLIST.md:
# - Key separation validation
# - Configuration verification
# - Pool address validation
#
# Usage:
#   ./scripts/verify-mainnet-deployment.sh [OPTIONS]
#
# Required environment variables:
#   VAULT_CONTRACT_ID             Deployed vault contract address
#   OWNER_ADDRESS                 Owner address (should match contract)
#   AGENT_ADDRESS                 Agent address (should match contract)
#   USDC_TOKEN_ADDRESS            USDC token contract address
#   EXPECTED_TVL_CAP              Expected TVL cap
#   EXPECTED_USER_DEPOSIT_CAP     Expected user deposit cap
#   EXPECTED_MIN_DEPOSIT          Expected minimum deposit
#   EXPECTED_MAX_DEPOSIT          Expected maximum deposit
#   BLEND_POOL_ADDRESS            Expected Blend pool address
#
# Optional:
#   STELLAR_SOURCE                 Public account or CLI identity for simulations (default: AGENT_ADDRESS)
#   DEX_POOL_ADDRESS              Expected DEX pool address
#   NETWORK                       Configured Stellar network alias (default: mainnet)
#   SOROBAN_RPC_URL               RPC URL (default: https://soroban.stellar.org)
#
# Exit codes:
#   0  — All checks passed
#   1  — One or more checks failed
#   2  — Invalid configuration
# =============================================================================

set -euo pipefail

# Preflight required commands and GNU-compatible text utilities before checks.
preflight_dependencies() {
  local missing=0 failed=0 tool output version_line
  for tool in stellar sed grep date tr; do
    if ! command -v "$tool" >/dev/null 2>&1; then
      printf 'ERROR: required command not found: %s\n' "$tool" >&2
      missing=1
    fi
  done
  if [[ "$missing" -ne 0 ]]; then
    printf '\nInstall Stellar CLI: cargo install --locked stellar-cli\n' >&2
    printf 'Ubuntu/Debian GNU tools: sudo apt-get install -y coreutils sed grep\n' >&2
    printf 'macOS GNU tools: brew install coreutils gnu-sed grep\n' >&2
    return 1
  fi
  for tool in sed grep date tr; do
    output="$("$tool" --version 2>&1)" || { printf 'ERROR: cannot read %s version\n' "$tool" >&2; failed=1; continue; }
    version_line="$(printf '%s\n' "$output" | sed -n '1p')"
    if [[ "$tool" == sed || "$tool" == grep ]]; then
      if [[ "$output" != *GNU* ]]; then
        printf 'ERROR: GNU %s is required; detected: %s\n' "$tool" "$version_line" >&2
        failed=1
      fi
    elif [[ "$output" != *'GNU coreutils'* ]]; then
      printf 'ERROR: GNU coreutils %s is required; detected: %s\n' "$tool" "$version_line" >&2
      failed=1
    fi
  done
  output="$(stellar --version 2>&1)" || { printf 'ERROR: stellar --version failed\n' >&2; failed=1; }
  version_line="$(printf '%s\n' "$output" | sed -n '1p')"
  if [[ "$failed" -ne 0 ]]; then
    printf 'Install/update Stellar CLI: cargo install --locked stellar-cli\n' >&2
    printf 'Ensure GNU sed, GNU grep and GNU coreutils are first on PATH.\n' >&2
    return 1
  fi
  printf '✓ Stellar CLI: %s\n' "$version_line"
}


show_help() {
  sed -n '2,/^# ===/p' "$0" | sed 's/^# *//' | sed '/^===/d'
}

if [[ "${1:-}" == "--help" || "${1:-}" == "-h" ]]; then
  show_help
  exit 0
fi

if ! preflight_dependencies; then
  exit 2
fi

# ---------------------------------------------------------------------------
# Configuration
# ---------------------------------------------------------------------------

NETWORK="${NETWORK:-mainnet}"
SOROBAN_RPC_URL="${SOROBAN_RPC_URL:-https://soroban.stellar.org}"

# Colors
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

# Counters
CHECKS_PASSED=0
CHECKS_FAILED=0

# ---------------------------------------------------------------------------
# Helper Functions
# ---------------------------------------------------------------------------

timestamp() { date -u +"%Y-%m-%dT%H:%M:%SZ"; }

log() { echo -e "[$(timestamp)] $*"; }
success() { echo -e "${GREEN}✓ $*${NC}"; CHECKS_PASSED=$((CHECKS_PASSED + 1)); }
error() { echo -e "${RED}✗ $*${NC}"; CHECKS_FAILED=$((CHECKS_FAILED + 1)); }
warning() { echo -e "${YELLOW}⚠ $*${NC}"; }
info() { echo -e "${BLUE}ℹ $*${NC}"; }
section() { echo -e "\n${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}\n$*\n${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}\n"; }

extract_address() {
  local value="$1"
  if [[ "$value" =~ [A-Z0-9]{56} ]]; then
    printf '%s\n' "${BASH_REMATCH[0]}"
  else
    return 1
  fi
}

extract_integer() {
  local value="$1"
  if [[ "$value" =~ [0-9]+ ]]; then
    printf '%s\n' "${BASH_REMATCH[0]}"
  else
    return 1
  fi
}

contract_call() {
  local method="$1"

  stellar contract invoke \
    --id "$VAULT_CONTRACT_ID" \
    --source-account "${STELLAR_SOURCE:-$AGENT_ADDRESS}" \
    --network "$NETWORK" \
    --rpc-url "$SOROBAN_RPC_URL" \
    --send=no \
    -- \
    "$method" 2>&1 || echo "CALL_FAILED"
}

# Validate environment variables
check_environment() {
  section "ENVIRONMENT VALIDATION"
  
  local required_vars=(
    "VAULT_CONTRACT_ID"
    "OWNER_ADDRESS"
    "AGENT_ADDRESS"
    "USDC_TOKEN_ADDRESS"
    "EXPECTED_TVL_CAP"
    "EXPECTED_USER_DEPOSIT_CAP"
    "EXPECTED_MIN_DEPOSIT"
    "EXPECTED_MAX_DEPOSIT"
    "BLEND_POOL_ADDRESS"
  )
  
  for var in "${required_vars[@]}"; do
    if [[ -z "${!var:-}" ]]; then
      error "Missing environment variable: $var"
      return 1
    fi
  done
  
  success "All required environment variables configured"
  return 0
}

# Check 1: Key Separation
check_key_separation() {
  section "1️⃣  KEY SEPARATION VALIDATION"
  
  info "Verifying owner and agent keys are separate..."
  
  if [[ "$OWNER_ADDRESS" == "$AGENT_ADDRESS" ]]; then
    error "CRITICAL: Owner and Agent use the same address!"
    error "This violates least-privilege security principle"
    return 1
  fi
  
  success "Owner and Agent keys are properly separated"
  return 0
}

# Check 2: Contract Owner Address
check_contract_owner() {
  section "2️⃣  CONTRACT OWNER VERIFICATION"
  
  info "Verifying contract owner..."
  
  local on_chain_owner
  on_chain_owner=$(contract_call "get_owner" 2>/dev/null | tr -d '\n' | extract_address || echo "FAILED")
  
  if [[ "$on_chain_owner" == "FAILED" ]]; then
    error "Could not retrieve contract owner from chain"
    return 1
  fi
  
  if [[ "$on_chain_owner" != "$OWNER_ADDRESS" ]]; then
    error "Owner address mismatch!"
    error "  Expected: $OWNER_ADDRESS"
    error "  On-chain: $on_chain_owner"
    return 1
  fi
  
  success "Contract owner verified: $on_chain_owner"
  return 0
}

# Check 3: Contract Agent Address
check_contract_agent() {
  section "3️⃣  CONTRACT AGENT VERIFICATION"
  
  info "Verifying contract agent..."
  
  local on_chain_agent
  on_chain_agent=$(contract_call "get_agent" 2>/dev/null | tr -d '\n' | extract_address || echo "FAILED")
  
  if [[ "$on_chain_agent" == "FAILED" ]]; then
    error "Could not retrieve contract agent from chain"
    return 1
  fi
  
  if [[ "$on_chain_agent" != "$AGENT_ADDRESS" ]]; then
    error "Agent address mismatch!"
    error "  Expected: $AGENT_ADDRESS"
    error "  On-chain: $on_chain_agent"
    return 1
  fi
  
  success "Contract agent verified: $on_chain_agent"
  return 0
}

# Check 4: USDC Token Address
check_usdc_address() {
  section "4️⃣  USDC TOKEN ADDRESS VERIFICATION"
  
  info "Verifying USDC token address..."
  
  local on_chain_usdc
  on_chain_usdc=$(contract_call "get_usdc_token" 2>/dev/null | tr -d '\n' | extract_address || echo "FAILED")
  
  if [[ "$on_chain_usdc" == "FAILED" ]]; then
    error "Could not retrieve USDC token from chain"
    return 1
  fi
  
  if [[ "$on_chain_usdc" != "$USDC_TOKEN_ADDRESS" ]]; then
    error "USDC address mismatch!"
    error "  Expected: $USDC_TOKEN_ADDRESS"
    error "  On-chain: $on_chain_usdc"
    return 1
  fi
  
  success "USDC token address verified"
  return 0
}

# Check 5: TVL Cap
check_tvl_cap() {
  section "5️⃣  TVL CAP VERIFICATION"
  
  info "Checking TVL cap: $EXPECTED_TVL_CAP"
  
  local on_chain_cap
  on_chain_cap=$(contract_call "get_tvl_cap" 2>/dev/null | extract_integer || echo "0")
  
  if [[ "$on_chain_cap" != "$EXPECTED_TVL_CAP" ]]; then
    error "TVL cap mismatch!"
    error "  Expected: $EXPECTED_TVL_CAP"
    error "  On-chain: $on_chain_cap"
    return 1
  fi
  
  success "TVL cap verified: $on_chain_cap"
  return 0
}

# Check 6: User Deposit Cap
check_user_cap() {
  section "6️⃣  USER DEPOSIT CAP VERIFICATION"
  
  info "Checking user deposit cap: $EXPECTED_USER_DEPOSIT_CAP"
  
  local on_chain_cap
  on_chain_cap=$(contract_call "get_user_deposit_cap" 2>/dev/null | extract_integer || echo "0")
  
  if [[ "$on_chain_cap" != "$EXPECTED_USER_DEPOSIT_CAP" ]]; then
    error "User cap mismatch!"
    error "  Expected: $EXPECTED_USER_DEPOSIT_CAP"
    error "  On-chain: $on_chain_cap"
    return 1
  fi
  
  success "User deposit cap verified: $on_chain_cap"
  return 0
}

# Check 7: Deposit Limits
check_deposit_limits() {
  section "7️⃣  DEPOSIT LIMITS VERIFICATION"
  
  local min_deposit
  local max_deposit
  
  min_deposit=$(contract_call "get_min_deposit" 2>/dev/null | extract_integer || echo "0")
  max_deposit=$(contract_call "get_max_deposit" 2>/dev/null | extract_integer || echo "0")
  
  if [[ "$min_deposit" != "$EXPECTED_MIN_DEPOSIT" ]]; then
    error "Min deposit mismatch (expected: $EXPECTED_MIN_DEPOSIT, got: $min_deposit)"
    return 1
  fi
  
  if [[ "$max_deposit" != "$EXPECTED_MAX_DEPOSIT" ]]; then
    error "Max deposit mismatch (expected: $EXPECTED_MAX_DEPOSIT, got: $max_deposit)"
    return 1
  fi
  
  success "Deposit limits verified (min: $min_deposit, max: $max_deposit)"
  return 0
}

# Check 8: Blend Pool Address
check_blend_pool() {
  section "8️⃣  BLEND POOL ADDRESS VERIFICATION"
  
  info "Checking Blend pool address..."
  
  local on_chain_pool
  on_chain_pool=$(contract_call "get_blend_pool" 2>/dev/null | tr -d '\n' | extract_address || echo "NONE")
  
  if [[ "$on_chain_pool" == "NONE" || -z "$on_chain_pool" ]]; then
    error "Blend pool not configured"
    return 1
  fi
  
  if [[ "$on_chain_pool" != "$BLEND_POOL_ADDRESS" ]]; then
    error "Blend pool address mismatch!"
    error "  Expected: $BLEND_POOL_ADDRESS"
    error "  On-chain: $on_chain_pool"
    return 1
  fi
  
  success "Blend pool address verified: $on_chain_pool"
  return 0
}

# Check 9: DEX Pool Address (optional)
check_dex_pool() {
  section "9️⃣  DEX POOL ADDRESS VERIFICATION"
  
  if [[ -z "${DEX_POOL_ADDRESS:-}" ]]; then
    warning "DEX pool not configured (optional)"
    return 0
  fi
  
  local on_chain_pool
  on_chain_pool=$(contract_call "get_dex_pool" 2>/dev/null | tr -d '\n' | extract_address || echo "NONE")
  
  if [[ "$on_chain_pool" == "NONE" || -z "$on_chain_pool" ]]; then
    error "DEX pool not configured on-chain"
    return 1
  fi
  
  if [[ "$on_chain_pool" != "$DEX_POOL_ADDRESS" ]]; then
    error "DEX pool address mismatch!"
    error "  Expected: $DEX_POOL_ADDRESS"
    error "  On-chain: $on_chain_pool"
    return 1
  fi
  
  success "DEX pool address verified: $on_chain_pool"
  return 0
}

# Summary report
show_summary() {
  section "VERIFICATION SUMMARY"
  
  local total=$((CHECKS_PASSED + CHECKS_FAILED))
  local pass_rate=$((CHECKS_PASSED * 100 / total))
  
  echo "Checks Passed:   $CHECKS_PASSED"
  echo "Checks Failed:   $CHECKS_FAILED"
  echo "Total Checks:    $total"
  echo "Pass Rate:       $pass_rate%"
  echo ""
  
  if [[ $CHECKS_FAILED -eq 0 ]]; then
    success "All verification checks passed!"
    success "Mainnet deployment is ready for production"
    return 0
  else
    error "Verification failed. Address issues before proceeding."
    return 1
  fi
}

# ---------------------------------------------------------------------------
# Main Execution
# ---------------------------------------------------------------------------

main() {
  section "NEUROWEALTH MAINNET DEPLOYMENT VERIFICATION"
  
  # Check environment
  if ! check_environment; then
    error "Environment validation failed"
    return 2
  fi
  
  # Run all checks
  check_key_separation || true
  check_contract_owner || true
  check_contract_agent || true
  check_usdc_address || true
  check_tvl_cap || true
  check_user_cap || true
  check_deposit_limits || true
  check_blend_pool || true
  check_dex_pool || true
  # Show summary
  show_summary
}

main "$@"
exit $((CHECKS_FAILED > 0 ? 1 : 0))
