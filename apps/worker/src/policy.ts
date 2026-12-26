import { OrderCreatedSchema, type OrderCreated } from '@sample/contracts';

export const handler = 'order-confirmation';
export const maxFailures = 3;

export interface Ticket {
  tenant: string;
  event: string;
  token: string;
}

export function parseEvent(ticket: Ticket, payload: unknown): OrderCreated | null {
  const result = OrderCreatedSchema.safeParse(payload);
  if (!result.success) return null;
  const { tenantId, eventId } = result.data;
  return ticket.tenant === tenantId && ticket.event === eventId ? result.data : null;
}

export function receiptKey(event: OrderCreated): string {
  return JSON.stringify([event.tenantId, event.eventId, handler]);
}

export function assertReplayAllowed(env: NodeJS.ProcessEnv): void {
  if (env.ALLOW_LOCAL_REPLAY !== 'true') throw new Error('Replay requires operator opt-in');
  for (const setting of [env.DATABASE_URL, env.REDIS_URL]) {
    const url = new URL(setting ?? '');
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.search) {
      throw new Error('Replay requires local connections without URL overrides');
    }
  }
}

export function redisOptions(value: string) {
  const url = new URL(value);
  if (!['redis:', 'rediss:'].includes(url.protocol)) throw new Error('Expected a Redis URL');
  if (!/^\/?\d*$/.test(url.pathname)) throw new Error('Invalid Redis database');
  return {
    host: url.hostname.replace(/^\[|\]$/g, ''),
    port: Number(url.port || 6379),
    db: Number(url.pathname.slice(1) || '0'),
    ...(url.username ? { username: decodeURIComponent(url.username) } : {}),
    ...(url.password ? { password: decodeURIComponent(url.password) } : {}),
    ...(url.protocol === 'rediss:' ? { tls: {} } : {}),
  };
}
