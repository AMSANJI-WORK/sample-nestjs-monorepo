import {
  Controller,
  Get,
  Post,
  Param,
  Body,
  Headers,
  HttpCode,
  UseGuards,
  ParseUUIDPipe,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AccessGuard, TenantId, TraceId } from '../../common/guards/access.guard';
import { OrdersService } from './orders.service';
import { CreateOrderDto } from './dto/create-order.dto';

@ApiTags('orders')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@Controller('orders')
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}
  @Post()
  @ApiHeader({ name: 'Idempotency-Key', required: true, example: 'demo-1' })
  @ApiOperation({ summary: 'Reserve stock and commit one order event' })
  create(
    @TenantId() tenant: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body() dto: CreateOrderDto,
    @TraceId() trace: string,
  ) {
    return this.orders.create(tenant, key, dto, trace);
  }
  @Get(':id')
  get(@TenantId() tenant: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.orders.get(tenant, id);
  }
  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@TenantId() tenant: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.orders.cancel(tenant, id);
  }
}
