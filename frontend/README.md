# NeuroWealth Frontend Dashboard

> **Canonical web app.** This is the only deployable NeuroWealth UI. Reusable
> components live in [`packages/vault-ui`](../packages/vault-ui) (a library, not
> a second app). See [docs/FRONTEND_PACKAGES.md](../docs/FRONTEND_PACKAGES.md).

Next.js 15 Web Application with Tailwind CSS, `@stellar/stellar-sdk`, `@stellar/freighter-api`, and Recharts portfolio analytics.

## Features
- **Next.js 15 App Router**: High-performance React 18 server and client components.
- **Tailwind CSS Design System**: Vibrant dark mode UI with glassmorphism panels, custom color tokens, and micro-interactions.
- **Freighter Wallet Integration**: Non-custodial wallet connection & transaction signing.
- **Vault Contract Integration**: Connects to Soroban vault smart contract getters (`get_balance`, `get_exchange_rate`, `get_user_strategy`).
- **Portfolio Analytics**: Interactive Recharts area chart for tracking portfolio growth and accrued yield.
- **Deposit & Withdraw Modal**: Previews share minting/burning rates with real-time exchange rates.
- **Transaction History**: Displays recent on-chain events with Stellar Explorer links.

## Setup & Running
```bash
npm install
cp .env.example .env.local   # then set NEXT_PUBLIC_VAULT_CONTRACT_ID
npm run dev
```

[`.env.example`](.env.example) documents every `NEXT_PUBLIC_*` variable the app
reads. `NEXT_PUBLIC_SOROBAN_RPC_URL`, `NEXT_PUBLIC_SOROBAN_NETWORK_PASSPHRASE`
and `NEXT_PUBLIC_VAULT_CONTRACT_ID` are required: the app refuses to start
without them. Everything else is optional. These values are inlined into the
browser bundle, so never put a secret in them.

Open [http://localhost:3000](http://localhost:3000) to view the application.

## Mock mode

The dashboard reads real data only: vault state from Soroban RPC, history from
Supabase (or Soroban RPC contract events when Supabase is not configured).
There are no silent fallbacks to hard-coded balances, APYs or transactions.

Mock data is served only when mock mode is explicitly enabled at build time:

| Variable | Effect |
| --- | --- |
| `NEXT_PUBLIC_USE_MOCKS=true` | Enables the in-browser test harness (`window.__NEUROWEALTH_E2E__`) instead of Freighter / Soroban RPC. |
| `NEXT_PUBLIC_E2E_TESTS=true` | Alias used by the Playwright suite (`playwright.config.ts`). |

Leave both unset (the default) for any real deployment.

## Pre-commit Hook

`frontend/.husky/pre-commit` is scoped to staged changes under `frontend/` (`git diff --cached --name-only -- frontend/`). Commits touching only other directories return early without running frontend `typecheck`, `lint`, or `test`.

## Docker

A multi-stage `Dockerfile` builds a slim production image using Next.js
`output: 'standalone'` (enabled for image builds via `NEXT_OUTPUT_STANDALONE`;
local `npm run build && npm start` is unaffected — `next start` does not
support standalone output). The runtime stage runs as the non-root `nextjs`
user and serves `server.js` on port 3000.

```bash
docker build -f frontend/Dockerfile frontend \
  --build-arg NEXT_PUBLIC_SOROBAN_RPC_URL=https://soroban-testnet.stellar.org \
  --build-arg NEXT_PUBLIC_SOROBAN_NETWORK_PASSPHRASE="Test SDF Network ; September 2015" \
  --build-arg NEXT_PUBLIC_VAULT_CONTRACT_ID=<C...>

docker run -p 3000:3000 neurowealth-frontend:latest
```

`NEXT_PUBLIC_*` variables are inlined into the browser bundle at **build**
time, so they must be passed as `--build-arg` (they are public config, not
secrets — see `.env.example`). The three required vars are
`NEXT_PUBLIC_SOROBAN_RPC_URL`, `NEXT_PUBLIC_SOROBAN_NETWORK_PASSPHRASE` and
`NEXT_PUBLIC_VAULT_CONTRACT_ID`; the build fails without them. Runtime env
vars cannot change the bundled values — rebuild the image instead.
