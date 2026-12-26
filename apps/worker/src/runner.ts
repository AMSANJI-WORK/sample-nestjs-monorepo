import { Queue, Worker, type Job } from 'bullmq';
import type { Pool } from 'pg';
import type { OrderCreated } from '@sample/contracts';
import { parseEvent, redisOptions, type Ticket } from './policy';
import { beginAttempt, claim, recordReceipt, settle } from './store';

export interface DeliveryOptions {
  retryMs: number;
  sink?: (event: OrderCreated) => Promise<void>;
  afterSink?: () => void;
}

export async function deliver(pool: Pool, ticket: Ticket, options: DeliveryOptions) {
  const started = await beginAttempt(pool, ticket);
  if (!started) return 'stale';
  const event = parseEvent(ticket, started.payload);
  if (!event) return settle(pool, ticket, 'quarantined', 0);
  let outcome: 'delivered' | 'retry' = 'delivered';
  try {
    if (options.sink) await options.sink(event);
    else await recordReceipt(pool, event);
  } catch {
    outcome = 'retry';
  }
  if (outcome === 'delivered') options.afterSink?.();
  const state = await settle(pool, ticket, outcome, options.retryMs);
  console.info(
    JSON.stringify({
      correlationId: event.correlationId,
      attempt: started.attempt,
      state: state ?? 'stale',
    }),
  );
  return state;
}

export type RunnerOptions = DeliveryOptions & {
  queue: string;
  redisUrl: string;
  leaseMs: number;
};

export function createRunner(pool: Pool, options: RunnerOptions) {
  const connection = redisOptions(options.redisUrl);
  const queue = new Queue<Ticket>(options.queue, {
    connection: { ...connection, maxRetriesPerRequest: 1 },
  });
  const worker = new Worker<Ticket>(
    options.queue,
    (job: Job<Ticket>) => deliver(pool, job.data, options),
    { connection, concurrency: 4 },
  );
  queue.on('error', () => console.error('Relay connection interrupted'));
  worker.on('error', () => console.error('Worker connection interrupted'));
  worker.on('failed', () => console.error('Delivery interrupted. Pending lease will expire.'));
  return {
    worker,
    queue,
    async tick() {
      const ticket = await claim(pool, options.leaseMs);
      if (!ticket) return false;
      // Postgres owns retries. A queue item is only a disposable claim ticket.
      await queue.add('send', ticket, {
        jobId: ticket.token,
        removeOnComplete: true,
        removeOnFail: 100,
      });
      return true;
    },
    async close() {
      await worker.close();
      await queue.close();
    },
  };
}
