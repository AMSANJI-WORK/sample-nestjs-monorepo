import { checkoutSchema, eventSchema, intentSchema } from '@sample/provider-client';
import { z } from 'zod';

const json = (schema: object) => ({ 'application/json': { schema } });
const reply = (description: string, schema?: object) =>
  schema ? { description, content: json(schema) } : { description };
const body = (schema: object) => ({ required: true, content: json(schema) });

export const document = {
  openapi: '3.1.0',
  info: { title: 'Local payment simulator', version: '1.0.0' },
  paths: {
    '/health': { get: { responses: { '200': reply('Ready') } } },
    '/intents': {
      post: {
        requestBody: body(z.toJSONSchema(checkoutSchema)),
        responses: {
          '200': reply('Created or replayed intent', z.toJSONSchema(intentSchema)),
          '400': reply('Invalid checkout'),
          '409': reply('Key used for different order details'),
          '429': reply('Limited, consult Retry-After'),
        },
      },
    },
    '/intents/{tenantId}/{key}': {
      get: {
        parameters: ['tenantId', 'key'].map((name) => ({
          in: 'path',
          name,
          required: true,
          schema: { type: 'string' },
        })),
        responses: {
          '200': reply('Recorded intent', z.toJSONSchema(intentSchema)),
          '404': reply('Unknown key'),
        },
      },
    },
    '/webhooks': {
      post: {
        parameters: ['x-lab-timestamp', 'x-lab-signature'].map((name) => ({
          in: 'header',
          name,
          required: true,
          schema: { type: 'string' },
        })),
        requestBody: body(z.toJSONSchema(eventSchema)),
        responses: {
          '200': reply(
            'Receipt',
            z.toJSONSchema(z.object({ duplicate: z.boolean(), changed: z.boolean() })),
          ),
          '400': reply('Invalid callback'),
          '401': reply('Bad signature or expired timestamp'),
          '409': reply('Intent mismatch or conflicting event identifier'),
        },
      },
    },
  },
};
