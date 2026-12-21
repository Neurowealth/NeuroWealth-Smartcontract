# NeuroWealth Monitoring

On-chain monitoring and alerting system for the NeuroWealth Vault contract on the Stellar network.

## Overview

The monitoring package provides real-time surveillance of the vault's health, automatically collecting metrics, detecting anomalies, and dispatching alerts via multiple channels (Slack, Discord, Telegram).

### Architecture

The system is composed of four main components:

- **Monitor** (`VaultMonitor`): Orchestrates the monitoring lifecycle, coordinates polling and alert workflows
- **Metrics Collector** (`MetricsCollector`): Fetches vault state and performance metrics from the blockchain via Stellar RPC
- **Alert Engine** (`AlertEngine`): Evaluates collected metrics against configured thresholds and generates alerts
- **Alert Dispatcher** (`AlertDispatcher`): Routes alerts to external webhooks (Slack, Discord, Telegram) with retry logic

## Installation

### Prerequisites

- **Node.js** 20.x or later
- **npm** 8.x or later (or yarn)
- Access to a **Stellar Soroban RPC endpoint** (devnet, testnet, or public)

### Setup

1. Clone the repository and navigate to this package:

```bash
cd packages/monitoring
```

2. Install dependencies:

```bash
npm ci
```

3. Create `.env` from the template:

```bash
cp .env.example .env
```

