# syntax=docker/dockerfile:1
# NeuroWealth frontend (Next.js 15) production image.
#
# Build (from the frontend/ directory or repo root — the Dockerfile only
# needs this directory as context):
#   docker build -f frontend/Dockerfile frontend \
#     --build-arg NEXT_PUBLIC_SOROBAN_RPC_URL=https://soroban-testnet.stellar.org \
#     --build-arg NEXT_PUBLIC_SOROBAN_NETWORK_PASSPHRASE="Test SDF Network ; September 2015" \
#     --build-arg NEXT_PUBLIC_VAULT_CONTRACT_ID=<C...>
#
# NEXT_PUBLIC_* values are inlined into the browser bundle at build time,
# so they MUST be passed as build args; they are not secrets and cannot be
# changed at runtime. See .env.example for the full list.

FROM node:20-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node:20-alpine AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .

# Required by next.config.js — the build fails without them.
ARG NEXT_PUBLIC_SOROBAN_RPC_URL
ARG NEXT_PUBLIC_SOROBAN_NETWORK_PASSPHRASE
ARG NEXT_PUBLIC_VAULT_CONTRACT_ID
# Optional NEXT_PUBLIC_* vars (see .env.example).
ARG NEXT_PUBLIC_SUPABASE_URL=""
ARG NEXT_PUBLIC_SUPABASE_ANON_KEY=""
ARG NEXT_PUBLIC_WS_URL=""
ARG NEXT_PUBLIC_OBSERVABILITY_URL=""
ARG NEXT_PUBLIC_DEBUG_ERRORS="false"
ARG NEXT_PUBLIC_USE_MOCKS="false"
ARG NEXT_PUBLIC_E2E_TESTS="false"

ENV NEXT_PUBLIC_SOROBAN_RPC_URL=$NEXT_PUBLIC_SOROBAN_RPC_URL \
    NEXT_PUBLIC_SOROBAN_NETWORK_PASSPHRASE=$NEXT_PUBLIC_SOROBAN_NETWORK_PASSPHRASE \
    NEXT_PUBLIC_VAULT_CONTRACT_ID=$NEXT_PUBLIC_VAULT_CONTRACT_ID \
    NEXT_PUBLIC_SUPABASE_URL=$NEXT_PUBLIC_SUPABASE_URL \
    NEXT_PUBLIC_SUPABASE_ANON_KEY=$NEXT_PUBLIC_SUPABASE_ANON_KEY \
    NEXT_PUBLIC_WS_URL=$NEXT_PUBLIC_WS_URL \
    NEXT_PUBLIC_OBSERVABILITY_URL=$NEXT_PUBLIC_OBSERVABILITY_URL \
    NEXT_PUBLIC_DEBUG_ERRORS=$NEXT_PUBLIC_DEBUG_ERRORS \
    NEXT_PUBLIC_USE_MOCKS=$NEXT_PUBLIC_USE_MOCKS \
    NEXT_PUBLIC_E2E_TESTS=$NEXT_PUBLIC_E2E_TESTS \
    NEXT_OUTPUT_STANDALONE=true \
    NEXT_TELEMETRY_DISABLED=1

RUN npm run build
# The standalone trace does not include an empty public/ dir; create it so
# the COPY below always succeeds (populate it if the app ever ships static
# assets — they must exist at build time to be copied).
RUN mkdir -p public

FROM node:20-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0

RUN addgroup --system --gid 1001 nodejs \
    && adduser --system --uid 1001 nextjs

# .next/standalone contains server.js plus a minimal traced node_modules.
COPY --from=build --chown=nextjs:nodejs /app/.next/standalone ./
# Static assets and public files are not part of the standalone trace.
COPY --from=build --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=build --chown=nextjs:nodejs /app/public ./public

USER nextjs
EXPOSE 3000

# server.js is emitted at the root of .next/standalone for this app
# (frontend is not part of the root npm workspaces, so no extra path
# nesting is expected).
CMD ["node", "server.js"]
