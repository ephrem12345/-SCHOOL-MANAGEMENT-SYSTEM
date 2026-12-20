import { createApp } from './app.js';
import { assertProductionSecurityConfig, env } from './config/env.js';
import { closeDb, getDb, runMigrations } from './db/connection.js';
import { seedDatabase } from './db/seed.js';

async function bootstrap() {
  assertProductionSecurityConfig();
  if (!env.isProduction && env.usingDefaultDevMfaKey) {
    console.warn(
      '[Security] Using default development MFA encryption key; configure a unique 64-hex-char MFA_ENCRYPTION_KEY before production deployment.'
    );
  }

  const db = await getDb();
  await runMigrations(db);
  await seedDatabase(db);

  const app = createApp(() => Promise.resolve(db));
  const server = app.listen(env.port, () => {
    console.log(
      `AMHSMS Backend listening on http://localhost:${env.port} (db: ${db.engine}, tz: ${env.schoolTimezone})`
    );
  });

  const shutdown = async () => {
    server.close(async () => {
      await closeDb().catch(() => undefined);
      process.exit(0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

bootstrap().catch((err) => {
  console.error('Failed to start AMHSMS backend:', err);
  process.exit(1);
});
