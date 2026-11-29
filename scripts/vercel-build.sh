#!/usr/bin/env sh
# Vercel build (F-002 CA-5, CA-7; F-008). A failing step fails the deploy, so production never changes.
set -eu

# Migrations need a direct connection: PgBouncer (pooled URL) breaks advisory locks.
DIRECT="${DATABASE_URL_UNPOOLED:-$DATABASE_URL}"
DATABASE_URL="$DIRECT" pnpm payload migrate

# Test data only on previews (each preview has its own Neon branch).
if [ "${VERCEL_ENV:-}" = "preview" ]; then
  DATABASE_URL="$DIRECT" pnpm seed
fi

# F-008: the demo catalogue while DEMO_DATA=on; in production, switching it off removes it.
if [ "${DEMO_DATA:-}" = "on" ]; then
  DATABASE_URL="$DIRECT" pnpm demo
elif [ "${VERCEL_ENV:-}" = "production" ]; then
  DATABASE_URL="$DIRECT" pnpm demo --remove
fi

pnpm next build
