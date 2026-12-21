# syntax=docker/dockerfile:1
# Multi-stage production image for the NeuroWealth WhatsApp Bot Handler.
#
# Build context must be the repository root so the local
# file:../packages/vault-client dependency can be built and resolved:
#   docker build -f whatsapp/Dockerfile -t neurowealth-whatsapp .

# Stage 1: Build @neurowealth/vault-client and prune devDependencies for runtime
FROM node:20-alpine AS vault-client-builder
WORKDIR /app/packages/vault-client

COPY packages/vault-client/package*.json ./
RUN npm ci

COPY packages/vault-client/tsconfig.json ./
COPY packages/vault-client/src ./src
RUN npm run build && npm prune --omit=dev

# Stage 2: Install WhatsApp dependencies, compile TypeScript, and prune devDeps
FROM node:20-alpine AS builder
WORKDIR /app/whatsapp

COPY --from=vault-client-builder /app/packages/vault-client /app/packages/vault-client

COPY whatsapp/package*.json ./
RUN npm ci

COPY whatsapp/tsconfig.json ./
COPY whatsapp/src ./src
RUN npm run build && rm -rf dist/__tests__ && npm prune --omit=dev

# Stage 3: Minimal non-root runtime image
FROM node:20-alpine AS runner
WORKDIR /app/whatsapp

ENV NODE_ENV=production \
    PORT=3000

RUN addgroup --system --gid 1001 nodejs \
    && adduser --system --uid 1001 whatsapp

COPY --from=vault-client-builder --chown=whatsapp:nodejs /app/packages/vault-client/package.json /app/packages/vault-client/package.json
COPY --from=vault-client-builder --chown=whatsapp:nodejs /app/packages/vault-client/dist /app/packages/vault-client/dist
COPY --from=vault-client-builder --chown=whatsapp:nodejs /app/packages/vault-client/node_modules /app/packages/vault-client/node_modules

COPY --from=builder --chown=whatsapp:nodejs /app/whatsapp/package.json ./package.json
COPY --from=builder --chown=whatsapp:nodejs /app/whatsapp/node_modules ./node_modules
COPY --from=builder --chown=whatsapp:nodejs /app/whatsapp/dist ./dist

USER whatsapp

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "require('http').get('http://127.0.0.1:' + (process.env.PORT || 3000) + '/health', (res) => { process.exit(res.statusCode === 200 ? 0 : 1); }).on('error', () => process.exit(1))"

CMD ["node", "dist/index.js"]
