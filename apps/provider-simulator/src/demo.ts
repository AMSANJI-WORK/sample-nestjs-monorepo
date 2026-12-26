import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { ProviderClient, type ProviderEvent } from '@sample/provider-client';
import { checkout, signedBody } from './fixture';
import { createSimulator } from './server';

async function run() {
  const secret = randomBytes(32);
  const server = createSimulator({ secret, faults: ['delay'] });
  const origin = await server.listen({ host: '127.0.0.1', port: 0 });
  try {
    const calls: string[] = [];
    const client = new ProviderClient(origin, {
      timeoutMs: 550,
      transport: (url, init) => {
        calls.push(String(init?.method));
        return fetch(url, init);
      },
    });
    const intent = await client.create(checkout);
    assert.deepEqual(calls, ['POST', 'GET']);
    console.log('Recovered the accepted intent after the simulated timeout.');
    const event: ProviderEvent = {
      ...intent,
      status: 'succeeded',
      providerEventId: 'evt-01',
      occurredAt: new Date().toISOString(),
    };
    const deliver = async (data: ProviderEvent) => {
      const result = await fetch(origin + '/webhooks', {
        method: 'POST',
        ...signedBody(secret, data),
      });
      assert.equal(result.status, 200);
      const body: unknown = await result.json();
      return body;
    };
    assert.deepEqual(await deliver(event), { duplicate: false, changed: true });
    assert.deepEqual(await deliver(event), { duplicate: true, changed: false });
    assert.deepEqual(await deliver({ ...event, providerEventId: 'evt-02', status: 'pending' }), {
      duplicate: false,
      changed: false,
    });
    assert.equal((await client.lookup(checkout)).status, 'succeeded');
    console.log('Settled once. Replayed and late events preserved the terminal status.');
  } finally {
    await server.close();
  }
}

void run().catch(() => {
  console.error('Reconciliation failed');
  process.exitCode = 1;
});
