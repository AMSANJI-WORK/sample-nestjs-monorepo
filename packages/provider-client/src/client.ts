import { setTimeout as sleep } from 'node:timers/promises';
import {
  checkoutSchema,
  intentSchema,
  matchesCheckout,
  ProviderError,
  type Checkout,
  type Intent,
} from './contract';

interface Options {
  timeoutMs?: number;
  transport?: typeof fetch;
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
  random?: () => number;
}

const transient = new Set([408, 429, 500, 502, 503, 504]);

function pause(header: string | null, now: number, jitter: number) {
  if (header === null) return jitter;
  const ms = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - now;
  // Never shorten a provider's cooldown to meet the local retry budget.
  if (ms > 5000) throw new ProviderError('RETRY_LATER', 429);
  return Number.isFinite(ms) ? Math.max(ms, jitter) : jitter;
}

export class ProviderClient {
  private readonly origin: string;

  constructor(
    url: string,
    private readonly options: Options = {},
  ) {
    const target = new URL(url);
    if (target.protocol !== 'http:' || target.hostname !== '127.0.0.1') {
      throw new ProviderError('INVALID_REQUEST', 400);
    }
    this.origin = target.origin;
  }

  create(input: Checkout): Promise<Intent> {
    return this.request(input, 'POST');
  }

  lookup(input: Checkout): Promise<Intent> {
    return this.request(input, 'GET');
  }

  private async request(input: Checkout, initial: 'POST' | 'GET'): Promise<Intent> {
    const parsed = checkoutSchema.safeParse(input);
    if (!parsed.success) throw new ProviderError('INVALID_REQUEST', 400);
    const order = parsed.data;
    let method = initial;
    const {
      timeoutMs = 1000,
      transport = fetch,
      now = Date.now,
      random = Math.random,
      wait = sleep,
    } = this.options;

    for (let attempt = 1; attempt <= 3; attempt++) {
      const suffix = method === 'POST' ? '' : '/' + order.tenantId + '/' + order.key;
      let cooldown: string | null = null;
      try {
        const response = await transport(this.origin + '/intents' + suffix, {
          method,
          redirect: 'error',
          signal: AbortSignal.timeout(timeoutMs),
          headers: { 'content-type': 'application/json' },
          body: method === 'POST' ? JSON.stringify(order) : undefined,
        });
        if (response.ok) {
          const result = intentSchema.safeParse(await response.json());
          if (!result.success || !matchesCheckout(order, result.data)) {
            throw new ProviderError('INVALID_RESPONSE', 502);
          }
          return result.data;
        }
        await response.body?.cancel();
        cooldown = response.headers.get('retry-after');
        if (method === 'GET' && initial === 'POST' && response.status === 404) {
          // A lookup after a lost response confirmed absence. Reuse the same key.
          method = 'POST';
        } else if (!transient.has(response.status)) {
          throw new ProviderError('REJECTED', response.status);
        } else if (response.status !== 429) {
          method = 'GET';
        }
      } catch (error) {
        if (error instanceof ProviderError) throw error;
        if (error instanceof SyntaxError) throw new ProviderError('INVALID_RESPONSE', 502);
        // Delivery was ambiguous. Never immediately repeat the creation.
        method = 'GET';
      }
      if (attempt < 3) {
        const jitter = Math.floor(random() * 100 * 2 ** (attempt - 1));
        await wait(pause(cooldown, now(), jitter));
      }
    }
    throw new ProviderError('UNAVAILABLE', 503);
  }
}
