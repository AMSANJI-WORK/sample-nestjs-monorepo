# 001 · Keep delivery state in PostgreSQL

**Status** Accepted for the single notification handler.

The API commits stock, order and outbox together. Redis and the destination cannot join that transaction. Marking the outbox complete at enqueue time could lose work if a queued job disappears. Keeping a transaction open during delivery would tie connection use to destination latency.

The relay claims one row via SKIP LOCKED, records a UUID token and a 30-second lease, then publishes this ticket to BullMQ. The consumer uses the token to guard both attempt registration and acknowledgement. If it disappears at any stage the lease expires. A late response cannot settle a newer token. PostgreSQL owns retry scheduling. Three explicit sink failures create a dead letter. Infrastructure crashes consume attempts without exhausting the transient failure allowance.

The sink commits independently. Its unique key encodes tenant, event and handler. Repeated sends can therefore yield a single visible receipt. Without sink deduplication a crash between send and acknowledgement could result in duplicate notifications. Delivery is at least once. No downstream side effect can be assumed exactly once.

The fixed lease assumes normal queue and sink latency below 30 seconds. An overloaded deployment would need backpressure, renewal, monitoring for repeated lease expiry and retention limits. The sample has one outbox acknowledgement per event. Before adding independent destinations, move leases and completion state to a per-handler table. To replace the queue, drain workers, let outstanding leases lapse and start a relay using the same stable receipt keys.
