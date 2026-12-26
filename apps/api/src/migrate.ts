import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { databaseOptions } from './database';
async function migrate() {
  const db = await new DataSource(databaseOptions()).initialize();
  try {
    const applied = await db.runMigrations();
    console.log({ applied: applied.map((m) => m.name) });
  } finally {
    await db.destroy();
  }
}
void migrate().catch(() => {
  console.error('Migration failed. Check the database URL, privileges and migration state.');
  process.exitCode = 1;
});
