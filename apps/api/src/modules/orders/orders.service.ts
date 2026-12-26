import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { InventoryService } from '../inventory/inventory.module';
import { OutboxService } from '../outbox/outbox.module';
import type { CreateOrderDto } from './dto/create-order.dto';
import { Order } from './entities/order.entity';

@Injectable()
export class OrdersService {
  constructor(
    @InjectRepository(Order) private readonly orders: Repository<Order>,
    private readonly inventory: InventoryService,
    private readonly outbox: OutboxService,
  ) {}

  async get(tenantId: string, id: string) {
    const found = await this.orders.findOneBy({ tenantId, id });
    if (!found) throw new NotFoundException();
    return found;
  }

  async create(
    tenantId: string,
    key: string | undefined,
    dto: CreateOrderDto,
    correlationId: string,
  ) {
    if (!key || !/^[\w.-]{1,100}$/.test(key)) throw new BadRequestException('INVALID_KEY');
    const { sku, quantity } = dto;
    return this.orders.manager.transaction(async (tx) => {
      const orders = tx.getRepository(Order);
      // Serialize retries even before the first order row exists. A hash collision
      // only serializes unrelated work. The exact unique constraint remains final.
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))', [tenantId, key]);
      const existing = await orders.findOneBy({ tenantId, requestKey: key });
      if (existing) {
        if (existing.sku !== sku || existing.quantity !== quantity)
          throw new ConflictException('KEY_REUSED');
        return existing;
      }
      const unitMinor = await this.inventory.reserve(tx, tenantId, sku, quantity);
      const id = randomUUID();
      const amountMinor = unitMinor * quantity;
      await orders.insert({
        id,
        tenantId,
        requestKey: key,
        sku,
        quantity,
        amountMinor,
        status: 'confirmed',
      });
      await this.outbox.append(tx, {
        version: 1,
        type: 'order.created',
        eventId: randomUUID(),
        orderId: id,
        tenantId,
        correlationId,
        occurredAt: new Date().toISOString(),
        amountMinor,
        currency: 'USD',
        lines: [{ sku, quantity, unitMinor }],
      });
      return orders.findOneByOrFail({ tenantId, id });
    });
  }

  cancel(tenantId: string, id: string) {
    return this.orders.manager.transaction(async (tx) => {
      const orders = tx.getRepository(Order);
      const order = await orders.findOne({
        where: { tenantId, id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!order) throw new NotFoundException();
      if (order.status === 'cancelled') return order;
      await this.inventory.restore(tx, tenantId, order.sku, order.quantity);
      order.status = 'cancelled';
      await orders.update({ tenantId, id }, { status: order.status });
      return order;
    });
  }
}
