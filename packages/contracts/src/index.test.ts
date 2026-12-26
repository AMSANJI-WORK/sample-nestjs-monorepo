import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { OrderCreatedSchema, orderExample, readEnvelope } from './index';
import fixtures from './http-cases.json';

void test('normalizes optional metadata, rejects unsupported versions and integer overflow', () => {
  assert.deepEqual(OrderCreatedSchema.parse({ ...orderExample, metadata: {} }), orderExample);
  for (const change of [
    { version: 2 },
    { occurredAt: 'not a date' },
    { amountMinor: 2451 },
    { amountMinor: Number.MAX_SAFE_INTEGER + 1 },
    { lines: [{ sku: 'A1', unitMinor: 1, quantity: 0 }] },
  ]) {
    assert.equal(OrderCreatedSchema.safeParse({ ...orderExample, ...change }).success, false);
  }
});
const payload = z.object({ id: z.string().min(1), version: z.number().int().positive() });
for (const fixture of fixtures) {
  void test(fixture.case, () => {
    const read = () => readEnvelope(fixture.http, fixture.body, payload);
    if (fixture.expect === 'reject-before-cache') return assert.throws(read, z.ZodError);
    const result = read();
    if (result.success) return assert.equal(fixture.expect, 'cache');
    assert.equal(result.errors[0]?.code, fixture.body.errors?.[0]?.code);
  });
}
