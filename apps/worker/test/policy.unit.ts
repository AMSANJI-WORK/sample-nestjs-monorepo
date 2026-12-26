import { test } from 'node:test';
import assert from 'node:assert/strict';
import { orderExample } from '@sample/contracts';
import { assertReplayAllowed, parseEvent, receiptKey, redisOptions } from '../src/policy';

const ticket = { tenant: 'shop-a', event: 'evt-001', token: 'lease' };

void test('only matching committed v1 orders with consistent totals pass', () => {
  assert.deepEqual(parseEvent(ticket, orderExample), orderExample);
  for (const patch of [
    { version: 2 },
    { tenantId: 'other' },
    { eventId: 'wrong' },
    { amountMinor: 5 },
  ]) {
    assert.equal(parseEvent(ticket, { ...orderExample, ...patch }), null);
  }
});

void test('idempotency keys distinguish delimiter-containing identifiers', () => {
  assert.notEqual(
    receiptKey({ ...orderExample, tenantId: 'a:b', eventId: 'c' }),
    receiptKey({ ...orderExample, tenantId: 'a', eventId: 'b:c' }),
  );
});

void test('operator replay requires opt-in and explicit loopback service URLs', () => {
  const local = { DATABASE_URL: 'postgres://localhost/demo', REDIS_URL: 'redis://127.0.0.1' };
  assert.throws(() => assertReplayAllowed(local));
  const approved = { ...local, ALLOW_LOCAL_REPLAY: 'true' };
  assert.doesNotThrow(() => assertReplayAllowed(approved));
  for (const DATABASE_URL of [
    'postgres://example.org/a',
    'postgres://localhost/a?host=example.org',
  ]) {
    assert.throws(() => assertReplayAllowed({ ...approved, DATABASE_URL }));
  }
});

void test('redis options include the selected logical database', () => {
  assert.deepEqual(redisOptions('redis://localhost:6380/2'), {
    host: 'localhost',
    port: 6380,
    db: 2,
  });
  assert.throws(() => redisOptions('https://localhost'));
});
