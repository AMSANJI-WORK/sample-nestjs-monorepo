import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { createSimulator } from './server';

const settings = z
  .object({
    PROVIDER_PORT: z.coerce.number().int().min(1).max(65535).default(3202),
    PROVIDER_HOST: z.enum(['127.0.0.1', '0.0.0.0']).default('127.0.0.1'),
    PROVIDER_DB: z.string().min(1).default('sandbox.sqlite'),
    PROVIDER_SECRET: z.string().min(32).optional(),
    PROVIDER_FAULT: z.enum(['delay', 'limit', 'malformed']).optional(),
  })
  .parse(process.env);

const server = createSimulator({
  secret: settings.PROVIDER_SECRET ? Buffer.from(settings.PROVIDER_SECRET) : randomBytes(32),
  file: settings.PROVIDER_DB,
  faults: settings.PROVIDER_FAULT ? [settings.PROVIDER_FAULT] : [],
});
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void server.close();
  });
}
void server
  .listen({ host: settings.PROVIDER_HOST, port: settings.PROVIDER_PORT })
  .then((address) => console.log('Sandbox ready at', address))
  .catch(() => {
    console.error('Cannot start simulator');
    process.exitCode = 1;
  });
