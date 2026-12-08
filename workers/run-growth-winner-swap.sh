#!/usr/bin/env bash
# Daily winner check (all accounts). Installed for the saytwist user's crontab:
#   10 8 * * * /home/saytwist/bin/saytwist-growth-winner-swap.sh >> /home/saytwist/logs/growth-winner-swap.log 2>&1
# No root needed. Idempotent (GrowthWinnerSwap ledger), never calls AI, and the
# Pinterest edit goes through the shared global Pinterest budget.
# Pass --dry-run to report without writing.
set -Eeuo pipefail
APP=/home/saytwist/htdocs/saytwist.com
NODE=/home/saytwist/.nvm/versions/node/v24.20.0/bin/node
cd "$APP"
echo "=== $(date -u +%FT%TZ) winner swap ==="
exec "$NODE" --env-file=.env.local node_modules/tsx/dist/cli.mjs workers/growth-winner-swap.ts "$@"
