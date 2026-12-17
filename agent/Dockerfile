FROM node:20-alpine AS builder

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build

FROM node:20-alpine AS runner

WORKDIR /app

RUN apk add --no-cache wget \
  && addgroup -S -g 1001 nodejs \
  && adduser -S -u 1001 -G nodejs agent

COPY --chown=agent:nodejs package*.json ./
RUN npm ci --only=production \
  && chown -R agent:nodejs /app

COPY --from=builder --chown=agent:nodejs /app/dist ./dist

USER agent

EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://localhost:3001/health || exit 1

CMD ["node", "dist/index.js"]
