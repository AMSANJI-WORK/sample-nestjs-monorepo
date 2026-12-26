import test from 'node:test';
import assert from 'node:assert/strict';
import { ProviderClient } from './client';
import { ProviderError, type Checkout } from './contract';

const url = 'http://127.0.0.1:3202';
const checkout: Checkout = {
  key: 'checkout-1',
  tenantId: 'shop-a',
  orderId: 'ord-001',
  amountMinor: 2450,
  currency: 'USD',
};
const intent = { ...checkout, intentId: 'pi-1', status: 'pending' };

function scripted(...responses: Array<Response | Error>) {
  const calls: string[] = [];
  const waits: number[] = [];
  const client = new ProviderClient(url, {
    transport: (target, options) => {
      calls.push(
        String(options?.method) +
          ' ' +
          (target instanceof Request ? target.url : target.toString()).slice(url.length),
      );
      const response = responses.shift();
      if (!response) throw new Error('Unexpected request');
      if (response instanceof Error) throw response;
      return Promise.resolve(response);
    },
    random: () => 0.5,
    now: () => Date.UTC(2026, 0, 1),
    wait: (ms) => {
      waits.push(ms);
      return Promise.resolve();
    },
  });
  return { client, calls, waits };
}

void test('lost create result followed by absence reuses the checkout key with three calls total', async () => {
  const run = scripted(
    new Error('timeout'),
    new Response(null, { status: 404 }),
    Response.json(intent),
  );
  assert.deepEqual(await run.client.create(checkout), intent);
  assert.deepEqual(run.calls, ['POST /intents', 'GET /intents/shop-a/checkout-1', 'POST /intents']);
  assert.deepEqual(run.waits, [50, 100]);
});

void test('retry budget counts lookup requests and respects seconds and HTTP dates', async () => {
  const run = scripted(
    new Response(null, { status: 429, headers: { 'Retry-After': '1' } }),
    new Response(null, {
      status: 503,
      headers: { 'Retry-After': 'Thu, 01 Jan 2026 00:00:02 GMT' },
    }),
    new Response(null, { status: 502 }),
    Response.json(intent),
  );
  await assert.rejects(run.client.create(checkout), { code: 'UNAVAILABLE' });
  assert.deepEqual(run.waits, [1000, 2000]);
  assert.equal(run.calls.length, 3);
});

void test('a cooldown above the wait budget is deferred without another request', async () => {
  const run = scripted(new Response(null, { status: 429, headers: { 'Retry-After': '60' } }));
  await assert.rejects(run.client.create(checkout), { code: 'RETRY_LATER' });
  assert.equal(run.calls.length, 1);
});

void test('invalid inputs do not reach the provider, and rejected requests are never retried', async () => {
  const run = scripted(new Response('private response', { status: 400 }));
  for (const amountMinor of [0, -1, 0.1, Number.MAX_SAFE_INTEGER + 1]) {
    await assert.rejects(run.client.create({ ...checkout, amountMinor }), {
      code: 'INVALID_REQUEST',
    });
  }
  assert.equal(run.calls.length, 0);
  await assert.rejects(run.client.create(checkout), { code: 'REJECTED', message: 'REJECTED' });
  assert.equal(run.calls.length, 1);
});

void test('invalid JSON and mismatched provider fields result in a typed failure', async () => {
  for (const broken of [new Response('<html>'), Response.json({ ...intent, currency: 'EUR' })]) {
    const run = scripted(broken);
    await assert.rejects(
      run.client.lookup(checkout),
      (error: unknown) => error instanceof ProviderError && error.code === 'INVALID_RESPONSE',
    );
    assert.equal(run.calls.length, 1);
  }
  assert.throws(() => new ProviderClient('https://example.com'), { code: 'INVALID_REQUEST' });
});
