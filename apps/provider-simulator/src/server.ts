import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import Fastify from 'fastify';
import { checkoutSchema, PaymentLedger, ProviderError } from '@sample/provider-client';
import { document } from './openapi';

interface Settings {
  secret: Buffer;
  file?: string;
  now?: () => number;
  faults?: Array<'delay' | 'limit' | 'malformed'>;
  delay?: () => Promise<void>;
}

/** All endpoints use the mock provider's wire format. No card data is accepted. */
export function createSimulator(options: Settings) {
  const app = Fastify({ logger: false, bodyLimit: 16_384 });
  const ledger = new PaymentLedger(options.secret, options.file, options.now);
  const faults = [...(options.faults ?? [])];
  app.addHook('onClose', (_instance, done) => {
    ledger.close();
    done();
  });
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof ProviderError) {
      return reply.code(error.status).send({ code: error.code });
    }
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    return reply.code(status).send({ code: status >= 500 ? 'INTERNAL_ERROR' : 'INVALID_REQUEST' });
  });
  app.get('/health', () => ({ status: 'ready' }));
  app.get('/openapi.json', () => document);
  app.post('/intents', async (request, reply) => {
    const input = checkoutSchema.safeParse(request.body);
    if (!input.success) throw new ProviderError('INVALID_REQUEST', 400);
    const fault = faults.shift();
    if (fault === 'limit') {
      return reply.code(429).header('retry-after', '1').send({ code: 'LIMITED' });
    }
    const intent = ledger.register({ ...input.data, status: 'pending', intentId: randomUUID() });
    if (fault === 'delay') await (options.delay?.() ?? sleep(1500));
    if (fault === 'malformed') return { status: 1 };
    return intent;
  });
  app.get<{ Params: { tenantId: string; key: string } }>('/intents/:tenantId/:key', (request) => {
    const row = ledger.find(request.params.tenantId, request.params.key);
    if (!row) throw new ProviderError('REJECTED', 404);
    return row;
  });
  app.register((scope, _opts, finish) => {
    // Encapsulation preserves Fastify's normal JSON parser for the intent routes.
    scope.removeContentTypeParser('application/json');
    scope.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_request, body, done) =>
      done(null, body),
    );
    scope.post<{ Body: Buffer }>('/webhooks', (request) => {
      if (!Buffer.isBuffer(request.body)) throw new ProviderError('INVALID_REQUEST', 400);
      return ledger.receive(
        request.body,
        String(request.headers['x-lab-timestamp'] ?? ''),
        String(request.headers['x-lab-signature'] ?? ''),
      );
    });
    finish();
  });
  return app;
}
