/**
 * Wave 2 migration – semester grade sheets with fixed components.
 *
 * Adds:
 *  1. semester_grade_sheets  – one row per teacher/section/subject/semester
 *  2. semester_grade_entries – one row per student in that sheet
 *
 * Both tables are idempotent (IF NOT EXISTS).
 */
import type { DbClient } from './connection.js';

export const WAVE2_MIGRATION_ID = '006_wave2_semester_grade_sheets';

export async function runWave2Migrations(db: DbClient): Promise<void> {
  const already = await db.query<{ migration_id: string }>(
    `SELECT migration_id FROM schema_migrations WHERE migration_id = $1`,
    [WAVE2_MIGRATION_ID]
  );
  if (already.rows[0]) return;

  // 1. Sheet header
  await db.exec(`
    CREATE TABLE IF NOT EXISTS semester_grade_sheets (
      id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      school_id       UUID NOT NULL REFERENCES schools(id),
      academic_year   VARCHAR(20) NOT NULL DEFAULT '2019 E.C.',
      semester        VARCHAR(20) NOT NULL DEFAULT 'First Semester',
      section_id      UUID NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
      subject_id      UUID NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      teacher_id      UUID NOT NULL REFERENCES teachers_staff(id),
      exam_type       VARCHAR(30) NOT NULL DEFAULT 'Midterm'
                        CHECK (exam_type IN ('Midterm','Final')),
      status          VARCHAR(20) NOT NULL DEFAULT 'DRAFT'
                        CHECK (status IN ('DRAFT','SUBMITTED','UNDER_REVIEW','APPROVED','RETURNED')),
      submitted_at    TIMESTAMPTZ,
      reviewed_by     UUID REFERENCES users(id),
      reviewed_at     TIMESTAMPTZ,
      return_reason   TEXT,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(school_id, academic_year, semester, section_id, subject_id, exam_type)
    )
  `);

  await db.exec(`
    CREATE INDEX IF NOT EXISTS idx_sgs_school_section
      ON semester_grade_sheets(school_id, section_id)
  `);
  await db.exec(`
    CREATE INDEX IF NOT EXISTS idx_sgs_school_teacher
      ON semester_grade_sheets(school_id, teacher_id)
  `);

  // 2. Per-student entries
  await db.exec(`
    CREATE TABLE IF NOT EXISTS semester_grade_entries (
      id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      sheet_id    UUID NOT NULL REFERENCES semester_grade_sheets(id) ON DELETE CASCADE,
      student_id  UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      classwork   NUMERIC(5,2) CHECK (classwork  >= 0 AND classwork  <= 20),
      homework    NUMERIC(5,2) CHECK (homework   >= 0 AND homework   <= 10),
      quiz        NUMERIC(5,2) CHECK (quiz       >= 0 AND quiz       <= 10),
      test        NUMERIC(5,2) CHECK (test       >= 0 AND test       <= 20),
      midterm     NUMERIC(5,2) CHECK (midterm    >= 0 AND midterm    <= 40),
      total       NUMERIC(6,2) GENERATED ALWAYS AS (
                    COALESCE(classwork,0) + COALESCE(homework,0) + COALESCE(quiz,0)
                    + COALESCE(test,0) + COALESCE(midterm,0)
                  ) STORED,
      updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(sheet_id, student_id)
    )
  `);

  await db.exec(`
    CREATE INDEX IF NOT EXISTS idx_sge_sheet ON semester_grade_entries(sheet_id)
  `);
  await db.exec(`
    CREATE INDEX IF NOT EXISTS idx_sge_student ON semester_grade_entries(student_id)
  `);

  await db.query(
    `INSERT INTO schema_migrations (migration_id, description)
     VALUES ($1, 'Wave 2: semester grade sheets with fixed components')
     ON CONFLICT DO NOTHING`,
    [WAVE2_MIGRATION_ID]
  );
}
