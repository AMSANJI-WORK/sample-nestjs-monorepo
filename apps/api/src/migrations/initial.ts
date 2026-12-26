import type { MigrationInterface, QueryRunner } from 'typeorm';

export class Initial1770000000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner) {
    await queryRunner.query(`
     CREATE TABLE inventory (
       tenant_id text NOT NULL, sku text NOT NULL,
       stock integer NOT NULL CHECK(stock>=0),
       unit_minor integer NOT NULL CHECK(unit_minor>=0),
       PRIMARY KEY(tenant_id,sku)
     );
     CREATE TABLE orders (
       id uuid PRIMARY KEY, tenant_id text NOT NULL,
       request_key text NOT NULL, sku text NOT NULL, quantity integer NOT NULL CHECK(quantity>0),
       amount_minor integer NOT NULL CHECK(amount_minor>=0),
       status text NOT NULL CHECK(status IN ('confirmed','cancelled')),
       UNIQUE(tenant_id,request_key),
       FOREIGN KEY (tenant_id,sku) REFERENCES inventory(tenant_id,sku)
     );
     CREATE TABLE outbox (
       tenant_id text NOT NULL, event_id text NOT NULL, payload jsonb NOT NULL,
       created_at timestamptz NOT NULL DEFAULT now(),
       lease_token uuid, leased_until timestamptz, published_at timestamptz,
       PRIMARY KEY(tenant_id,event_id)
     );
     CREATE INDEX outbox_pending ON outbox(created_at) WHERE published_at IS NULL;
     INSERT INTO inventory VALUES ('shop-a','A1',10,1225),('shop-b','A1',10,1225);
   `);
  }
  async down(queryRunner: QueryRunner) {
    await queryRunner.query('DROP TABLE outbox, orders, inventory');
  }
}
