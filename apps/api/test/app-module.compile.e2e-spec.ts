import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { databaseOptions } from '../src/database';
import { configure } from '../src/configure';
import { OrderCreatedSchema } from '@sample/contracts';

describe('PostgreSQL order lifecycle', () => {
  let app: INestApplication;
  let db: DataSource;
  let admin: DataSource;
  const schema = 'test_' + randomUUID().replaceAll('-', '');
  const original = process.env.DATABASE_URL;
  const agent = () => request(app.getHttpServer() as Parameters<typeof request>[0]);
  const create = (key: string, quantity = 1, token = 'alice-demo') =>
    agent()
      .post('/orders')
      .auth(token, { type: 'bearer' })
      .set('Idempotency-Key', key)
      .send({ sku: 'A1', quantity });
  const getStock = async () =>
    (
      await db.query<Array<{ stock: number }>>(
        "SELECT stock FROM inventory WHERE tenant_id='shop-a' AND sku='A1'",
      )
    )[0]?.stock;
  const id = (response: request.Response) => (response.body as { data: { id: string } }).data.id;
  beforeAll(async () => {
    admin = await new DataSource(databaseOptions()).initialize();
    await admin.query('CREATE SCHEMA ' + schema);
    const target = new URL(databaseOptions().url);
    target.searchParams.set('options', '-c search_path=' + schema);
    process.env.DATABASE_URL = target.href;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configure(app);
    await app.init();
    db = app.get(DataSource);
    expect(await db.query('SELECT current_schema() AS name')).toEqual([{ name: schema }]);
    expect(await db.runMigrations()).toHaveLength(1);
    await db.undoLastMigration();
    expect(await db.runMigrations()).toHaveLength(1);
  });
  afterAll(async () => {
    await app?.close();
    if (admin?.isInitialized) {
      await admin.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
      await admin.destroy();
    }
    if (original === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = original;
  });
  beforeEach(async () => {
    if (
      (await db.query<Array<{ name: string }>>('SELECT current_schema() AS name'))[0]?.name !==
      schema
    )
      throw Error('Test schema unavailable');
    await db.query('TRUNCATE orders, outbox; UPDATE inventory SET stock=1');
  });
  it('only one writer consumes the final unit and emits a valid event', async () => {
    const responses = await Promise.all([create('left'), create('right')]);
    expect(responses.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await getStock()).toBe(0);
    const events = await db.query<{ payload: unknown }[]>('SELECT payload FROM outbox');
    expect(events).toHaveLength(1);
    expect(OrderCreatedSchema.parse(events[0]?.payload).amountMinor).toBe(1225);
    expect(await db.query('SELECT * FROM orders')).toHaveLength(1);
  });
  it('serializes competing retries and scopes idempotency by tenant', async () => {
    const [a, b] = await Promise.all([create('repeat'), create('repeat')]);
    expect(id(a)).toBe(id(b));
    expect(a.headers['x-correlation-id']).toBeTruthy();
    expect(a.body).toMatchObject({
      statusCode: 201,
      success: true,
      errors: null,
      data: { quantity: 1 },
    });
    await create('repeat', 2).expect(409);
    await agent()
      .get('/orders/' + id(a))
      .auth('bob-demo', { type: 'bearer' })
      .expect(404);
    await create('repeat', 1, 'bob-demo').expect(201);
    expect(await db.query('SELECT * FROM orders')).toHaveLength(2);
  });
  it('rejects invalid quantities, tenant injection and unauthorized writes', async () => {
    await agent().post('/orders').send({}).expect(401);
    await create('bad', 0).expect(400);
    await create('bad', 1, 'reader-demo').expect(403);
    await agent()
      .post('/orders')
      .auth('alice-demo', { type: 'bearer' })
      .set('Idempotency-Key', 'test')
      .send({ sku: 'A1', quantity: 1, tenantId: 'shop-b' })
      .expect(400);
    const result = await create('bad', 1, 'reader-demo').set('Accept-Language', 'fa').expect(403);
    expect(result.body).toMatchObject({
      statusCode: 403,
      success: false,
      errors: [{ code: 'FORBIDDEN', message: expect.stringMatching(/[آ-ی]/) as unknown }],
    });
    expect(await getStock()).toBe(1);
    expect(await db.query('SELECT * FROM outbox')).toHaveLength(0);
  });
  it('restores stock exactly once for concurrent cancellations', async () => {
    const orderId = id(await create('cancel'));
    const cancel = () =>
      agent()
        .post('/orders/' + orderId + '/cancel')
        .auth('alice-demo', { type: 'bearer' })
        .expect(200);
    await Promise.all([cancel(), cancel()]);
    expect(await getStock()).toBe(1);
    expect(await db.query('SELECT * FROM outbox')).toHaveLength(1);
  });
  it('rolls back the entire write and redacts internal errors', async () => {
    await db.query('ALTER TABLE outbox ADD CONSTRAINT force_failure CHECK(false)');
    try {
      const result = await create('rollback').expect(500);
      expect(result.text).not.toContain('force_failure');
      expect(await getStock()).toBe(1);
      expect(await db.query('SELECT * FROM orders')).toHaveLength(0);
    } finally {
      await db.query('ALTER TABLE outbox DROP CONSTRAINT force_failure');
    }
  });
});
