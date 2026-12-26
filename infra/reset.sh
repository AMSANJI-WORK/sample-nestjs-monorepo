#!/usr/bin/env bash
# Explicitly discard the local lab volumes. Never issue destructive SQL to a supplied URL.
set -euo pipefail
if [[ -n "${DATABASE_URL:-}" || -n "${REDIS_URL:-}" || -n "${COMPOSE_PROJECT_NAME:-}" ]]; then
 echo "Reset is for the default Docker lab only. Unset custom service URLs and project name." >&2
 exit 1
fi
docker compose --profile full down --volumes
docker compose up --wait db cache
pnpm --filter @sample/contracts build
pnpm --filter @sample/api build
pnpm migrate
