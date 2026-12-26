import { Column, Entity, PrimaryColumn, Unique } from 'typeorm';

@Entity('orders')
@Unique(['tenantId', 'requestKey'])
export class Order {
  @PrimaryColumn('uuid') id!: string;
  @Column({ name: 'tenant_id', type: 'text' }) tenantId!: string;
  @Column({ name: 'request_key', type: 'text', select: false }) requestKey!: string;
  @Column('text') sku!: string;
  @Column('integer') quantity!: number;
  @Column({ name: 'amount_minor', type: 'integer' }) amountMinor!: number;
  @Column('text') status!: 'confirmed' | 'cancelled';
}
