/**
 * Wave 1 migration — safe, additive, idempotent.
 *
 * Changes:
 *  1. users.must_change_password  — flag for mandatory first-login password change.
 *     Not set for any existing user; must be explicitly set when provisioning new accounts.
 *  2. direct_messages.parent_message_id — self-referential FK for threaded replies.
 *  3. notification_deliveries.read_at   — per-user read timestamp for in-app notifications.
 *
 * All statements use IF NOT EXISTS / ADD COLUMN IF NOT EXISTS so the migration is
 * safe to run multiple times and never touches existing data.
 */
import type { DbClient } from './connection.js';

export const WAVE1_MIGRATION_ID = '005_wave1_inbox_notif_forcepassword';

export async function runWave1Migrations(db: DbClient): Promise<void> {
  // Guard: skip if already applied
  const already = await db.query<{ migration_id: string }>(
    `SELECT migration_id FROM schema_migrations WHERE migration_id = $1`,
    [WAVE1_MIGRATION_ID]
  );
  if (already.rows[0]) return;

  // 1. must_change_password column on users
  await db.exec(
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE`
  );

  // 2. Thread reply support on direct_messages
  await db.exec(
    `ALTER TABLE direct_messages ADD COLUMN IF NOT EXISTS parent_message_id UUID REFERENCES direct_messages(id) ON DELETE SET NULL`
  );
  await db.exec(
    `CREATE INDEX IF NOT EXISTS idx_direct_messages_thread ON direct_messages(parent_message_id)`
  );

  // 3. read_at on notification_deliveries (in-app read tracking)
  //    notification_deliveries already has status = 'SENT' but no per-user read timestamp
  await db.exec(
    `ALTER TABLE notification_deliveries ADD COLUMN IF NOT EXISTS read_at TIMESTAMPTZ`
  );

  // Record migration
  await db.query(
    `INSERT INTO schema_migrations (migration_id, description) VALUES ($1, 'Wave 1: inbox threading, notification read_at, force password change') ON CONFLICT DO NOTHING`,
    [WAVE1_MIGRATION_ID]
  );
}
