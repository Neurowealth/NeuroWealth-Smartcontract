# NeuroWealth PostgreSQL & Supabase Database Schema

PostgreSQL / Supabase schema for tracking user positions, transaction history, yield performance, and audit trails.

## Package Status: Internal Source Folder

`db/` is **not a publishable or importable package**. It has no `package.json`,
is not listed in the root `package.json` `workspaces`, and is not published to
npm. Treat it as an internal source-of-truth folder:

- `db/types.ts` holds the canonical generated TypeScript types and Supabase
  `Database` interface. It is regenerated from `supabase/migrations/*.sql` by
  `scripts/generate-db-types.py` and verified in CI by
  `scripts/check-schema-drift.py`.
- `db/client.ts` is a helper module intended for consumption via
  repo-relative imports (e.g. `import ... from '../../db/client'`) by code
  inside this repository only.
- Do not depend on `db/` from outside this repository, and do not publish it
  as a package. If a consumer needs these types, import the generated
  declarations through the repository or regenerate them with
  `scripts/generate-db-types.py`.

## Single Source of Truth: Migrations

**All database schema changes must be made as Supabase migrations in `supabase/migrations/`.**

The schema is maintained through versioned migration files:
- `20260728000000_init_neurowealth_schema.sql` — Core tables, indexes, RLS policies, and audit triggers
- `20260923000000_agent_state.sql` — Agent key/value state table
- `20260924000001_whatsapp_wallets.sql` — WhatsApp wallet storage

### Creating New Migrations

To add or modify schema:

```bash
# Create a new migration file
supabase migration new your_migration_name

# Or manually create with timestamp
touch supabase/migrations/$(date -u +%Y%m%d%H%M%S)_your_migration_name.sql
```

### Applying Migrations

**Supabase (managed):**
Migrations in `supabase/migrations/` are automatically applied when you push or deploy.

**Standalone PostgreSQL:**
```bash
# Apply all migrations in order
for migration in supabase/migrations/*.sql; do
  psql $DATABASE_URL -f "$migration"
done
```

### TypeScript Database Types & Verification

Canonical TypeScript database types and the Supabase `Database` interface are located in `db/types.ts` and generated deterministically from `supabase/migrations/*.sql`.

To regenerate TypeScript types after adding or updating migrations:
```bash
python3 scripts/generate-db-types.py
```

To verify that checked-in types are in sync and detect schema drift (as run in CI):
```bash
python3 scripts/check-schema-drift.py
```

## Database Tables
1. `users`: Stores user Stellar address, hashed phone number (PII encrypted), strategy preference, and creation timestamp.
2. `deposits`: Logs deposit transactions, share minting, and transaction hashes.
3. `withdrawals`: Logs withdrawal transactions and share burning.
4. `rebalances`: Off-chain record of AI agent rebalancing events between protocols (Blend / DEX).
5. `yield_snapshots`: Periodic snapshots of total user assets for calculating APY trends and chart rendering.
6. `earnings_history`: Daily aggregated earnings per user.
7. `audit_logs`: Automatic audit log table populated via PostgreSQL trigger on writes.
8. `agent_state`: Agent key/value state (event listener cursor, state backups; see agent/src/ledgerCursor.ts).
9. `vault_events`: Historical record of processed on-chain ledger events.
10. `whatsapp_wallets`: WhatsApp custodial wallet storage.
11. `whatsapp_message_deliveries`: Delivery tracking and retry ledger for outbound WhatsApp notifications.
12. `agent_rebalance_operations`: Execution state and idempotency tracking for AI rebalance decisions.

## Security & Compliance
- **PII Encryption**: Phone numbers are hashed using SHA-256 with a salt before storing in `phone_hash`.
- **Row-Level Security (RLS)**: Enforces access control rules for Supabase clients so users can only view their own records.
- **Audit Logging**: `log_audit_trail()` trigger captures inserts, updates, and deletes.
- **Realtime Subscriptions**: Enabled via `supabase_realtime` publication for live UI portfolio updates.
