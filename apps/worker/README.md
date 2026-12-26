# Notification worker

An order confirmation can reach its destination just before the consumer crashes. This demo makes that timing reproducible. It sends no email or network notification. A dedicated receipt table models an idempotent downstream service.

## Quick start

From the repository root, install the workspace, build it, start the local PostgreSQL and Redis services per the root README, then run `pnpm migrate`. The API does not need to be running. Use two terminals.

```bash
pnpm --filter @sample/worker start
```

```bash
pnpm --filter @sample/worker ops seed shop-a evt-001
pnpm --filter @sample/worker ops status
```

The first seed publishes a synthetic event to the outbox. Repeat it with the same IDs to see the uniqueness constraint. On a clean database, after processing, expect one attempt, one receipt and zero backlog. Using another tenant with the same event ID creates a separate notification.

## Recovery walkthrough

1. Stop other workers. Start one with `DEMO_SINK_OFFLINE=true pnpm --filter @sample/worker start`.
2. Run `pnpm --filter @sample/worker ops seed shop-a outage-1` in a second shell.
3. After three tries, `pnpm --filter @sample/worker ops status` shows the event in the dead list. The one-second retry delay is fixed to keep this exercise repeatable.
4. Stop the offline process and restart it normally. Run `ALLOW_LOCAL_REPLAY=true pnpm --filter @sample/worker ops replay shop-a outage-1`. Replaying an already delivered or quarantined event fails.
5. Check status again. Expect one additional receipt, four total attempts for this event and an empty dead list.

Replay requires local shell and database privileges, explicit operator opt-in, and loopback database and Redis URLs. This is a local demonstration with no production access-control system. Status includes up to 50 exception identities. Never expose the command to untrusted callers. To return to a clean demo, stop all processes and use the repository's `pnpm reset` on disposable local data only.

## Code tour

- [Claim and settle](src/store.ts) uses short SQL transactions and checks the lease token before accepting a result. The application bootstrap creates the worker-owned tables. The API migration owns the outbox.
- [Delivery](src/runner.ts) moves a small ticket through BullMQ. The consumer reads the trusted event from PostgreSQL, validates it and calls the mock sink.
- [Policy](src/policy.ts) binds the validated payload to the outbox identity and generates a stable receipt key. Unsupported versions remain quarantined.

```mermaid
flowchart TD
  A[API or seed] --> B[PostgreSQL outbox]
  B --> C[Lease relay]
  C --> D[BullMQ ticket]
  D --> E[Consumer]
  E --> F[Receipt sink]
  E --> G[Delivery ledger]
  G --> B
```

## Verification

Run `pnpm --filter @sample/worker test` and `pnpm --filter @sample/worker test:e2e`. Integration tests require create-schema privileges in the demo database and isolated temporary Redis queues. They create random namespaces and remove them on completion.

| Scenario                                           | Evidence                                                                                                                                                              |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Two consumers, ten redeliveries and another tenant | [S5.1](test/delivery.integration.ts) verifies 12 attempts and two receipts                                                                                            |
| Abrupt process exit before acknowledgement         | [S5.2](test/delivery.integration.ts) starts [a child](test/crash-child.ts) that exits with code 83 after committing a receipt. A replacement claims the expired lease |
| Retry exhaustion, recovery and invalid event       | [S5.3](test/delivery.integration.ts) verifies one replay and separate quarantine                                                                                      |
| Stale acknowledgement                              | [Lease fencing](test/delivery.integration.ts) proves an older owner cannot overwrite a later result                                                                   |
| Identity and replay rules                          | [Policy tests](test/policy.unit.ts) cover malformed payloads, ambiguous identifiers and local-only replay                                                             |

See [the delivery decision](docs/adr/001-delivery.md) for guarantees and limits. Licensing follows the repository root.
