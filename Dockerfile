# syntax=docker/dockerfile:1

# CryptoPay — self-custodial crypto payment gateway.
#
# Multi-stage build:
#   deps    -> install npm dependencies once
#   builder -> generate the Postgres Prisma client, run `next build`
#              (also reused at runtime for the chain-watcher worker, which needs
#               tsx + the source tree)
#   runner  -> minimal image that only contains the standalone Next server
#
# Build/run are driven by docker-compose.yml (see DEPLOY.md).

########################
# 1. deps
########################
FROM node:22-alpine AS deps
WORKDIR /app
# openssl is required by Prisma's query engine; libc6-compat helps native modules.
RUN apk add --no-cache libc6-compat openssl
COPY package.json package-lock.json ./
# Copy the schema so any postinstall/generate step can see it.
COPY prisma ./prisma
RUN npm ci

########################
# 2. builder
########################
FROM node:22-alpine AS builder
WORKDIR /app
RUN apk add --no-cache libc6-compat openssl
COPY --from=deps /app/node_modules ./node_modules
COPY . .

ENV NEXT_TELEMETRY_DISABLED=1
# Satisfy any build-time env reads. These values are never used at runtime — the
# runner image gets the real values from compose / the environment.
ENV DATABASE_URL="postgresql://build:build@localhost:5432/build" \
    APP_URL="https://example.workers.dev" \
    APP_SECRET="build-only-placeholder-0123456789abcdef0123456789abcdef" \
    WALLET_MNEMONIC="abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about" \
    NETWORK="mainnet"
# Production talks to Postgres, so generate that client and build the standalone
# server bundle. (scripts/postgres-schema.mjs derives the Postgres schema from
# the SQLite one.) Use the documented `--stack-size` flag: the project's type
# check intermittently overflows the default V8 stack without it.
RUN node scripts/postgres-schema.mjs \
 && npx prisma generate --schema prisma/schema.postgres.prisma \
 && node --stack-size=8192 ./node_modules/next/dist/bin/next build

########################
# 3. runner
########################
FROM node:22-alpine AS runner
WORKDIR /app
RUN apk add --no-cache libc6-compat openssl \
 && addgroup --system --gid 1001 nodejs \
 && adduser --system --uid 1001 nextjs

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0

# Standalone server (includes the traced node_modules + Prisma engine).
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
# Assets Next does not trace automatically.
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/public ./public

USER nextjs
EXPOSE 3000

# Liveness probe (the app also exposes /api/health for orchestrators).
CMD ["node", "server.js"]
