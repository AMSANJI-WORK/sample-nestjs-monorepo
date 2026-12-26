import type { OrderCreated } from '@sample/contracts';
import type { Pool, PoolClient } from 'pg';
import { handler, maxFailures, receiptKey, type Ticket } from './policy';

export async function initialize(pool: Pool): Promise<void> {
  const client = await pool.connect();
  try {
    await transaction(client, async () => {
      // Concurrent worker processes may boot together on an empty database.
      await client.query("SELECT pg_advisory_xact_lock(hashtext('notification-tables-v1'))");
      await client.query(`
        CREATE TABLE IF NOT EXISTS notification_deliveries (
          tenant_id text NOT NULL, event_id text NOT NULL, handler text NOT NULL,
          attempts integer NOT NULL DEFAULT 0, failures integer NOT NULL DEFAULT 0,
          state text NOT NULL CHECK(state IN ('active','delivered','dead','quarantined')),
          PRIMARY KEY (tenant_id, event_id, handler)
        );
        CREATE TABLE IF NOT EXISTS notification_receipts (
          receipt_key text PRIMARY KEY, tenant_id text NOT NULL, event_id text NOT NULL,
          handler text NOT NULL, order_id text NOT NULL, received_at timestamptz NOT NULL DEFAULT now(),
          UNIQUE (tenant_id,event_id,handler)
        )`);
    });
  } finally {
    client.release();
  }
}

