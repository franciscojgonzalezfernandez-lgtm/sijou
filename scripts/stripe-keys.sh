#!/usr/bin/env sh
# Stores the shop's Stripe keys where each environment reads them (F-032, docs/payments.md).
# You type the keys; they are never shown, logged or written to the repository.
#
#   sh scripts/stripe-keys.sh test   sandbox keys → .env.local, GitHub Actions and Vercel
#                                    (Production and Preview)
#   sh scripts/stripe-keys.sh live   live keys → Vercel Production only (launch, F-072)
#
# Needs: gh and vercel signed in. Run it from the repository (any worktree).
set -eu

MODE="${1:-}"
case "$MODE" in
  test | live) ;;
  *)
    echo "Usage: sh scripts/stripe-keys.sh test|live" >&2
    exit 2
    ;;
esac

# The main checkout holds .vercel/ (the project link) and the developer's .env.local.
MAIN="$(git worktree list --porcelain | sed -n '1s/^worktree //p')"
[ -f "$MAIN/.vercel/project.json" ] || {
  echo "No Vercel link in $MAIN: run 'vercel link' there first." >&2
  exit 1
}

ask() {
  printf '%s: ' "$1" >&2
  stty -echo
  IFS= read -r value
  stty echo
  printf '\n' >&2
  printf '%s' "$value"
}

SECRET="$(ask "Secret or restricted key (sk_${MODE}_… or rk_${MODE}_…)")"
PUBLISHABLE="$(ask "Publishable key (pk_${MODE}_…)")"

case "$SECRET" in
  sk_"$MODE"_* | rk_"$MODE"_*) ;;
  *)
    echo "That is not a $MODE secret or restricted key. Nothing was saved." >&2
    exit 1
    ;;
esac
case "$PUBLISHABLE" in
  pk_"$MODE"_*) ;;
  *)
    echo "That is not a $MODE publishable key. Nothing was saved." >&2
    exit 1
    ;;
esac

to_vercel() { # name value environment sensitive|plain
  if [ "$4" = sensitive ]; then kind=--sensitive; else kind=--no-sensitive; fi
  printf '%s' "$2" | vercel env add "$1" -e "$3" "$kind" --force --yes --cwd "$MAIN" >/dev/null
  echo "Vercel $3: $1 saved"
}

to_env_file() { # file name value
  [ -f "$1" ] || return 0
  tmp="$(mktemp)"
  grep -v "^$2=" "$1" >"$tmp" || true
  printf '%s=%s\n' "$2" "$3" >>"$tmp"
  cat "$tmp" >"$1"
  rm -f "$tmp"
  echo "$1: $2 saved"
}

to_vercel STRIPE_SECRET_KEY "$SECRET" production sensitive
to_vercel NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY "$PUBLISHABLE" production plain

if [ "$MODE" = test ]; then
  to_vercel STRIPE_SECRET_KEY "$SECRET" preview sensitive
  to_vercel NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY "$PUBLISHABLE" preview plain
  printf '%s' "$SECRET" | gh secret set STRIPE_SECRET_KEY
  printf '%s' "$PUBLISHABLE" | gh secret set NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY
  echo "GitHub Actions: both keys saved"
  for dir in "$MAIN" "$(git rev-parse --show-toplevel)"; do
    to_env_file "$dir/.env.local" STRIPE_SECRET_KEY "$SECRET"
    to_env_file "$dir/.env.local" NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY "$PUBLISHABLE"
  done
fi

echo "Done. Production reads the new keys on its next deployment."
