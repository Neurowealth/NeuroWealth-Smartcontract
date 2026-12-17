# Stage 1: Install dependencies, compile TypeScript, and prune devDependencies.
# All dependency installation happens once here; the runtime stage copies only
# the pruned production node_modules and compiled dist without reinstalling.
FROM node:20-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

# Stage 2: Minimal non-root production runtime with pruned prod deps and built JS
FROM node:20-alpine AS runner

WORKDIR /app
ENV NODE_ENV=production

# Install wget for container healthchecks and create a dedicated non-root user
RUN apk add --no-cache wget \
  && addgroup -S -g 1001 nodejs \
  && adduser -S -u 1001 -G nodejs agent \
  && chown agent:nodejs /app

# Copy only runtime artifacts from the pruned builder stage with non-root ownership
COPY --from=builder --chown=agent:nodejs /app/package.json ./package.json
COPY --from=builder --chown=agent:nodejs /app/node_modules ./node_modules
COPY --from=builder --chown=agent:nodejs /app/dist ./dist

USER agent

EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://localhost:3001/health || exit 1

CMD ["node", "dist/index.js"]
