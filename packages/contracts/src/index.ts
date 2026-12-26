import { z } from 'zod';

const id = z.string().trim().min(1);
const minor = z.number().int().nonnegative();

export const OrderCreatedSchema = z
  .object({
    version: z.literal(1),
    type: z.literal('order.created'),
    eventId: id,
    tenantId: id,
    orderId: id,
    correlationId: id,
    occurredAt: z.iso.datetime(),
    currency: z.literal('USD'),
    amountMinor: minor,
    lines: z
      .array(z.object({ sku: id, quantity: z.number().int().positive(), unitMinor: minor }))
      .min(1),
  })
  .refine(
    (event) =>
      event.amountMinor ===
      event.lines.reduce((sum, line) => sum + line.quantity * line.unitMinor, 0),
    { message: 'Order amount must match its line items', path: ['amountMinor'] },
  );
export type OrderCreated = z.infer<typeof OrderCreatedSchema>;

export const orderExample: OrderCreated = {
  version: 1,
  type: 'order.created',
  eventId: 'evt-001',
  tenantId: 'shop-a',
  orderId: 'ord-001',
  correlationId: 'trace-001',
  occurredAt: '2026-01-01T10:00:00Z',
  amountMinor: 2450,
  currency: 'USD',
  lines: [{ sku: 'A1', quantity: 2, unitMinor: 1225 }],
};

/** Only for our own JSON endpoints. Never apply this to provider callbacks. */
export function readEnvelope<T>(httpStatus: number, body: unknown, payload: z.ZodType<T>) {
  const shape = z.discriminatedUnion('success', [
    z.object({
      statusCode: z.number().int().min(200).max(299),
      success: z.literal(true),
      message: z.string().nullable(),
      data: payload,
      errors: z.null(),
    }),
    z.object({
      statusCode: z.number().int().min(400).max(599),
      success: z.literal(false),
      message: z.string(),
      data: z.unknown(),
      errors: z.array(z.object({ code: id, message: z.string() })).min(1),
    }),
  ]);
  return shape
    .refine((value) => value.statusCode === httpStatus, 'Response status mismatch')
    .parse(body);
}
