import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ProviderClient, type Intent } from '@sample/provider-client';
import { createSimulator } from './server';
import { checkout, signedBody } from './fixture';

void test('S6.1 • a timed-out request and lookup recover one durable intent', async (t) => {
  const app = createSimulator({ secret: randomBytes(32), faults: ['delay'] });
  t.after(() => app.close());
  const url = await app.listen({ host: '127.0.0.1', port: 0 });
  const calls: string[] = [];
  const client = new ProviderClient(url, {
    timeoutMs: 550,
    transport: (target, init) => {
      calls.push(String(init?.method));
      return fetch(target, init);
    },
  });
  const result = await client.create(checkout);
  assert.deepEqual(calls, ['POST', 'GET']);
  assert.deepEqual(await client.create(checkout), result);
  await assert.rejects(client.create({ ...checkout, amountMinor: 3000 }), { status: 409 });
  const other = await client.create({ ...checkout, tenantId: 'shop-b' });
  assert.notEqual(other.intentId, result.intentId);
});

void test('S6.2 • signature, amount and identity checks precede durable event deduplication', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'checkout-test-'));
  const time = Date.UTC(2026, 0, 1, 10);
  const secret = randomBytes(32);
  const settings = { secret, file: join(root, 'state.sqlite'), now: () => time };
  let app = createSimulator(settings);
  t.after(async () => {
    await app.close();
    rmSync(root, { force: true, recursive: true });
  });
  const created = await app.inject({ method: 'POST', url: '/intents', payload: checkout });
  const intent = created.json<Intent>();
  const event = {
    ...intent,
    status: 'succeeded',
    providerEventId: 'evt-1',
    occurredAt: new Date(time).toISOString(),
  };
  const submit = (body: ReturnType<typeof signedBody>) =>
    app.inject({ method: 'POST', url: '/webhooks', payload: body.body, headers: body.headers });
  const valid = signedBody(secret, event, time);
  assert.equal((await submit({ ...valid, body: 'invalid JSON' })).statusCode, 401);
  assert.equal((await submit(signedBody(secret, event, time - 301000))).statusCode, 401);
  assert.equal((await submit(signedBody(secret, event, time + 301000))).statusCode, 401);
  for (const field of [
    { amountMinor: 7 },
    { currency: 'EUR' },
    { orderId: 'ord-2' },
    { tenantId: 'shop-b' },
  ]) {
    assert.equal((await submit(signedBody(secret, { ...event, ...field }, time))).statusCode, 409);
  }
  assert.deepEqual((await submit(valid)).json(), { duplicate: false, changed: true });
  await app.close();
  app = createSimulator(settings);
  assert.deepEqual((await submit(valid)).json(), { duplicate: true, changed: false });
  assert.equal(
    (await submit(signedBody(secret, { ...event, status: 'failed' }, time))).statusCode,
    409,
  );
  const late = signedBody(
    secret,
    {
      ...event,
      providerEventId: 'evt-2',
      status: 'pending',
      occurredAt: new Date(time - 10000).toISOString(),
    },
    time,
  );
  assert.deepEqual((await submit(late)).json(), { duplicate: false, changed: false });
  const lookup = await app.inject('/intents/shop-a/checkout-1');
  assert.equal(lookup.json<Intent>().status, 'succeeded');
});

void test('S6.3 • scriptable fault and invalid input produce safe errors without retry', async (t) => {
  const app = createSimulator({ secret: randomBytes(32), faults: ['limit', 'malformed'] });
  t.after(() => app.close());
  const url = await app.listen({ host: '127.0.0.1', port: 0 });
  const waits: number[] = [];
  const client = new ProviderClient(url, {
    wait: (ms) => {
      waits.push(ms);
      return Promise.resolve();
    },
  });
  await assert.rejects(client.create(checkout), { code: 'INVALID_RESPONSE' });
  assert.deepEqual(waits, [1000]);
  const invalid = await app.inject({
    method: 'POST',
    url: '/intents',
    payload: { ...checkout, card: 'private' },
  });
  assert.equal(invalid.statusCode, 400);
  assert.deepEqual(invalid.json(), { code: 'INVALID_REQUEST' });
  const api = (await app.inject('/openapi.json')).json<{ openapi: string }>();
  assert.equal(api.openapi, '3.1.0');
});
