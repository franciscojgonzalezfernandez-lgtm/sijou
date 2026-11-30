#!/usr/bin/env sh
# Database steps of the Vercel build, run under the setup lock (scripts/db-lock.ts).
set -eu

pnpm payload migrate

# Test admin and sample data only on previews (F-002 CA-7).
if [ "${VERCEL_ENV:-}" = "preview" ]; then
  pnpm seed
fi

# F-008: the demo catalogue while DEMO_DATA=on; in production, switching it off removes it.
if [ "${DEMO_DATA:-}" = "on" ]; then
  pnpm demo
elif [ "${VERCEL_ENV:-}" = "production" ]; then
  pnpm demo --remove
fi
