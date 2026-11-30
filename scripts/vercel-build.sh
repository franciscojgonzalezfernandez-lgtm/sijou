#!/usr/bin/env sh
# Vercel build (F-002 CA-2, CA-5, CA-7; F-008). A failing step fails the deploy, so production
# never changes.
set -eu

# F-002 CA-2: every preview shares the Neon branch `preview` (PREVIEW_DATABASE_URL*); DATABASE_URL
# is production's and is never used on a preview.
if [ "${VERCEL_ENV:-}" = "preview" ]; then
  : "${PREVIEW_DATABASE_URL:?is required on previews}"
  DATABASE_URL="${PREVIEW_DATABASE_URL_UNPOOLED:-$PREVIEW_DATABASE_URL}"
  # On a preview the app reads PREVIEW_DATABASE_URL (src/env.ts): the build steps get the direct
  # URL there too. Functions at runtime keep the pooled one from Vercel's settings.
  PREVIEW_DATABASE_URL="$DATABASE_URL"
  export PREVIEW_DATABASE_URL
else
  # Migrations need a direct connection: PgBouncer (pooled URL) breaks advisory locks.
  DATABASE_URL="${DATABASE_URL_UNPOOLED:-$DATABASE_URL}"
fi
export DATABASE_URL

# Builds that share a database (previews) set it up one at a time.
pnpm exec tsx scripts/db-lock.ts sh scripts/db-setup.sh

pnpm next build
