import { Controller, Get, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { databaseOptions } from './database';
import { OrdersModule } from './modules/orders/orders.module';

@Controller('health')
class HealthController {
  constructor(private readonly db: DataSource) {}
  @Get()
  async ready() {
    await this.db.query('SELECT 1 FROM outbox LIMIT 1');
    return { ready: true };
  }
}

@Module({
  imports: [
    TypeOrmModule.forRootAsync({ useFactory: () => ({ ...databaseOptions(), retryAttempts: 1 }) }),
    OrdersModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
