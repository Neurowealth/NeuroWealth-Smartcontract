# Build context must be the repository root so the local file:../vault-client
# dependency can be resolved (see packages/monitoring/docker-compose.yml).

# Stage 1: Build @neurowealth/vault-client and prune its devDependencies
FROM node:20-alpine AS vault-client-builder

WORKDIR /vault-client
COPY packages/vault-client/package.json packages/vault-client/package-lock.json ./
RUN npm ci
COPY packages/vault-client/tsconfig.json ./
COPY packages/vault-client/src ./src
RUN npm run build && npm prune --omit=dev

# Stage 2: Install full monitoring dependencies, compile TypeScript, and prune devDependencies
FROM node:20-alpine AS builder

WORKDIR /app

# vault-client is linked via file:../vault-client (resolved at /vault-client)
COPY --from=vault-client-builder /vault-client/package.json /vault-client/package.json
COPY --from=vault-client-builder /vault-client/dist /vault-client/dist
COPY --from=vault-client-builder /vault-client/node_modules /vault-client/node_modules

COPY packages/monitoring/package.json packages/monitoring/package-lock.json ./
RUN npm ci

COPY packages/monitoring/tsconfig.json ./
COPY packages/monitoring/src ./src
RUN npm run build && npm prune --omit=dev

# Stage 3: Minimal production runtime with built JS and prod dependencies only
FROM node:20-alpine AS runner

WORKDIR /app
ENV NODE_ENV=production

# Prepare non-root ownership for /app and the mounted /app/logs volume
RUN mkdir -p /app/logs && chown -R node:node /app

# Local @neurowealth/vault-client runtime files (built dist + prod deps only)
COPY --from=vault-client-builder --chown=node:node /vault-client/package.json /vault-client/package.json
COPY --from=vault-client-builder --chown=node:node /vault-client/dist /vault-client/dist
COPY --from=vault-client-builder --chown=node:node /vault-client/node_modules /vault-client/node_modules

# Monitoring runtime artifacts (manifest, pruned prod node_modules, and compiled dist only)
COPY --from=builder --chown=node:node /app/package.json ./package.json
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/dist ./dist

USER node
EXPOSE 3000

# Health check (served by dist/run.js on PORT, default 3000)
EXPOSE 3000

# Health check (served by src/run.ts on PORT, default 3000)
HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 \
  CMD node -e "require('http').get('http://localhost:' + (process.env.PORT || 3000) + '/health', (r) => {if (r.statusCode !== 200) throw new Error(r.statusCode)})"

# Run compiled entrypoint directly so SIGINT/SIGTERM reach Node as PID 1
CMD ["node", "dist/run.js"]
