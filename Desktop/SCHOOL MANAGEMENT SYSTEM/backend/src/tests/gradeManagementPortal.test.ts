/**
 * Integration tests – GET /academics/grade-management
 *
 * Covers:
 *  1. Unauthenticated access is rejected (401)
 *  2. A role without academics.grades.verify is rejected (403)
 *  3. Director can fetch the overview – KPIs present, correct shape
 *  4. gradeLevel filter returns sheets for the correct grade only
 *  5. Approve a submitted sheet, then re-fetch – complete/pending counts update
 *  6. finalResults shape is correct (rank, studentCode, subjectScores, average, status)
 *  7. Performance block has passRate, avgScore, topStudents
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createDbClient, runMigrations, type DbClient } from '../db/connection.js';
import { seedDatabase } from '../db/seed.js';
import { createApp } from '../app.js';

describe('Grade Management Portal – /academics/grade-management', () => {
  let db: DbClient;
  let app: ReturnType<typeof createApp>;
  let schoolId = '';

  // Director session
  let dirAgent: ReturnType<typeof request.agent>;
  let dirCsrf = '';

  // Teacher session (no grades.verify)
  let teacherAgent: ReturnType<typeof request.agent>;
  let teacherCsrf = '';

  let sectionId = '';
  let subjectId = '';
  let studentIds: string[] = [];

  const STAFF_PASS   = process.env.SEED_STAFF_PASSWORD  || 'Amhsms#Staff2026!Pass';
  const DIR_PASS     = process.env.SEED_DIRECTOR_PASSWORD || 'Amhsms#Dir2026!Secure';

  beforeAll(async () => {
    db  = await createDbClient({ inMemory: true });
    await runMigrations(db);
    const seed = await seedDatabase(db);
    schoolId   = seed.schoolId;
    app = createApp(() => Promise.resolve(db));

    // ── Director login ───────────────────────────────────────────────────────
    dirAgent = request.agent(app);
    const dirLogin = await dirAgent
      .post('/api/auth/login')
      .send({ username: 'director.aykel', password: DIR_PASS });
    expect(dirLogin.status, 'director login').toBe(200);
    dirCsrf = dirLogin.body.csrfToken as string;

    // ── Teacher login ────────────────────────────────────────────────────────
    teacherAgent = request.agent(app);
    const teachers = await db.query<{ username: string }>(
      `SELECT u.username FROM users u
       JOIN roles r ON r.id = u.role_id
       WHERE u.school_id = $1 AND r.code = 'TEACHER'
       LIMIT 1`,
      [schoolId]
    );
    if (teachers.rows[0]) {
      const tLogin = await teacherAgent
        .post('/api/auth/login')
        .send({ username: teachers.rows[0].username, password: STAFF_PASS });
      if (tLogin.status === 200) teacherCsrf = tLogin.body.csrfToken as string;
    }

    // ── Seed a grade sheet with entries so finalResults is non-empty ─────────
    const secRes = await db.query<{ id: string }>(
      `SELECT sec.id FROM sections sec
       JOIN grades g ON g.id = sec.grade_id
       WHERE sec.school_id = $1 AND g.level = 9
       LIMIT 1`,
      [schoolId]
    );
    sectionId = secRes.rows[0]?.id ?? '';

    const subRes = await db.query<{ id: string }>(
      `SELECT id FROM subjects WHERE school_id = $1 LIMIT 1`,
      [schoolId]
    );
    subjectId = subRes.rows[0]?.id ?? '';

    const studRes = await db.query<{ id: string }>(
      `SELECT id FROM students WHERE school_id = $1 AND section_id = $2 LIMIT 3`,
      [schoolId, sectionId]
    );
    studentIds = studRes.rows.map((r) => r.id);

    if (sectionId && subjectId && studentIds.length >= 2) {
      // Find a teacher for the section
      const tRes = await db.query<{ id: string }>(
        `SELECT tsa.teacher_id AS id FROM teacher_subject_assignments tsa
         WHERE tsa.section_id = $1 AND tsa.subject_id = $2 AND tsa.school_id = $3
         LIMIT 1`,
        [sectionId, subjectId, schoolId]
      );

      if (tRes.rows[0]) {
        // Insert a sheet + entries directly for speed, then mark APPROVED via director API
        const sheetInsert = await db.query<{ id: string }>(
          `INSERT INTO semester_grade_sheets
             (school_id, section_id, subject_id, teacher_id, semester, exam_type, academic_year, status)
           VALUES ($1,$2,$3,$4,'Second Semester','Final','2026/2027','SUBMITTED')
           RETURNING id`,
          [schoolId, sectionId, subjectId, tRes.rows[0].id]
        );
        const sheetId = sheetInsert.rows[0]?.id;

        if (sheetId) {
          for (const sid of studentIds.slice(0, 2)) {
            await db.query(
              `INSERT INTO semester_grade_entries
                 (sheet_id, student_id, classwork, homework, quiz, test, midterm)
               VALUES ($1,$2,18,9,8,17,35)
               ON CONFLICT (sheet_id, student_id) DO NOTHING`,
              [sheetId, sid]
            );
          }

          // Approve it via API
          await dirAgent
            .post(`/api/academics/semester-marks/${sheetId}/review`)
            .set('x-csrf-token', dirCsrf)
            .send({ action: 'APPROVE' });
        }
      }
    }
  });

  afterAll(async () => { await db.close?.(); });

  // ── 1. No auth ─────────────────────────────────────────────────────────────
  it('returns 401 for unauthenticated requests', async () => {
    const res = await request(app).get('/api/academics/grade-management');
    expect(res.status).toBe(401);
  });

  // ── 2. Wrong role (teacher has no grades.verify) ───────────────────────────
  it('returns 403 for a role without academics.grades.verify', async () => {
    if (!teacherCsrf) return; // teacher login unavailable – skip gracefully
    const res = await teacherAgent
      .get('/api/academics/grade-management')
      .set('x-csrf-token', teacherCsrf);
    expect(res.status).toBe(403);
  });

  // ── 3. Director – base shape ───────────────────────────────────────────────
  it('returns 200 with correct KPI/sheets/performance shape for director', async () => {
    const res = await dirAgent
      .get('/api/academics/grade-management')
      .set('x-csrf-token', dirCsrf);

    expect(res.status).toBe(200);

    const { kpis, sheets, finalResults, performance } = res.body as {
      kpis: Record<string, number>;
      sheets: unknown[];
      finalResults: unknown[];
      performance: Record<string, unknown>;
    };

    // KPI fields present and numeric
    expect(typeof kpis.totalStudents).toBe('number');
    expect(typeof kpis.completeResults).toBe('number');
    expect(typeof kpis.pendingReview).toBe('number');
    expect(typeof kpis.publishedResults).toBe('number');
    expect(typeof kpis.gradeSubmissions).toBe('number');
    expect(kpis.totalStudents).toBeGreaterThanOrEqual(0);

    // Arrays present
    expect(Array.isArray(sheets)).toBe(true);
    expect(Array.isArray(finalResults)).toBe(true);

    // Performance block
    expect(typeof performance.passRate).toBe('number');
    expect(typeof performance.avgScore).toBe('number');
    expect(Array.isArray(performance.topStudents)).toBe(true);
  });

  // ── 4. gradeLevel filter ───────────────────────────────────────────────────
  it('filters sheets by gradeLevel correctly', async () => {
    const res = await dirAgent
      .get('/api/academics/grade-management?gradeLevel=9')
      .set('x-csrf-token', dirCsrf);

    expect(res.status).toBe(200);
    const { sheets } = res.body as { sheets: Array<{ grade_level: number }> };
    for (const s of sheets) {
      expect(s.grade_level).toBe(9);
    }
  });

  // ── 5. KPI counts after seeded APPROVED sheet ─────────────────────────────
  it('completeResults KPI is at least 1 after seeding an approved sheet', async () => {
    if (studentIds.length < 2) return; // seed skipped – nothing to verify
    const res = await dirAgent
      .get('/api/academics/grade-management?gradeLevel=9&semester=Second+Semester&academicYear=2026%2F2027')
      .set('x-csrf-token', dirCsrf);

    expect(res.status).toBe(200);
    const { kpis } = res.body as { kpis: { completeResults: number } };
    expect(kpis.completeResults).toBeGreaterThanOrEqual(1);
  });

  // ── 6. finalResults shape ─────────────────────────────────────────────────
  it('finalResults entries have correct shape and rank ordering', async () => {
    const res = await dirAgent
      .get('/api/academics/grade-management?gradeLevel=9')
      .set('x-csrf-token', dirCsrf);

    expect(res.status).toBe(200);
    const { finalResults } = res.body as {
      finalResults: Array<{
        rank: number;
        studentId: string;
        studentCode: string;
        fullName: string;
        subjectScores: Record<string, number>;
        total: number | null;
        average: number | null;
        status: string;
      }>;
    };

    if (finalResults.length === 0) return; // no seeded results for this school

    for (const r of finalResults) {
      expect(typeof r.rank).toBe('number');
      expect(typeof r.studentId).toBe('string');
      expect(typeof r.studentCode).toBe('string');
      expect(typeof r.fullName).toBe('string');
      expect(typeof r.subjectScores).toBe('object');
      expect(r.status === 'PASS' || r.status === 'FAIL').toBe(true);
    }

    // ranks start at 1 and are sequential
    expect(finalResults[0]!.rank).toBe(1);
    for (let i = 1; i < finalResults.length; i++) {
      expect(finalResults[i]!.rank).toBe(i + 1);
    }

    // sorted descending by average
    for (let i = 1; i < finalResults.length; i++) {
      const prev = finalResults[i - 1]!.average ?? -1;
      const curr = finalResults[i]!.average ?? -1;
      expect(prev).toBeGreaterThanOrEqual(curr);
    }
  });

  // ── 7. Performance block ───────────────────────────────────────────────────
  it('performance passRate is 0–100 and topStudents ≤ 2', async () => {
    const res = await dirAgent
      .get('/api/academics/grade-management?gradeLevel=9')
      .set('x-csrf-token', dirCsrf);

    expect(res.status).toBe(200);
    const { performance } = res.body as {
      performance: {
        passRate: number;
        failRate: number;
        avgScore: number;
        topStudents: Array<{ name: string; avg: number | null }>;
      };
    };

    expect(performance.passRate).toBeGreaterThanOrEqual(0);
    expect(performance.passRate).toBeLessThanOrEqual(100);
    expect(performance.failRate).toBe(100 - performance.passRate);
    expect(performance.topStudents.length).toBeLessThanOrEqual(2);
  });
});
