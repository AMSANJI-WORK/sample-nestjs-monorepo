import { Injectable, Module } from '@nestjs/common';
import { OrderCreatedSchema, type OrderCreated } from '@sample/contracts';
import type { EntityManager } from 'typeorm';

@Injectable()
export class OutboxService {
  async append(tx: EntityManager, event: OrderCreated) {
    const payload = OrderCreatedSchema.parse(event);
    await tx.query('INSERT INTO outbox(tenant_id,event_id,payload) VALUES ($1,$2,$3)', [
      payload.tenantId,
      payload.eventId,
      payload,
    ]);
  }
}
@Module({ providers: [OutboxService], exports: [OutboxService] })
export class OutboxModule {}
