import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { eventSchema, intentSchema, matchesCheckout, ProviderError, type Intent } from './contract';

/** Local, synchronous projection. Every accepted receipt and transition commit together. */
export class PaymentLedger {
  private readonly db: DatabaseSync;

  constructor(
    private readonly secret: Buffer,
    file = ':memory:',
    private readonly now = Date.now,
  ) {
    if (secret.length < 32) throw new Error('Provide at least 32 bytes of test key material');
    this.db = new DatabaseSync(file);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS intents (
        id TEXT PRIMARY KEY, tenant TEXT NOT NULL, stable_key TEXT NOT NULL,
        payload TEXT NOT NULL, UNIQUE(tenant, stable_key)
      );
      CREATE TABLE IF NOT EXISTS receipts (
        event_id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL,
        intent_id TEXT NOT NULL REFERENCES intents(id), changed INTEGER NOT NULL
      );
    `);
  }

  close() {
    this.db.close();
  }

  find(tenantId: string, key: string): Intent | undefined {
    const row = this.db
      .prepare('SELECT payload FROM intents WHERE tenant = ? AND stable_key = ?')
      .get(tenantId, key);
    return row && intentSchema.parse(JSON.parse(String(row.payload)));
  }

  register(input: Intent): Intent {
    const intent = intentSchema.parse(input);
    this.db
      .prepare('INSERT INTO intents VALUES (?, ?, ?, ?) ON CONFLICT(tenant, stable_key) DO NOTHING')
      .run(intent.intentId, intent.tenantId, intent.key, JSON.stringify(intent));
    const existing = this.find(intent.tenantId, intent.key);
    if (!existing || !matchesCheckout(existing, intent)) {
      throw new ProviderError('REJECTED', 409);
    }
    return existing;
  }

  receive(body: Buffer, timestamp: string, signature: string) {
    if (!/^\d{10}$/.test(timestamp) || !/^[a-f0-9]{64}$/.test(signature)) {
      throw new ProviderError('BAD_SIGNATURE', 401);
    }
    const expected = createHmac('sha256', this.secret)
      .update(timestamp + '.')
      .update(body)
      .digest();
    if (!timingSafeEqual(expected, Buffer.from(signature, 'hex'))) {
      throw new ProviderError('BAD_SIGNATURE', 401);
    }
    if (Math.abs(this.now() - Number(timestamp) * 1000) > 300_000) {
      throw new ProviderError('STALE_SIGNATURE', 401);
    }
    let decoded: unknown;
    try {
      decoded = JSON.parse(body.toString('utf8'));
    } catch {
      throw new ProviderError('INVALID_REQUEST', 400);
    }
    const parsed = eventSchema.safeParse(decoded);
    if (!parsed.success) throw new ProviderError('INVALID_REQUEST', 400);
    const event = parsed.data;
    const digest = createHash('sha256').update(JSON.stringify(event)).digest('hex');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const current = this.find(event.tenantId, event.key);
      if (!current || current.intentId !== event.intentId || !matchesCheckout(current, event)) {
        throw new ProviderError('UNMATCHED_EVENT', 409);
      }
      const seen = this.db
        .prepare('SELECT fingerprint FROM receipts WHERE event_id = ?')
        .get(event.providerEventId);
      if (seen && seen.fingerprint !== digest) throw new ProviderError('EVENT_CONFLICT', 409);
      // A late pending callback must never reopen a settled payment.
      const changed = !seen && current.status === 'pending' && event.status !== 'pending';
      if (!seen) {
        this.db
          .prepare('INSERT INTO receipts VALUES (?, ?, ?, ?)')
          .run(event.providerEventId, digest, current.intentId, Number(changed));
      }
      if (changed) {
        this.db
          .prepare('UPDATE intents SET payload = ? WHERE id = ?')
          .run(JSON.stringify({ ...current, status: event.status }), current.intentId);
      }
      this.db.exec('COMMIT');
      return { duplicate: Boolean(seen), changed };
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
}
