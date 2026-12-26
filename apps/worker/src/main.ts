import { setTimeout as sleep } from 'node:timers/promises';
import { Pool } from 'pg';
import { orderExample } from '@sample/contracts';
import { assertReplayAllowed } from './policy';
import { createRunner } from './runner';
import { initialize, replay, report, seed } from './store';

async function main() {
  const [command = 'work', tenant, event] = process.argv.slice(2);
  const database = process.env.DATABASE_URL ?? 'postgres://postgres:demo@127.0.0.1:55432/postgres';
  const redisUrl = process.env.REDIS_URL ?? 'redis://127.0.0.1:56379';
  if (command === 'replay') {
    assertReplayAllowed({ ...process.env, DATABASE_URL: database, REDIS_URL: redisUrl });
  }
  const pool = new Pool({ connectionString: database });
  try {
    await initialize(pool);
    switch (command) {
      case 'seed': {
        const payload = {
          ...orderExample,
          tenantId: tenant || orderExample.tenantId,
          eventId: event || orderExample.eventId,
        };
        console.log({ inserted: await seed(pool, payload) });
        break;
      }
      case 'status':
        console.log(JSON.stringify(await report(pool), null, 2));
        break;
      case 'replay':
        if (!tenant || !event || !(await replay(pool, tenant, event))) {
          throw new Error('Specify the tenant and event of a dead notification');
        }
        console.log('Replay requested');
        break;
      case 'work': {
        const runner = createRunner(pool, {
          queue: 'order-confirmations',
          redisUrl,
          leaseMs: 30_000,
          retryMs: 1_000,
          ...(process.env.DEMO_SINK_OFFLINE === 'true'
            ? { sink: () => Promise.reject(new Error('Synthetic outage')) }
            : {}),
        });
        let running = true;
        const stop = () => {
          running = false;
        };
        process.once('SIGINT', stop);
        process.once('SIGTERM', stop);
        try {
          while (running) {
            try {
              if (!(await runner.tick())) await sleep(250);
            } catch {
              console.error('Relay unavailable. Check migrations and local services.');
              await sleep(1_000);
            }
          }
        } finally {
          await runner.close();
        }
        break;
      }
      default:
        throw new Error('Expected work, seed, status or replay');
    }
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Unexpected worker error');
  process.exitCode = 1;
});