async function transaction<T>(client: PoolClient, run: () => Promise<T>): Promise<T> {
  await client.query('BEGIN');
  try {
    const result = await run();
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

export async function seed(pool: Pool, event: OrderCreated): Promise<boolean> {
  const result = await pool.query(
    'INSERT INTO outbox(tenant_id,event_id,payload) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING',
    [event.tenantId, event.eventId, event],
  );
  return result.rowCount === 1;
}

// A committed lease is recoverable even if the relay dies before enqueueing.
export async function claim(pool: Pool, leaseMs: number): Promise<Ticket | undefined> {
  const result = await pool.query<Ticket>(
    `
    WITH candidate AS (
      SELECT o.tenant_id, o.event_id FROM outbox o
      WHERE o.published_at IS NULL AND (o.leased_until IS NULL OR o.leased_until <= now())
        AND NOT EXISTS (
          SELECT 1 FROM notification_deliveries d
          WHERE d.tenant_id=o.tenant_id AND d.event_id=o.event_id
            AND d.handler=$1 AND d.state IN ('dead','quarantined')
        )
      ORDER BY o.created_at, o.tenant_id, o.event_id
      LIMIT 1 FOR UPDATE OF o SKIP LOCKED
    )
    UPDATE outbox o SET lease_token=gen_random_uuid(),
      leased_until=clock_timestamp()+$2::int * interval '1 millisecond'
    FROM candidate c WHERE (o.tenant_id,o.event_id)=(c.tenant_id,c.event_id)
    RETURNING o.tenant_id AS tenant, o.event_id AS event, o.lease_token AS token`,
    [handler, leaseMs],
  );
  return result.rows[0];
}

async function withTicket<T>(
  pool: Pool,
  ticket: Ticket,
  run: (client: PoolClient, payload: unknown) => Promise<T>,
): Promise<T | undefined> {
  const client = await pool.connect();
  try {
    return await transaction(client, async () => {
      const { rows } = await client.query<{ payload: unknown }>(
        `SELECT payload FROM outbox WHERE tenant_id=$1 AND event_id=$2
         AND lease_token=$3 AND published_at IS NULL AND leased_until>clock_timestamp() FOR UPDATE`,
        [ticket.tenant, ticket.event, ticket.token],
      );
      return rows[0] ? run(client, rows[0].payload) : undefined;
    });
  } finally {
    client.release();
  }
}

export function beginAttempt(pool: Pool, ticket: Ticket) {
  return withTicket(pool, ticket, async (client, payload) => {
    const { rows } = await client.query<{ attempts: number }>(
      `INSERT INTO notification_deliveries(tenant_id,event_id,handler,state,attempts)
       VALUES ($1,$2,$3,'active',1) ON CONFLICT(tenant_id,event_id,handler)
       DO UPDATE SET attempts=notification_deliveries.attempts+1 RETURNING attempts`,
      [ticket.tenant, ticket.event, handler],
    );
    return { payload, attempt: rows[0]!.attempts };
  });
}

// Model an external idempotent API. This write intentionally commits on its own.
export async function recordReceipt(pool: Pool, event: OrderCreated): Promise<void> {
  await pool.query(
    `INSERT INTO notification_receipts(receipt_key,tenant_id,event_id,handler,order_id)
     VALUES ($1,$2,$3,$4,$5) ON CONFLICT(receipt_key) DO NOTHING`,
    [receiptKey(event), event.tenantId, event.eventId, handler, event.orderId],
  );
}

export function settle(
  pool: Pool,
  ticket: Ticket,
  outcome: 'delivered' | 'quarantined' | 'retry',
  retryMs: number,
) {
  return withTicket(pool, ticket, async (client) => {
    const { rows } = await client.query<{ state: string }>(
      `UPDATE notification_deliveries SET
         failures=failures+CASE WHEN $4='retry' THEN 1 ELSE 0 END,
         state=CASE WHEN $4<>'retry' THEN $4 WHEN failures+1 >= $5 THEN 'dead' ELSE 'active' END
       WHERE tenant_id=$1 AND event_id=$2 AND handler=$3 RETURNING state`,
      [ticket.tenant, ticket.event, handler, outcome, maxFailures],
    );
    const state = rows[0]!.state;
    await client.query(
      `UPDATE outbox SET lease_token=NULL,
        published_at=CASE WHEN $3='delivered' THEN now() END,
        leased_until=CASE WHEN $3='active' THEN now()+$4::int * interval '1 millisecond' END
       WHERE tenant_id=$1 AND event_id=$2`,
      [ticket.tenant, ticket.event, state, retryMs],
    );
    return state;
  });
}

export async function replay(pool: Pool, tenant: string, event: string): Promise<boolean> {
  const result = await pool.query(
    `UPDATE notification_deliveries SET state='active', failures=0
     WHERE tenant_id=$1 AND event_id=$2 AND handler=$3 AND state='dead'`,
    [tenant, event, handler],
  );
  return result.rowCount === 1;
}

export async function report(pool: Pool) {
  const { rows } = await pool.query<{
    backlog: number;
    attempts: number;
    dead: number;
    quarantined: number;
    receipts: number;
  }>(
    `SELECT count(*) FILTER (WHERE o.published_at IS NULL AND coalesce(d.state,'active') NOT IN ('dead','quarantined'))::int AS backlog,
      coalesce(sum(d.attempts),0)::int AS attempts,
      count(*) FILTER (WHERE d.state='dead')::int AS dead,
      count(*) FILTER (WHERE d.state='quarantined')::int AS quarantined,
      (SELECT count(*)::int FROM notification_receipts WHERE handler=$1) AS receipts
     FROM outbox o LEFT JOIN notification_deliveries d
       ON d.tenant_id=o.tenant_id AND d.event_id=o.event_id AND d.handler=$1`,
    [handler],
  );
  const exceptions = await pool.query<{
    tenant_id: string;
    event_id: string;
    state: string;
    attempts: number;
    failures: number;
  }>(
    `SELECT tenant_id,event_id,state,attempts,failures FROM notification_deliveries
     WHERE handler=$1 AND state IN ('dead','quarantined') ORDER BY tenant_id,event_id LIMIT 50`,
    [handler],
  );
  const counts = rows[0];
  if (!counts) throw new Error('Missing notification counts');
  return { ...counts, exceptions: exceptions.rows };
}
