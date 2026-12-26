import { z } from 'zod';

const reference = z.string().regex(/^[A-Za-z0-9_-]{1,96}$/);
const status = z.enum(['pending', 'succeeded', 'failed']);

export const checkoutSchema = z.strictObject({
  tenantId: reference,
  orderId: reference,
  key: reference,
  amountMinor: z.int().positive(),
  currency: z.string().regex(/^[A-Z]{3}$/),
});

export const intentSchema = checkoutSchema.extend({ intentId: reference, status });
export const eventSchema = intentSchema.extend({
  providerEventId: reference,
  occurredAt: z.iso.datetime(),
});

export type Checkout = z.infer<typeof checkoutSchema>;
export type Intent = z.infer<typeof intentSchema>;
export type ProviderEvent = z.infer<typeof eventSchema>;

export function matchesCheckout(expected: Checkout, actual: Checkout) {
  return (
    expected.tenantId === actual.tenantId &&
    expected.orderId === actual.orderId &&
    expected.key === actual.key &&
    expected.amountMinor === actual.amountMinor &&
    expected.currency === actual.currency
  );
}

type Failure =
  | 'INVALID_REQUEST'
  | 'REJECTED'
  | 'UNAVAILABLE'
  | 'RETRY_LATER'
  | 'INVALID_RESPONSE'
  | 'BAD_SIGNATURE'
  | 'STALE_SIGNATURE'
  | 'UNMATCHED_EVENT'
  | 'EVENT_CONFLICT';

export class ProviderError extends Error {
  constructor(
    readonly code: Failure,
    readonly status: number,
  ) {
    super(code);
    this.name = 'ProviderError';
  }
}
