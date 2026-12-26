import { test, type TestContext } from 'node:test';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { Pool } from 'pg';
import { orderExample } from '@sample/contracts';
import { createRunner, deliver } from '../src/runner';
import { claim, initialize, recordReceipt, replay, report, seed } from '../src/store';
import { assertReplayAllowed } from '../src/policy';

const database = process.env.DATABASE_URL ?? 'postgres://postgres:demo@127.0.0.1:55432/postgres';
const redisUrl = process.env.REDIS_URL ?? 'redis://127.0.0.1:56379';

async function fixture(t: TestContext) {
  const schema = 'worker_' + randomUUID().replaceAll('-', '');
  const pool = new Pool({ connectionString: database, options: '-c search_path=' + schema });
  const options = { queue: schema, redisUrl, leaseMs: 3000, retryMs: 10 };
  const runners: ReturnType<typeof createRunner>[] = [];
  t.after(async () => {
    try {
      await Promise.all(runners.map((runner) => runner.worker.close()));
      await runners[0]?.queue.obliterate({ force: true });
      await Promise.all(runners.map((runner) => runner.queue.close()));
      await pool.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
    } finally {
      await pool.end();
    }
  });
  await pool.query('CREATE SCHEMA ' + schema);
  await pool.query(`CREATE TABLE outbox (
      tenant_id text, event_id text, payload jsonb NOT NULL,
      created_at timestamptz DEFAULT now(), leased_until timestamptz,
      published_at timestamptz, lease_token uuid, PRIMARY KEY (tenant_id,event_id)
    )`);
  await initialize(pool);
  function runner() {
    const instance = createRunner(pool, options);
    runners.push(instance);
    return instance;
  }
  return { pool, schema, runner };
}

async function until(check: () => Promise<boolean>) {
  for (let count = 0; count < 150; count++) {
    if (await check()) return;
    await sleep(30);
  }
  assert.fail('Timed out waiting for delivery');
}

void test('S5.1 two consumers, duplicate delivery and independent tenants', async (t) => {
  const { pool, runner } = await fixture(t);
  const a = runner();
  const b = runner();
  await seed(pool, orderExample);
  assert.equal(await seed(pool, orderExample), false);
  assert.deepEqual((await Promise.all([a.tick(), b.tick()])).sort(), [false, true]);
  await until(async () => (await report(pool)).backlog === 0);
  // Simulate ten new leases for the same event, even after its original ack.
  for (let i = 0; i < 10; i++) {
    await pool.query('UPDATE outbox SET published_at=NULL');
    assert.equal(await (i % 2 ? a : b).tick(), true);
    await until(async () => (await report(pool)).backlog === 0);
  }
  assert.equal((await report(pool)).receipts, 1);
  await seed(pool, { ...orderExample, tenantId: 'shop-b' });
  assert.equal(await b.tick(), true);
  await until(async () => (await report(pool)).backlog === 0);
  assert.deepEqual(await report(pool), {
    backlog: 0,
    attempts: 12,
    receipts: 2,
    dead: 0,
    quarantined: 0,
    exceptions: [],
  });
});

void test('S5.2 consumer exits after sink commit and a fresh worker reclaims the expired lease', async (t) => {
  const { pool, schema, runner } = await fixture(t);
  await seed(pool, orderExample);
  const child = spawn(process.execPath, ['--import', 'tsx', join(__dirname, 'crash-child.ts')], {
    env: { ...process.env, TEST_SCHEMA: schema, DATABASE_URL: database, REDIS_URL: redisUrl },
    stdio: 'inherit',
    timeout: 10000,
  });
  await once(child, 'exit');
  assert.equal(child.exitCode, 83);
  const interrupted = await report(pool);
  assert.equal(interrupted.receipts, 1);
  assert.equal(interrupted.backlog, 1);
  const restarted = runner();
  await until(() => restarted.tick());
  await until(async () => (await report(pool)).backlog === 0);
  assert.equal((await report(pool)).receipts, 1);
  assert.equal((await report(pool)).attempts, 2);
});

void test('S5.3 three sink failures, one replay, invalid version quarantine', async (t) => {
  const { pool } = await fixture(t);
  await seed(pool, orderExample);
  for (const state of ['active', 'active', 'dead']) {
    const ticket = await claim(pool, 3000);
    assert.ok(ticket);
    assert.equal(
      await deliver(pool, ticket, {
        retryMs: 10,
        sink: () => Promise.reject(new Error('offline')),
      }),
      state,
    );
    await sleep(20);
  }
  assert.equal((await report(pool)).dead, 1);
  assert.equal(await claim(pool, 3000), undefined);
  assertReplayAllowed({
    ALLOW_LOCAL_REPLAY: 'true',
    DATABASE_URL: 'postgres://localhost/demo',
    REDIS_URL: 'redis://localhost',
  });
  assert.equal(await replay(pool, 'shop-b', 'evt-001'), false);
  assert.equal(await replay(pool, 'shop-a', 'evt-001'), true);
  assert.equal(await replay(pool, 'shop-a', 'evt-001'), false);
  const recovered = await claim(pool, 3000);
  assert.ok(recovered);
  assert.equal(await deliver(pool, recovered, { retryMs: 10 }), 'delivered');
  assert.equal((await report(pool)).receipts, 1);
  await pool.query('INSERT INTO outbox(tenant_id,event_id,payload) VALUES ($1,$2,$3)', [
    'shop-a',
    'v2',
    { ...orderExample, eventId: 'v2', version: 2 },
  ]);
  const invalid = await claim(pool, 3000);
  assert.ok(invalid);
  assert.equal(await deliver(pool, invalid, { retryMs: 10 }), 'quarantined');
  assert.equal((await report(pool)).quarantined, 1);
  assert.equal(await replay(pool, 'shop-a', 'v2'), false);
  assert.equal(await claim(pool, 3000), undefined);
});

void test('an expired ticket cannot overwrite a newer lease', async (t) => {
  const { pool } = await fixture(t);
  await seed(pool, orderExample);
  const old = await claim(pool, 3000);
  assert.ok(old);
  const obsolete = await deliver(pool, old, {
    retryMs: 10,
    sink: async (event) => {
      await recordReceipt(pool, event);
      await pool.query("UPDATE outbox SET leased_until=now()-interval '1 second'");
      const current = await claim(pool, 3000);
      assert.ok(current);
      assert.equal(await deliver(pool, current, { retryMs: 10 }), 'delivered');
    },
  });
  assert.equal(obsolete, undefined);
  assert.equal((await report(pool)).receipts, 1);
});
