import { Pool } from 'pg';
import { createRunner } from '../src/runner';

// Deliberately lose the entire consumer process before either acknowledgement.
async function crash() {
  const schema = process.env.TEST_SCHEMA;
  if (!schema || !/^worker_[a-f0-9]+$/.test(schema))
    throw new Error('Expected isolated test schema');
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    options: '-c search_path=' + schema,
  });
  const runner = createRunner(pool, {
    queue: schema,
    redisUrl: process.env.REDIS_URL!,
    leaseMs: 2000,
    retryMs: 10,
    afterSink: () => process.exit(83),
  });
  await runner.tick();
}
void crash();
