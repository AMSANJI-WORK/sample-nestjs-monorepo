import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { InventoryService } from '../inventory/inventory.module';
import { OutboxService } from '../outbox/outbox.module';
import { Order } from './entities/order.entity';
import { OrdersService } from './orders.service';

it('scopes foreign reads and refuses a missing key before opening a transaction', async () => {
  const repository = {
    findOneBy: jest.fn().mockResolvedValue(null),
    manager: { transaction: jest.fn() },
  };
  const ref = await Test.createTestingModule({
    providers: [
      OrdersService,
      InventoryService,
      OutboxService,
      { provide: getRepositoryToken(Order), useValue: repository },
    ],
  }).compile();
  const orders = ref.get(OrdersService);
  await expect(orders.get('shop-b', 'missing')).rejects.toThrow(NotFoundException);
  expect(repository.findOneBy).toHaveBeenCalledWith({ tenantId: 'shop-b', id: 'missing' });
  await expect(
    orders.create('shop-a', undefined, { sku: 'A1', quantity: 1 }, 'trace'),
  ).rejects.toThrow(BadRequestException);
  expect(repository.manager.transaction).not.toHaveBeenCalled();
  await ref.close();
});
