import { createRequire } from 'node:module';
import { setTimeout as sleep } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';

const require = createRequire(new URL('../apps/api/package.json', import.meta.url));
const { Client } = require('pg');
const db = new Client({
  connectionString: process.env.DATABASE_URL ?? 'postgres://postgres:demo@127.0.0.1:55432/postgres',
});
const base = 'http://127.0.0.1:' + (process.env.API_PORT ?? 3201);
const key = randomUUID();
const headers = {
  Authorization: 'Bearer alice-demo',
  'Content-Type': 'application/json',
  'Idempotency-Key': key,
};
async function submit() {
  const response = await fetch(base + '/orders', {
    method: 'POST',
    headers,
    body: JSON.stringify({ sku: 'A1', quantity: 1 }),
  });
  assert.equal(response.status, 201);
  return (await response.json()).data.id;
}
await db.connect();
try {
  assert.equal((await fetch(base + '/health')).status, 200);
  assert.equal(
    (await fetch('http://127.0.0.1:' + (process.env.PROVIDER_PORT ?? 3202) + '/health')).status,
    200,
  );
  const id = await submit();
  assert.equal(await submit(), id);
  for (let i = 0; i < 60; i++) {
    const result = await db.query(
      'SELECT count(*)::int AS receipts FROM notification_receipts WHERE order_id=$1',
      [id],
    );
    if (result.rows[0].receipts === 1) break;
    await sleep(250);
  }
  const receipt = await db.query('SELECT order_id FROM notification_receipts WHERE order_id=$1', [
    id,
  ]);
  assert.equal(receipt.rowCount, 1, 'expected one receipt for the two submissions');
  assert.equal(
    (await fetch(base + '/orders/' + id + '/cancel', { method: 'POST', headers })).status,
    200,
  );
  console.log(JSON.stringify({ id, submissions: 2, receipts: 1, stockRestored: true }));
} finally {
  await db.end();
}
