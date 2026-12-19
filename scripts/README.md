# Scripts Index & Safety Guide

Index of operational, codegen, CI verification, and deployment scripts under `scripts/`.

> **Safety Warning:** Mainnet scripts interact with live Stellar network endpoints and real funds unless `--dry-run` is passed. Always check script flags and environment files before executing deployment scripts.

---

## 1. CI & Security Verification Checks (Read-Only / Safe)

These scripts validate repository invariants and documentation locally or in GitHub Actions without broadcasting on-chain transactions:

| Script | Purpose |
|---|---|
| `check-access-control.sh` | Cross-references `SECURITY.md` access-control matrix against `contract-spec.json`. |
| `check-auth-matrix.py` | Verifies `SECURITY.md` access levels match `require_auth` guards in Rust sources. |
| `check-balance-deprecation.sh` | Ensures deprecated `DataKey::Balance` is unused in production contract code paths. |
| `check-data-key-docs.sh` | Validates every `DataKey` and `DataKeyExt` variant in `lib.rs` is documented in `ARCHITECTURE.md`. |
| `check-env-templates.py` | Scans `.env*` templates and example configs for forbidden secret literals/placeholders. |
| `check-i18n-parity.py` | Checks key parity across `frontend/messages/<locale>.json` against `en.json`. |
| `check-no-bare-panic.sh` | Blocks bare `panic!` / `assert*` macros in production vault contract modules. |
| `check-no-committed-node-modules.sh` | Verifies no `node_modules` directories are committed in git. |
| `check-no-production-defaults.py` | Blocks hardcoded literal fallbacks for security-sensitive env vars (`ENCRYPTION_KEY`, `TWILIO_AUTH_TOKEN`, `VAULT_CONTRACT_ID`, etc.). |
| `check-pub-fn-auth.sh` | Ensures every state-changing `pub fn` in `contract-spec.json` is listed in `SECURITY.md` (or explicitly opted out). |
| `check-private-vulnerability-reporting.sh` | Checks private-reporting docs (`--docs-only`) or the live GitHub Private Vulnerability Reporting setting (`--live`). |
| `check-readme.sh` | Validates code fences, relative links, and core command snippets in `README.md`. |
| `check-reproducible-build.sh` | Verifies deterministic release WASM output across clean builds. |
| `check-schema-drift.py` | Checks Supabase migrations (`supabase/migrations/*.sql`) match `db/types.ts`. |
| `check-soroban-lints.py` | Checks vault contract sources for missing `require_initialized`, missing `require_auth`, and storage unwraps against `soroban-lints-allow.json`. |
| `check-stale-state-audit.sh` | Audits hot paths in `lib.rs` to ensure storage reads do not follow cross-contract calls. |
| `check-storage-layout.py` | Compares WASM `DataKey` storage schemas across builds to prevent upgrade layout breaks (`test_check_storage_layout.py` tests it). |
| `check-test-registration.sh` | Verifies every `tests/test_*.rs` module is wired into `tests/mod.rs`. |
| `pre-commit-gitleaks.sh` | Pre-commit hook running gitleaks secret scanning on staged changes. |

Admin-only repository setting helper (not read-only):

| Script | Purpose |
|---|---|
| `enable-private-vulnerability-reporting.sh` | Enables GitHub Private Vulnerability Reporting on the canonical repository and verifies the setting. Requires a repository admin. |

---

## 2. Contract Specification & Codegen

Details in [`README-SPEC.md`](README-SPEC.md):

| Script | Purpose |
|---|---|
| `generate-spec.py` | Parses Soroban vault contract sources and regenerates `contract-spec.json`. |
| `validate-spec.py` | Validates `contract-spec.json` matches actual contract signatures and metadata. |
| `generate-client.js` | Emits typed TypeScript bindings (`packages/vault-client/src/generated/vault.ts`) from `contract-spec.json`. |
| `generate-db-types.py` | Generates TypeScript interfaces (`db/types.ts`) from Supabase SQL migrations. |

---

## 3. Devnet / Testnet Deployment & E2E Validation (Test Networks Only)

These scripts deploy contracts, create Stellar testnet identities, or broadcast transactions on **Testnet / Devnet**. See [`README-E2E.md`](README-E2E.md) before running:

| Script | Purpose |
|---|---|
| `deploy-devnet.sh` | Deploys vault contract and mock USDC token to Stellar devnet/testnet. |
| `verify-deployment.sh` | Runs read/smoke verification against deployed devnet/testnet contract addresses. |
| `e2e-devnet.sh` | Full automated E2E deployment + deposit/withdraw/pause test suite on testnet. |
| `e2e-devnet-extensions.sh` | Extended E2E scenarios (withdrawal queue, batch deposit, share locks). |
| `e2e-restore.sh` | Cleans up temporary local identities and `e2e-artifacts/` left by E2E runs. |
| `post-upgrade-smoke.sh` | Sweeps read-only vault getters after contract upgrades. |
| `load-test-user-shares.js` | Benchmarks `UserSharesIndex` scalability at 100–5,000 accounts. |

---

## 4. Mainnet Deployment & Verification (HIGH-RISK / PRODUCTION)

> **CRITICAL:** Never execute mainnet scripts without reviewing [`MAINNET_DEPLOYMENT_RUNBOOK.txt`](MAINNET_DEPLOYMENT_RUNBOOK.txt) and [`docs/MAINNET_CHECKLIST.md`](../docs/MAINNET_CHECKLIST.md). Always run `--dry-run` / preflight checks first.

| Script | Risk | Purpose |
|---|---|---|
| `deploy-mainnet.sh` | **HIGH (State / Funds)** | Validates config and previews/executes mainnet deployment (supports `--dry-run` preview). |
| `verify-mainnet-deployment.sh` | Read-only (Production RPC) | Post-deployment mainnet contract state, owner/agent, cap, and governance verification. |
| `MAINNET_DEPLOYMENT_RUNBOOK.txt` | Reference | Step-by-step mainnet deployment runbook and rollback procedures. |

---

## 5. Formal Verification & CI Baseline Utilities

| Script | Purpose |
|---|---|
| `run-kani-proofs.sh` | Executes `cargo kani` formal proofs for `share-math`. |
| `update_wasm_baseline.py` | Updates recorded WASM size baseline metrics after reviewed contract changes. |
