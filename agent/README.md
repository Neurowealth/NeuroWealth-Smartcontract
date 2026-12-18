# NeuroWealth AI Decision Agent

The NeuroWealth agent is an autonomous background service that continuously monitors yield opportunities across Stellar DeFi protocols (Blend Protocol, Soroswap/Phoenix DEX pools) and executes rebalancing for vault participants.

---

## Development scripts (#773)

| Script | What it does |
|--------|--------------|
| `npm run build` | Compiles `src/` to `dist/` (`tsconfig.build.json`, test files excluded) |
| `npm run typecheck` | `tsc --noEmit` over all sources and tests |
| `npm run lint` / `lint:fix` | ESLint (`eslint.config.mjs`, typescript-eslint recommended) |
| `npm test` | Runs every `src/*.test.ts` with the `node:test` runner |
| `npm run check` | typecheck + lint + test — what CI runs |

---

## Configuration (#752)

Copy `.env.example` to `.env` and configure the environment:

```bash
cp .env.example .env
```

Key environment variables include:
- `SOROBAN_RPC_URL` / `SOROBAN_NETWORK_PASSPHRASE` / `VAULT_CONTRACT_ID` — Stellar & Soroban RPC endpoint and vault address.
- `DATABASE_URL` — PostgreSQL connection string for user strategies, rebalances, and ledger cursor.
- `SOROBAN_SECRET_KEY` — Stellar secret key for signing automated rebalance and compounding transactions.
- `SOROBAN_PUBLIC_KEY` — optional source account for dry-run simulations when no signing key is configured.
- `AGENT_EXECUTION_MODE` — required explicit `dry-run` or `live`; dry-run simulates proposed contract calls and never submits them.
- `PORT` / `METRICS_PORT` — Agent API and metrics server ports.
- `DB_RETRY_MAX_RETRIES`, `DB_RETRY_BASE_DELAY_MS`, `DB_RETRY_MAX_DELAY_MS`, and
  `DB_TRANSACTION_DEADLINE_MS` — retry budget and total deadline for transient
  PostgreSQL failures. Retry counters are exposed at
  `/api/metrics/database-retries`.

The agent rejects legacy `DRY_RUN` and `LIVE_MODE` flags to avoid mixed-mode
configuration. Live rebalance submission is idempotent by decision snapshot;
ambiguous RPC timeouts stay in reconciliation until the transaction hash is
found finalized or a rejection is confirmed. A rejected decision can only be
retried with an explicit reason, which is recorded with the new attempt.

---

## Docker Compose

`docker-compose.yml` reads `agent/.env` and runs the agent (defaulting to
`AGENT_EXECUTION_MODE=dry-run`) together with a local Postgres service, so
copying `.env.example` boots out of the box with minimal edits:

```bash
cp .env.example .env
# Optional: set OPENAI_API_KEYS (or OPENAI_API_KEY) and VAULT_CONTRACT_ID in .env
docker compose up --build
```

The `postgres` service waits on a `pg_isready` healthcheck before the agent
starts, and data persists in the `pgdata` volume. The agent creates the
`agent_state` table itself on boot. Features that read the app schema
(`user_strategies`, `rebalances`, …) expect the Supabase migrations under
`supabase/migrations/` — those rely on Supabase's `auth` schema, so point
`DATABASE_URL` at a Supabase/Postgres instance that already has them applied,
or apply an equivalent schema to the compose database manually.

To use an external database instead, remove/override the `DATABASE_URL` env
var (e.g. via a `.env` file or `docker compose` override) and the `postgres`
service can be dropped.

---

## Key Modules

