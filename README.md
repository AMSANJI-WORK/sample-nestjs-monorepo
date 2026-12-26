# Fulfilment Lab

A NestJS modular monolith, a BullMQ worker and a standalone Fastify payment simulator. Submit the same synthetic order twice and follow its notification into PostgreSQL.

Local smoke run with two requests sharing an idempotency key

```json
{
  "id": "a490f45c-57a2-4d12-9031-cc261a7b47cf",
  "submissions": 2,
  "receipts": 1,
  "stockRestored": true
}
```

## Run locally

Use Node 24, pnpm 10.26.2 and Docker Compose. Use disposable databases only. Start from the workspace root with default loopback settings.

```sh
pnpm install --frozen-lockfile
docker compose up --wait db cache
pnpm dev
```

Open [API docs](http://127.0.0.1:3201/docs). In a second terminal run `pnpm smoke`. The script sends two POST requests, checks the shared order ID, waits for a single receipt and cancels the order. The API integration test verifies the final stock count. The simulator listens on port 3202. It models payments independently of the order flow.

## Try a failure

Using the demo bearer token `alice-demo`, POST to `/orders` with an Idempotency-Key and the JSON body `{"sku":"A1","quantity":1}`. Repeat with the same key and quantity 2 to trigger a conflict. For a crash after a successful delivery see the [worker walkthrough](apps/worker/README.md). For duplicate callbacks see the [provider walkthrough](apps/provider-simulator/README.md).

## Code tour

- [Order service](apps/api/src/modules/orders/orders.service.ts) commits inventory and the outbox event together.
- [Worker persistence](apps/worker/src/store.ts) handles leases and durable receipts for retryable delivery.
- [Simulator](apps/provider-simulator/src/server.ts) hosts a local API and callback scenarios. The client lives in [packages/provider-client](packages/provider-client).

See the [consistency decision](docs/adr/001-order-consistency.md) for guarantees and limits. Queue retries are expected. The unique receipt protects this local sink.

## Verify and reset

Stop application processes and keep the disposable database and cache running. Run `pnpm check` for formatting, lint, types, unit tests, build and integration suites. Run `bash infra/rehearse.sh` to migrate, boot the built services and replay the smoke flow. Tests exercise concurrent writers, duplicate delivery, tenant isolation and transaction rollback.

`pnpm reset` destroys the default Compose lab volumes, recreates the data services and runs migrations. Use it only to discard the local lab. Demo tokens, local callback fixtures and test credentials are unsuitable for deployment. No open-source license has been assigned.