4. Configure your environment variables (see [Configuration](#configuration) below).

## Configuration

### Environment Variables

All configuration is managed via `.env`. Copy `.env.example` and customize the following:

#### Required

| Variable | Description | Example |
|---|---|---|
| `VAULT_CONTRACT_ID` | Stellar contract ID of the vault to monitor | `C...` |
| `SOROBAN_RPC_URL` | Soroban RPC endpoint URL | `https://soroban-testnet.stellar.org` |
| `SOROBAN_NETWORK_PASSPHRASE` | Stellar network passphrase | `Test SDF Network ; September 2015` |

#### Optional Monitoring

| Variable | Description | Default |
|---|---|---|
| `POLL_INTERVAL_SECONDS` | Interval between vault state checks (seconds) | `30` |
| `TVL_DROP_PERCENTAGE` | Alert threshold for TVL drop (%) | `20` |
| `WITHDRAWAL_SPIKE_FACTOR` | Alert threshold for withdrawal spike (multiple of average) | `3` |
| `PAUSE_DURATION_LEDGERS` | Expected pause duration in ledgers | `17280` |
| `CAP_SATURATION_PERCENTAGE` | Alert threshold for vault capacity usage (%) | `95` |
| `ENABLE_PAUSE_DRILL` | Enable pause/unpause test cycles (use with caution) | `false` |

#### Optional Alerting

| Variable | Description | Example |
|---|---|---|
| `SLACK_WEBHOOK_URL` | Slack incoming webhook URL for alerts | `https://hooks.slack.com/services/...` |
| `DISCORD_WEBHOOK_URL` | Discord webhook URL for alerts | `https://discordapp.com/api/webhooks/...` |
| `TELEGRAM_WEBHOOK_URL` | Telegram bot webhook URL for alerts | `https://api.telegram.org/bot.../sendMessage` |
| `METRICS_BACKEND_URL` | Prometheus metrics backend (optional export) | `http://localhost:8000` |

## Usage

### Local Development

Build the TypeScript:

```bash
npm run build
```

Run in development mode (uses `ts-node` for live reloading):

```bash
npm run dev
```

Run the monitor CLI:

```bash
npm run monitor
```

Start the compiled service:

```bash
npm start
```

### Production

Build a Docker image:

```bash
docker build -t neurowealth-monitoring .
```

Run the container:

```bash
docker run --env-file .env neurowealth-monitoring
```

Using docker-compose (includes Prometheus scraping):

```bash
docker-compose up
```

The service exposes:
- **Health endpoint**: `http://localhost:3000/health` (HTTP 200 when healthy)
- **Metrics endpoint**: `http://localhost:8000/metrics` (Prometheus format, if enabled)

### Run Modes

#### Monitor Mode
Continuously polls the vault contract and evaluates metrics:

```bash
npm run monitor
```

Outputs:
- Real-time health status and metric summaries
- Alert events when thresholds are exceeded
- Dispatch confirmation (success/retry) for external webhooks

#### Index Mode
Exports monitoring components as a library:

```bash
npm start
```

Useful for integrating the monitoring system into other applications.

## Alerting

### Supported Channels

Alerts are routed to configured webhooks. Each channel is optional; configure only what you use.

#### Slack

1. Create an Incoming Webhook in your Slack workspace: https://api.slack.com/messaging/webhooks
2. Set `SLACK_WEBHOOK_URL` to the generated URL
3. Alerts appear as formatted messages in your Slack channel

#### Discord

1. Create a Webhook in your Discord server (Server Settings → Integrations → Webhooks)
2. Set `DISCORD_WEBHOOK_URL` to the webhook URL
3. Alerts appear as embeds in your Discord channel

#### Telegram

1. Create a bot via [BotFather](https://t.me/botfather)
2. Set up a webhook or polling endpoint
3. Set `TELEGRAM_WEBHOOK_URL` to your endpoint URL
4. Alerts are delivered as Telegram messages

### Alert Dispatcher Retry

The dispatcher implements exponential backoff for failed webhook deliveries:
- **Max retries**: 3
- **Initial delay**: 1 second
- **Backoff multiplier**: 2
- **Max delay**: 32 seconds

Failed alerts are logged for debugging.

## Monitoring Metrics

The system collects and evaluates:

- **Total Value Locked (TVL)**: Tracks vault deposits
- **Withdrawal Rate**: Detects unusual redemption patterns
- **Pause Status**: Monitors contract pause/unpause cycles
- **Capacity Utilization**: Tracks vault fill percentage vs. cap
- **Deposit/Withdrawal Volume**: Historical transaction tracking
- **Performance Fees**: Monitors fee accrual and distribution

## Health Checks

The service includes a Kubernetes-style health check endpoint:

```bash
curl http://localhost:3000/health
```

Returns HTTP 200 if the service is running and the latest Stellar RPC call succeeded within the monitoring interval.

## Testing

Run the full test suite:

```bash
npm test
```

Run tests in watch mode (for development):

```bash
npm test -- --watch
```

## Logs

Logs are structured using [Pino](https://getpino.io/) and output to stdout (or a file if configured).

**Log levels** (in order of verbosity):
- `fatal` – Unrecoverable errors
- `error` – Errors that don't stop the monitor
- `warn` – Warnings about unusual conditions
- `info` – Key events and state changes
- `debug` – Detailed operational logs

Adjust log level with `LOG_LEVEL` environment variable (default: `info`).

## Troubleshooting

### "Could not find contract on the network"

**Cause**: The `VAULT_CONTRACT_ID` does not exist on the specified network.

**Fix**: Verify the contract ID and network are correct. Use Stellar Expert or Soroban CLI to confirm:

```bash
stellar contract info --id YOUR_CONTRACT_ID --network testnet
```

### "RPC endpoint not responding"

**Cause**: The `SOROBAN_RPC_URL` is unreachable or rate-limited.

**Fix**: Check the endpoint URL and ensure your network allows outbound HTTPS. Consider using a different RPC provider.

### Webhooks not firing

**Cause**: Webhook URL is invalid or the remote endpoint is unreachable.

**Fix**: Verify webhook URLs in `.env`. Use a service like [Webhook.cool](https://webhook.cool/) to test locally. Check server logs for dispatcher errors.

### "ENABLE_PAUSE_DRILL" keeps triggering pause alerts

**Cause**: Pause drill is enabled and cycling the pause state.

**Fix**: Set `ENABLE_PAUSE_DRILL=false` in `.env` unless you intentionally want to test pause behavior.

## Architecture Deep Dive

### Data Flow

```
Stellar RPC
     ↓
MetricsCollector (fetch state)
     ↓
VaultMonitor (orchestrate)
     ↓
AlertEngine (evaluate thresholds)
     ↓
AlertDispatcher (send webhooks)
     ↓
Slack / Discord / Telegram
```

### Configuration Loading

Configuration is loaded at startup via `loadMonitoringConfig()` and `loadAlertThresholds()`. Both read from `.env` and apply sensible defaults where values are omitted.

### Polling Loop

The monitor runs a polling loop every `POLL_INTERVAL_SECONDS`:

1. Fetch vault metrics from Stellar RPC
2. Evaluate metrics against thresholds
3. For each triggered alert, dispatch to webhooks
4. Log results and update internal state
5. Sleep until next poll

## Performance & Limitations

- **Stellar RPC Rate Limits**: Most public endpoints allow 100–1000 requests per minute. With a 30-second poll interval, the monitor makes ~2 requests per minute, well within limits.
- **Webhook Delivery**: External webhook delivery is non-blocking; failed deliveries are retried asynchronously.
- **State Tracking**: The monitor maintains in-memory state for anomaly detection (e.g., historical withdrawal averages). State is **not persisted** across restarts.

## Contributing

See [CONTRIBUTING.md](../../CONTRIBUTING.md) for guidelines on submitting issues and pull requests.

## License

MIT. See [LICENSE](../../LICENSE) for details.

## References

- [Stellar Documentation](https://developers.stellar.org/)
- [Soroban Documentation](https://soroban.stellar.org/docs)
- [NeuroWealth Architecture](../../ARCHITECTURE.md)
