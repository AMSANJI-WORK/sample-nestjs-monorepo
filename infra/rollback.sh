#!/usr/bin/env bash
# Disposable local Compose project only. Two distinct image tags are required.
set -euo pipefail
export COMPOSE_PROJECT_NAME=fulfilment-rollback
stack(){ docker compose --profile full "$@"; }
trap 'stack down -v' EXIT
export LAB_TAG=baseline
stack build api
stack up -d --wait --no-build
baseline=$(docker image inspect fulfilment-lab:baseline --format '{{.Id}}')
id=$(node infra/smoke.mjs | node -pe 'JSON.parse(require("fs").readFileSync(0)).id')
# A candidate that exits before serving traffic must fail the health gate.
printf 'FROM fulfilment-lab:baseline\nENTRYPOINT ["node","-e","process.exit(1)"]\n' | docker build -t fulfilment-lab:broken -
if LAB_TAG=broken docker compose --profile full up -d --no-deps --wait --wait-timeout 15 --no-build api; then
 echo 'Unexpected success of deliberately broken candidate' >&2
 exit 1
fi
stack up -d --wait --no-build --no-deps api
test "$(docker inspect "$(stack ps -q api)" --format '{{.Image}}')" = "$baseline"
node -e 'fetch("http://127.0.0.1:3201/orders/"+process.argv[1],{headers:{authorization:"Bearer alice-demo"}}).then(r=>r.json()).then(b=>require("assert").equal(b.data.status,"cancelled"))' "$id"
echo "Restored $baseline and verified prior fixture $id"
