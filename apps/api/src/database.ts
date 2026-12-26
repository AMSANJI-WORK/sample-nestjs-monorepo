import { z } from 'zod';
import { Initial1770000000000 } from './migrations/initial';
import { Order } from './modules/orders/entities/order.entity';

export function databaseOptions() {
  const url = z
    .url({ protocol: /^postgres(ql)?$/ })
    .parse(process.env.DATABASE_URL ?? 'postgres://postgres:demo@127.0.0.1:55432/postgres');
  return {
    type: 'postgres' as const,
    url,
    entities: [Order],
    migrations: [Initial1770000000000],
    synchronize: false,
    installExtensions: false,
    extra: { options: new URL(url).searchParams.get('options') ?? undefined },
  };
}
