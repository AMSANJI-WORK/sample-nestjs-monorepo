# Payment timeout lab

Watch a client recover from a timeout after the server commits a payment intent. A second delivery of the success callback and a late pending callback leave one settled payment. Every request stays on the loopback interface. This fixture uses synthetic order data and never connects to a payment network.

## Run the experiment

From the workspace root with Node 24 and pnpm 10 installed, run the following. The demo uses an ephemeral port, a fresh signing key and a new in-memory SQLite database on every run. Repeating the command resets the experiment.

```sh
pnpm install --frozen-lockfile
pnpm --filter @sample/provider-client build
pnpm --filter @sample/provider-simulator demo
```

Expected output after the build:

```text
Recovered the accepted intent after the simulated timeout.
Settled once. Replayed and late events preserved the terminal status.
```

## Decision and failure trace

| Step | Event                                | Expected behavior                                                                                 |
| ---- | ------------------------------------ | ------------------------------------------------------------------------------------------------- |
| 1    | POST /intents                        | Store one pending intent for the tenant and stable key, then delay the response by 1.5 seconds.   |
| 2    | The demo client times out at 550 ms  | Query the same tenant and key before trying a new write. The original intent already exists.      |
| 3    | POST /webhooks with a signed success | Verify the raw payload, time window and checkout details. Save receipt and transition atomically. |
| 4    | Replay the same event                | Acknowledge the duplicate without changing the state.                                             |
| 5    | A different event says pending       | Record delivery. A terminal state cannot move back to pending.                                    |

The [driver](src/demo.ts) uses the [typed client](../../packages/provider-client/src/client.ts) against the [Fastify service](src/server.ts). The [receipt ledger](../../packages/provider-client/src/ledger.ts) handles callbacks. It is intentionally separate from order fulfillment. Creating an order does not indicate payment.

## Explore the wire format

```sh
PROVIDER_DB=:memory: PROVIDER_FAULT=delay pnpm --filter @sample/provider-simulator dev
```

From another shell, run:

```sh
curl -s http://127.0.0.1:3202/openapi.json
curl -s -H 'content-type: application/json' \
  -d '{"key":"checkout-1","tenantId":"shop-a","orderId":"ord-001","amountMinor":2450,"currency":"USD"}' \
  http://127.0.0.1:3202/intents
curl -s http://127.0.0.1:3202/intents/shop-a/checkout-1
```

Set PROVIDER_FAULT to delay, limit or malformed to affect the first valid POST. Omit it for normal operation. For persistent experiments, omit PROVIDER_DB to use sandbox.sqlite in the app directory. Restart with a fresh file path for a clean ledger. Stop with Ctrl+C. The unauthenticated simulator must stay local.

The webhook receiver checks the exact request bytes with Node's HMAC implementation and a five-minute timestamp window. Only local test keys belong here. The standalone server uses a random key at startup unless PROVIDER_SECRET supplies a test value of at least 32 characters. The [fixture helper](src/fixture.ts) demonstrates the synthetic callback headers. No request bodies or secrets go to application logs.

## Verify

```sh
pnpm --filter @sample/provider-client test
pnpm --filter @sample/provider-simulator test
```

- [Client tests](../../packages/provider-client/src/client.spec.ts) exercise a shared three-call budget, jitter, both Retry-After formats, malformed payloads and non-retriable errors. Cooldowns over five seconds defer the operation to the caller.
- [Service tests](src/server.spec.ts) use real loopback requests, injected callbacks and a fixed clock. A file-backed database is reopened to test deduplication after restart. Tests also cover identity, amount, currency, stale signatures and conflicting event IDs.

## ADR · local receipt storage

A file-backed SQLite transaction makes crash recovery testable without running infrastructure. An in-memory Set would lose receipt IDs after restart. This design serializes writes and shares the fixture ledger between provider and callback receiver for inspection. A multi-instance deployment would need a separate service boundary, shared durable storage and reconciliation for conflicting terminal states. Replace the ledger at the server boundary while retaining the callback contract and the restart test.