- **Yield Comparison Engine** (`src/yieldComparison.ts`): Aggregates real-time and historical (7d/30d/90d) APYs, calculating risk-adjusted return ratios (Sharpe-like metric) and enforcing the 0.5% minimum improvement threshold.
- **Risk Scoring Engine** (`src/riskScoring.ts`): Multi-dimensional risk evaluation (smart contract, liquidity, oracle, governance, centralization risks) to determine protocol eligibility and risk thresholds.
- **Intent Parser** (`src/intentParser.ts`): Natural language parsing for WhatsApp & chat commands.
- **Event Listener** (`src/eventListener.ts`): Real-time contract event ingestion. Decodes the real deposit/withdraw `amount` for the alert engine (`src/vaultEventPayload.ts`) and persists its RPC paging cursor (`src/ledgerCursor.ts`) so restarts resume without missing events.
- **User Strategies** (`src/userStrategies.ts`): reads each user's `strategy_preference` and the vault's current allocation (latest `rebalances` row) from Postgres for the hourly rebalance loop and deposit handling.
- **Protocol Adapters** (`src/protocolAdapters.ts`): Uniform venue adapters (`supply`, `withdraw`, `get_apy`, `get_balance`) with a registry enforcing the owner-managed protocol whitelist and the risk-scoring gate (#656). Phase 2 venues: Phoenix orderbook DEX, Aquarius AMM — see `docs/PROTOCOL_ADAPTER_INTERFACE.md`.
- **Rebalancing Scheduler** (`src/scheduler.ts`): time-based and event-driven rebalancing with gas awareness (#651, below).
- **Metrics & Dashboard API** (`src/metrics.ts`, `src/metricsApi.ts`): performance-metrics aggregation + HTTP endpoints for the dashboard UI (#652).
- **State Backup & Failover** (`src/stateBackup.ts`, `src/failover.ts`): persistent agent state, lease-based hot standby (#655, `docs/DISASTER_RECOVERY.md`).

---

## Rebalancing scheduler (#651)

`RebalanceScheduler` complements the on-chain `MinRebalanceInterval` cooldown
by deciding *when* to propose rebalances off-chain.

### Configuration (`SchedulerConfig`)

```ts
{
  interval: 'hourly' | '4h' | 'daily',  // owner setting; default '4h'
  maxGasPriceStroops: 100_000,          // skip scheduled rebalances above this fee
  circuitBreakerThreshold: 3,           // consecutive failures that pause scheduling
  tvlChangeTriggerBps: 500,             // |ΔTVL| >= 5% enqueues an event-driven job
}
```

### Triggers and priority

Jobs enter a priority queue ordered: `utilization_spike` > `tvl_change` >
`manual` > `scheduled`. Feed observations from the event listener:

- `onTvlObservation(before, after)` — enqueues a `tvl_change` job when the
  move exceeds `tvlChangeTriggerBps`.
- `onUtilizationObservation(protocol, utilizationBps)` — enqueues a
  `utilization_spike` job when a protocol's utilization crosses its band.
- `setInterval('daily')` — owner changes the cadence at runtime.

### Execution semantics

`tick()` (called by `start(pollMs)`, default 60 s) executes due jobs:

- **Gas awareness**: if `gasPriceProvider()` returns more than
  `maxGasPriceStroops`, scheduled jobs are skipped (counted in
  `totalSkippedGas`); event-driven jobs still run.
- **Circuit breaker**: `circuitBreakerThreshold` consecutive failed
  executions pause scheduling; `resetCircuitBreaker()` re-arms it. Alerts
  fire via the `onAlert` hook (`missed_rebalance`, `failed_rebalance`,
  `circuit_breaker_tripped`, `gas_price_skipped`).
- **History & attribution**: every execution records before/after APY, gas
  cost, trigger, and outcome in `getHistory()`; `getStats()` aggregates
  totals, average gas, and average APY delta for the dashboard (#652).

```ts
const scheduler = new RebalanceScheduler(DEFAULT_SCHEDULER_CONFIG, {
  executor: executeRebalance,          // (job) => Promise<RebalanceExecutionResult>
  gasPriceProvider: fetchNetworkFee,
  onAlert: (a) => notifyOnCall(a),
});
scheduler.start();
```

Missed or failed scheduled rebalances are alerted through `onAlert`, which
the agent wires into the alert engine (`src/alertEngine.ts`).

---

## Metrics & monitoring endpoints (#652)

`startMetricsServer()` (env `METRICS_PORT`, default 9100) serves:

- `GET /health` — liveness/heartbeat status (`503` when degraded; doubles as
  the failover monitor target).
- `GET /api/metrics/snapshot` — TVL + yield, peak/drop, protocol allocation
  breakdown (pie chart data), rebalance history with before/after APY, gas
  cost analysis, uptime %, error rate, user deposit/withdrawal trends, and
  firing threshold alerts.
- `GET /api/metrics/alerts` — alerts only, for pagers/webhooks.

Thresholds (`AlertThresholds`) are configurable: TVL drop bps, error rate
bps, consecutive rebalance failures, heartbeat staleness.

---

## Disaster recovery (#655)

Agent state is backed up to pluggable stores (Postgres/Supabase, S3,
file; `MultiStateStore` fans out and falls back). A hot standby promotes
itself when the primary heartbeat (15 s interval, 60 s TTL) goes stale,
restores the latest backup, and resumes — worst case < 90 s, well within the
5-minute RTO. Runbooks for every failure scenario:
[`docs/DISASTER_RECOVERY.md`](../docs/DISASTER_RECOVERY.md).

## Event cursor persistence (#747)

After every processed event, the event listener saves its Soroban RPC paging
token to `agent_state` under key `agent:ledger_cursor`. When `DATABASE_URL` is
unset, it saves to a JSON file instead (`LEDGER_CURSOR_FILE`, default
`.agent-state/ledger-cursor.json`). On startup it resumes from that token, and
it only starts at the latest ledger when no cursor exists. If the saved cursor
cannot be read, the listener does not start, so it never skips ahead silently.
If the agent was down for longer than the RPC retention window, the listener
logs an error saying that events were missed and resumes from the latest
ledger. Those events must then be backfilled manually.
