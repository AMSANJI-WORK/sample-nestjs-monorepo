# 001 · Commit stock, order and notification intent together

**Status** Accepted for the lab.

## Constraint

Two buyers can race for a single item while either client retries a lost response. A process may terminate immediately after a database commit. Sending a notification before commit risks announcing a rolled-back order. Publishing to Redis after commit leaves a crash window.

## Decision

Use one PostgreSQL transaction at READ COMMITTED. Take a transaction-scoped lock on the tenant and client key, compare existing request fields, then issue a conditional stock decrement. Competing decrements re-evaluate the stock predicate after a lock wait. The database enforces a nonnegative stock count and unique tenant/key pair. A collision of the advisory lock hashes adds contention without merging records.

The transaction stores an immutable event beside the order. The worker claims it with an expiring lease and puts a ticket on BullMQ. A retry can occur after the sink accepted the first attempt. The sink persists a unique receipt keyed by tenant, event and handler. The mock provider uses a separate ledger. Its payment events never change order stock.

## Consequences

The API can acknowledge orders during a Redis interruption. A paused relay increases outbox age and users may receive confirmation late. Inspect the worker status and exercise its recovery demo. Duplicate delivery remains possible for external sinks without idempotency support. The event describes the original order creation even after cancellation. A production workflow would need cancellation events, retention limits, metrics and a reconciliation job.

## Reversal

Disable new orders, let workers settle pending tickets, export outstanding identities and replay them through a replacement relay with the same receipt keys. Keep the existing unique keys during migration. A schema rollback destroys fixture data and is confined to disposable test schemas. Image rollback retains the same compatible database schema.
