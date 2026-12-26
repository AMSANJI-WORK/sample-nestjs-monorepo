#!/usr/bin/env bash
# Against an already running, disposable PostgreSQL and Redis only.
set -euo pipefail
pnpm migrate
node apps/api/dist/main.js &
api=$!
node apps/worker/dist/src/main.js &
worker=$!
PROVIDER_DB=:memory: node apps/provider-simulator/dist/main.js &
provider=$!
trap 'kill "$api" "$worker" "$provider" 2>/dev/null || true' EXIT
for i in {1..40}; do
  if curl -sf "http://127.0.0.1:${API_PORT:-3201}/health" >/dev/null && curl -sf "http://127.0.0.1:${PROVIDER_PORT:-3202}/health" >/dev/null; then
    break
  fi
  sleep .5
done
node infra/smoke.mjs
