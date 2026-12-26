import { ConflictException, Injectable, Module } from '@nestjs/common';
import type { EntityManager } from 'typeorm';

@Injectable()
export class InventoryService {
  async reserve(tx: EntityManager, tenant: string, sku: string, quantity: number) {
    // The predicate is re-evaluated after a competing row lock is released.
    const rows = await tx.query<{ price: number }[]>(
      `
    WITH reserved AS (
      UPDATE inventory SET stock=stock-$3 WHERE tenant_id=$1 AND sku=$2 AND stock>=$3
      RETURNING unit_minor
    ) SELECT unit_minor AS price FROM reserved
   `,
      [tenant, sku, quantity],
    );
    if (!rows[0]) throw new ConflictException('INSUFFICIENT_STOCK');
    return rows[0].price;
  }
  async restore(tx: EntityManager, tenant: string, sku: string, quantity: number) {
    await tx.query('UPDATE inventory SET stock=stock+$3 WHERE tenant_id=$1 AND sku=$2', [
      tenant,
      sku,
      quantity,
    ]);
  }
}
@Module({ providers: [InventoryService], exports: [InventoryService] })
export class InventoryModule {}
