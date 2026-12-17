# NeuroWealth Vault Monitoring (`@neurowealth/monitoring`)

On-chain monitoring, anomaly detection, and alerting daemon for the NeuroWealth Soroban Vault.

See [docs/monitoring.md](../../docs/monitoring.md) for the full operational alert catalog and runbooks.

## Scripts

| Script | Description |
| --- | --- |
| `npm run build` | Compile TypeScript (`src/` -> `dist/`) |
| `npm start` | Start the compiled monitoring daemon and HTTP health/metrics server (`dist/run.js`) |
| `npm run dev` | Run the daemon directly with `ts-node` (`src/run.ts`) |
| `npm run typecheck` | Run `tsc --noEmit` |
| `npm run lint` | Lint `src/` with ESLint |
| `npm test` | Run the Jest unit test suite |

## HTTP Endpoints

When the monitor runs via `src/run.ts` (or programmatically via `createHealthServer`), it listens on `PORT` (default `3000`) and exposes:

| Endpoint | Method | Response |
| --- | --- | --- |
| `/health` | `GET` | `200` with `{"status":"ok","isConnected":true,"uptime":...,"activeAlerts":...}` when healthy; `503` with `"status":"degraded"` when RPC connectivity is lost |
| `/ready` | `GET` | `200` with `{"ready":true}` when connected; `503` with `{"ready":false}` otherwise |
| `/metrics` | `GET` | `200` with the current monitor status snapshot (JSON, with `bigint` values serialized as strings) |

The container `HEALTHCHECK` in `packages/monitoring/Dockerfile` probes `http://localhost:${PORT:-3000}/health` and expects HTTP `200`.

## Configuration

Copy `.env.example` to `.env` and set at least `VAULT_CONTRACT_ID`:

```bash
cp .env.example .env
```

Key environment variables:

- `VAULT_CONTRACT_ID` (required) — Soroban vault contract ID to monitor.
- `SOROBAN_RPC_URL` — Soroban RPC endpoint (default: `https://soroban.stellar.org`).
- `SOROBAN_NETWORK_PASSPHRASE` — Stellar network passphrase.
- `PORT` — HTTP port for `/health`, `/ready`, and `/metrics` (default: `3000`).
- `SHUTDOWN_TIMEOUT_MS` — Graceful shutdown timeout on `SIGINT`/`SIGTERM` in ms (default: `10000`).
- `POLL_INTERVAL_SECONDS` — Polling cadence in seconds (default: `30`).
- `TVL_DROP_PERCENTAGE`, `WITHDRAWAL_SPIKE_FACTOR`, `PAUSE_DURATION_LEDGERS`, `CAP_SATURATION_PERCENTAGE` — Alert thresholds.
- `SLACK_WEBHOOK_URL`, `DISCORD_WEBHOOK_URL`, `TELEGRAM_WEBHOOK_URL` — Optional alert webhook destinations.

## Docker & Docker Compose

Because `@neurowealth/monitoring` depends on `file:../vault-client`, build the image from the repository root:

```bash
docker build -f packages/monitoring/Dockerfile -t neurowealth-monitoring .
docker run --rm --env-file packages/monitoring/.env -p 3000:3000 neurowealth-monitoring
```

Or run the monitoring stack with Docker Compose from `packages/monitoring/`:

```bash
docker compose up --build
```
