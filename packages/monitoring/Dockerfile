# Build context must be the repository root so the file:../vault-client
# dependency can be resolved (see docker-compose.yml `build.context`).
FROM node:20-alpine AS vault-client-build

WORKDIR /vault-client
COPY packages/vault-client/package*.json ./
RUN npm ci
COPY packages/vault-client/ ./
RUN npm run build

FROM node:20-alpine

WORKDIR /app

# vault-client is consumed via a file:../vault-client dependency, so it must
# live at /vault-client (i.e. /app/../vault-client) with a built dist/.
COPY --from=vault-client-build /vault-client /vault-client

# Install all dependencies (dev deps are required for `tsc`), then prune them
# after the build so the runtime image stays lean.
COPY packages/monitoring/package*.json ./
RUN npm ci

# Copy source
COPY packages/monitoring/src ./src
COPY packages/monitoring/tsconfig.json ./
RUN npm run build && npm prune --omit=dev

EXPOSE 3000

# Health check (served by src/run.ts on PORT, default 3000)
HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 \
  CMD node -e "require('http').get('http://localhost:' + (process.env.PORT || 3000) + '/health', (r) => {if (r.statusCode !== 200) throw new Error(r.statusCode)})"

# Run monitoring (src/run.ts: polling loop + HTTP server + graceful shutdown)
CMD ["npm", "start"]
