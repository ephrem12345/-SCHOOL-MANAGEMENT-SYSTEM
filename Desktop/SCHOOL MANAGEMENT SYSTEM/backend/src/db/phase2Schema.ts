/**
 * Migration 004: Phase 2 completion tables
 * - Sports teams, matches, schedules, results (Phase 4)
 * - QR attendance tokens (Phase 7)
 * - Notification delivery queue (Phase 5)
 * - Chapa payment orders (Phase 6)
 *
 * Safe: all statements use CREATE TABLE IF NOT EXISTS / ADD COLUMN IF NOT EXISTS.
 * Never drops or truncates existing tables.
 */
import type { DbClient } from './connection.js';

export const PHASE2_MIGRATION_ID = '004_sports_qr_notifications_payments';

export async function runPhase2Migrations(db: DbClient): Promise<void> {
  await db.exec(`
    -- =====================================================================
    -- PHASE 4: SPORTS — teams, fixtures, match results, player stats
    -- =====================================================================
    CREATE TABLE IF NOT EXISTS sports_teams (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      team_code VARCHAR(40) NOT NULL UNIQUE,
      name VARCHAR(160) NOT NULL,
      sport_type VARCHAR(80) NOT NULL,
      gender VARCHAR(16) NOT NULL CHECK (gender IN ('BOYS', 'GIRLS', 'MIXED')),
      coach_id UUID REFERENCES teachers_staff(id) ON DELETE SET NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'INACTIVE')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_sports_teams_school ON sports_teams(school_id, sport_type);

    CREATE TABLE IF NOT EXISTS sports_team_members (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      team_id UUID NOT NULL REFERENCES sports_teams(id) ON DELETE CASCADE,
      student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      jersey_number VARCHAR(10),
      position_role VARCHAR(60) NOT NULL DEFAULT 'PLAYER',
      status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'SUSPENDED', 'GRADUATED')),
      joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (team_id, student_id)
    );

    CREATE TABLE IF NOT EXISTS sports_fixtures (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      fixture_code VARCHAR(40) NOT NULL UNIQUE,
      sport_type VARCHAR(80) NOT NULL,
      home_team_id UUID REFERENCES sports_teams(id) ON DELETE SET NULL,
      away_team_name VARCHAR(160) NOT NULL DEFAULT '',
      fixture_type VARCHAR(30) NOT NULL DEFAULT 'INTER_SCHOOL' CHECK (fixture_type IN ('INTER_SCHOOL', 'INTER_HOUSE', 'FRIENDLY', 'LEAGUE', 'TOURNAMENT')),
      match_date DATE NOT NULL,
      match_time VARCHAR(24) NOT NULL DEFAULT '10:00 EAT',
      venue VARCHAR(200) NOT NULL DEFAULT 'School Grounds',
      status VARCHAR(24) NOT NULL DEFAULT 'SCHEDULED' CHECK (status IN ('SCHEDULED', 'POSTPONED', 'COMPLETED', 'CANCELLED', 'ABANDONED')),
      notes TEXT NOT NULL DEFAULT '',
      created_by UUID NOT NULL REFERENCES users(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_sports_fixtures_school_date ON sports_fixtures(school_id, match_date DESC);

    CREATE TABLE IF NOT EXISTS sports_match_results (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      fixture_id UUID NOT NULL UNIQUE REFERENCES sports_fixtures(id) ON DELETE CASCADE,
      home_score INTEGER NOT NULL DEFAULT 0 CHECK (home_score >= 0),
      away_score INTEGER NOT NULL DEFAULT 0 CHECK (away_score >= 0),
      outcome VARCHAR(20) NOT NULL CHECK (outcome IN ('HOME_WIN', 'AWAY_WIN', 'DRAW', 'HOME_WALKOVER', 'AWAY_WALKOVER')),
      scorers_json JSONB NOT NULL DEFAULT '[]'::jsonb,
      match_report TEXT NOT NULL DEFAULT '',
      recorded_by UUID NOT NULL REFERENCES users(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS sports_player_stats (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      fixture_id UUID NOT NULL REFERENCES sports_fixtures(id) ON DELETE CASCADE,
      student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      team_id UUID NOT NULL REFERENCES sports_teams(id) ON DELETE CASCADE,
      goals INTEGER NOT NULL DEFAULT 0 CHECK (goals >= 0),
      assists INTEGER NOT NULL DEFAULT 0 CHECK (assists >= 0),
      yellow_cards INTEGER NOT NULL DEFAULT 0 CHECK (yellow_cards >= 0),
      red_cards INTEGER NOT NULL DEFAULT 0 CHECK (red_cards >= 0),
      minutes_played INTEGER NOT NULL DEFAULT 90 CHECK (minutes_played >= 0 AND minutes_played <= 300),
      performance_note TEXT NOT NULL DEFAULT '',
      UNIQUE (fixture_id, student_id)
    );
    CREATE INDEX IF NOT EXISTS idx_sports_stats_student ON sports_player_stats(student_id);

    -- =====================================================================
    -- PHASE 7: QR ATTENDANCE TOKENS
    -- =====================================================================
    CREATE TABLE IF NOT EXISTS qr_attendance_tokens (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      token_hash VARCHAR(128) NOT NULL UNIQUE,
      section_id UUID NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
      attendance_date DATE NOT NULL,
      valid_from TIMESTAMPTZ NOT NULL,
      valid_until TIMESTAMPTZ NOT NULL,
      generated_by UUID NOT NULL REFERENCES users(id),
      scans_count INTEGER NOT NULL DEFAULT 0 CHECK (scans_count >= 0),
      max_scans INTEGER NOT NULL DEFAULT 50,
      revoked BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_qr_tokens_section_date ON qr_attendance_tokens(school_id, section_id, attendance_date);

    CREATE TABLE IF NOT EXISTS qr_attendance_scans (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      token_id UUID NOT NULL REFERENCES qr_attendance_tokens(id) ON DELETE CASCADE,
      student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      scanned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      ip_address VARCHAR(64) NOT NULL DEFAULT '',
      user_agent TEXT NOT NULL DEFAULT '',
      duplicate_flag BOOLEAN NOT NULL DEFAULT FALSE,
      UNIQUE (token_id, student_id)
    );
    CREATE INDEX IF NOT EXISTS idx_qr_scans_token ON qr_attendance_scans(token_id);

    -- =====================================================================
    -- PHASE 5: NOTIFICATION DELIVERY QUEUE
    -- =====================================================================
    CREATE TABLE IF NOT EXISTS notification_deliveries (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      recipient_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
      recipient_email VARCHAR(160),
      recipient_phone VARCHAR(40),
      channel VARCHAR(20) NOT NULL CHECK (channel IN ('EMAIL', 'SMS', 'IN_APP')),
      subject VARCHAR(240) NOT NULL DEFAULT '',
      body TEXT NOT NULL,
      template_key VARCHAR(80) NOT NULL DEFAULT 'generic',
      status VARCHAR(24) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'SENT', 'FAILED', 'SKIPPED')),
      provider_response TEXT,
      retry_count INTEGER NOT NULL DEFAULT 0,
      scheduled_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      sent_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_notif_deliveries_pending ON notification_deliveries(school_id, status, scheduled_at) WHERE status = 'PENDING';

    -- =====================================================================
    -- PHASE 6: CHAPA PAYMENT ORDERS
    -- =====================================================================
    CREATE TABLE IF NOT EXISTS chapa_payment_orders (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
      invoice_id UUID REFERENCES student_fee_invoices(id) ON DELETE SET NULL,
      student_id UUID REFERENCES students(id) ON DELETE SET NULL,
      payer_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
      tx_ref VARCHAR(120) NOT NULL UNIQUE,
      amount_etb NUMERIC(14,2) NOT NULL CHECK (amount_etb > 0),
      currency VARCHAR(10) NOT NULL DEFAULT 'ETB',
      description TEXT NOT NULL,
      chapa_checkout_url TEXT,
      status VARCHAR(24) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'SUCCESS', 'FAILED', 'CANCELLED', 'REFUNDED')),
      chapa_transaction_id VARCHAR(120),
      verification_response JSONB,
      is_test_mode BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      verified_at TIMESTAMPTZ
    );
    CREATE INDEX IF NOT EXISTS idx_chapa_orders_school ON chapa_payment_orders(school_id, status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_chapa_orders_tx_ref ON chapa_payment_orders(tx_ref);
  `);

  await db.query(
    `INSERT INTO schema_migrations (migration_id, description)
     VALUES ($1, $2)
     ON CONFLICT (migration_id) DO NOTHING`,
    [
      PHASE2_MIGRATION_ID,
      'Add sports teams/fixtures/results, QR attendance tokens/scans, notification delivery queue, Chapa payment orders',
    ]
  );
}
