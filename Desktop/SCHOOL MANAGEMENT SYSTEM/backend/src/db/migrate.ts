import { getDb, runMigrations, closeDb } from './connection.js';

(async () => {
  const db = await getDb();
  await runMigrations(db);
  console.log(`AMHSMS PostgreSQL schema migrated cleanly (engine: ${db.engine}).`);
  await closeDb();
})().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
