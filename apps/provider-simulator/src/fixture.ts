import { createHmac } from 'node:crypto';
import type { Checkout } from '@sample/provider-client';

export const checkout: Checkout = {
  key: 'checkout-1',
  tenantId: 'shop-a',
  orderId: 'ord-001',
  amountMinor: 2450,
  currency: 'USD',
};

export function signedBody(secret: Buffer, event: unknown, now = Date.now()) {
  const body = JSON.stringify(event);
  const timestamp = String(Math.floor(now / 1000));
  const signature = createHmac('sha256', secret)
    .update(timestamp + '.' + body)
    .digest('hex');
  return {
    body,
    headers: {
      'content-type': 'application/json',
      'x-lab-timestamp': timestamp,
      'x-lab-signature': signature,
    },
  };
}
