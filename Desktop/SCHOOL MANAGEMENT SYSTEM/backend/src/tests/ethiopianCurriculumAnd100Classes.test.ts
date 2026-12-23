import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createDbClient, runMigrations, type DbClient } from '../db/connection.js';
import { seedDatabase } from '../db/seed.js';
import { ensureEthiopianCurriculumAnd100Classes } from '../utils/ethiopianCurriculum.js';
import { createApp } from '../app.js';
import { computeTotpCode } from '../security/totp.js';

describe('Ethiopian MoE Curriculum & 100-Class Setup — Head & Teacher Portals', () => {
  let db: DbClient;
  let app: ReturnType<typeof createApp>;
  let schoolId = '';
  let dirAgent: ReturnType<typeof request.agent>;
  let dirCsrf = '';
  let viceAgent: ReturnType<typeof request.agent>;
  let teacherAgent: ReturnType<typeof request.agent>;
  let teacherCsrf = '';

  const STAFF_PASS = process.env.SEED_STAFF_PASSWORD || 'Amhsms#Staff2026!Pass';
  const DIRECTOR_PASS = process.env.SEED_DIRECTOR_PASSWORD || 'Amhsms#Dir2026!Secure';

  beforeAll(async () => {
    db = await createDbClient({ inMemory: true });
    await runMigrations(db);
    const seed = await seedDatabase(db);
    schoolId = seed.schoolId;
    // Also verify idempotency when re-run against an already-seeded school
    await ensureEthiopianCurriculumAnd100Classes(db, schoolId);
    app = createApp(() => Promise.resolve(db));

    dirAgent = request.agent(app);
    const dLogin = await dirAgent.post('/api/v1/auth/login').send({
      username: 'director.aykel',
      password: DIRECTOR_PASS,
    });
    expect(dLogin.status).toBe(200);
    dirCsrf = dLogin.body.csrfToken as string;

    viceAgent = request.agent(app);
    const vLogin = await viceAgent.post('/api/v1/auth/login').send({
      username: 'vicedir.aykel',
      password: STAFF_PASS,
    });
    expect(vLogin.status).toBe(200);
    if (vLogin.body.status === 'MFA_REQUIRED') {
      const code = computeTotpCode('MFRGGZDFMZTWQ2LKNNWG23TPOBYG643T', Math.floor(Date.now() / 1000 / 30));
      const vMfa = await viceAgent.post('/api/v1/auth/mfa/verify').send({
        challengeToken: vLogin.body.challengeToken,
        code,
      });
      expect(vMfa.status).toBe(200);
    }

    teacherAgent = request.agent(app);
    const tLogin = await teacherAgent.post('/api/v1/auth/login').send({
      username: 'teacher.aykel',
      password: STAFF_PASS,
    });
    expect(tLogin.status).toBe(200);
    teacherCsrf = tLogin.body.csrfToken as string;
  }, 60000);

  afterAll(async () => {
    await db.close();
  });

  it('seeds 100 classes across Grades 9-12 and 64 Ethiopian MoE subject offerings with 160 students', async () => {
    const [secCount, subjCount, stuCount, gradeRows, activeSecRes] = await Promise.all([
      db.query<{ c: number }>(`SELECT COUNT(*)::int AS c FROM sections WHERE school_id = $1`, [schoolId]),
      db.query<{ c: number }>(`SELECT COUNT(*)::int AS c FROM subjects WHERE school_id = $1`, [schoolId]),
      db.query<{ c: number }>(`SELECT COUNT(*)::int AS c FROM students WHERE school_id = $1`, [schoolId]),
      db.query<{ level: number; stream: string; sections_count: number }>(
        `SELECT level, stream, sections_count FROM grades WHERE school_id = $1 ORDER BY level, stream`,
        [schoolId]
      ),
      db.query<{ c: number }>(
        `SELECT COUNT(DISTINCT section_id)::int AS c FROM students
         WHERE school_id = $1 AND enrollment_status IN ('ENROLLED', 'NEW_ADMISSION', 'TRANSFERRED_IN')`,
        [schoolId]
      ),
    ]);

    expect(secCount.rows[0]?.c).toBe(100);
    expect(subjCount.rows[0]?.c).toBe(64);
    expect(stuCount.rows[0]?.c).toBe(160);
    expect(activeSecRes.rows[0]?.c).toBe(100);

    const sumSectionsCount = gradeRows.rows.reduce((sum, g) => sum + g.sections_count, 0);
    expect(sumSectionsCount).toBe(100);
  });

  it('exposes all 100 classes and stream/search filters on Head Portal (/grades-sections/overview & /director/academics)', async () => {
    const gsAll = await dirAgent.get('/api/v1/grades-sections/overview?limit=100');
    expect(gsAll.status).toBe(200);
    expect(gsAll.body.sections).toHaveLength(100);
    expect(gsAll.body.pagination.total).toBe(100);

    const gsNat12 = await dirAgent.get('/api/v1/grades-sections/overview?gradeLevel=12&stream=Natural+Science');
    expect(gsNat12.status).toBe(200);
    expect(gsNat12.body.sections).toHaveLength(14);

    const dirAcad = await dirAgent.get('/api/v1/director/academics');
    expect(dirAcad.status).toBe(200);
    expect(dirAcad.body.summary.totalClasses).toBe(100);
    expect(dirAcad.body.summary.totalSubjects).toBe(64);
    expect(dirAcad.body.summary.totalAssignments).toBeGreaterThanOrEqual(1300);

    const geo11 = dirAcad.body.subjects.find(
      (s: { code: string; grade_level: number }) => s.code === 'GEO' && s.grade_level === 11
    );
    const agr9 = dirAcad.body.subjects.find(
      (s: { code: string; grade_level: number }) => s.code === 'AGR' && s.grade_level === 9
    );
    expect(geo11?.streamLabel).toBe('Social Science Stream');
    expect(agr9?.streamLabel).toBe('Natural Science Stream');

    const dirOverview = await dirAgent.get('/api/v1/director/overview-portal');
    const viceOverview = await viceAgent.get('/api/v1/director/vice-overview');
    expect(dirOverview.status).toBe(200);
    expect(dirOverview.body.academicStructure.totalClasses).toBe(100);
    expect(dirOverview.body.academicStructure.totalSubjects).toBe(64);
    expect(viceOverview.status).toBe(200);
    expect(viceOverview.body.academicStructure.totalClasses).toBe(100);
    expect(viceOverview.body.academicStructure.totalSubjects).toBe(64);
  });

  it('syncs Head Portal subject creation and class-teacher assignment directly to Teacher Portal and blocks Teacher from Head endpoints', async () => {
    const teacherForbiddenSubj = await teacherAgent
      .post('/api/v1/director/subjects')
      .set('x-csrf-token', teacherCsrf)
      .send({
        code: 'UNAUTH',
        name: 'Unauthorized',
        gradeLevel: 9,
        departmentId: '00000000-0000-0000-0000-000000000000',
      });
    expect(teacherForbiddenSubj.status).toBe(403);

    const acadRes = await dirAgent.get('/api/v1/director/academics');
    const deptId = acadRes.body.departments[0].id as string;
    const sec9Z = acadRes.body.sections.find((s: { name: string }) => s.name === '9Z');
    const tPortalBefore = await teacherAgent.get('/api/v1/portals/teacher');
    const teacherId = tPortalBefore.body.teacherProfile.id as string;
    expect(sec9Z).toBeTruthy();
    expect(tPortalBefore.body.schoolAcademicSummary.totalClasses).toBe(100);
    expect(tPortalBefore.body.schoolAcademicSummary.totalSubjects).toBe(64);

    // Director adds a new Ethiopian curriculum elective and assigns class 9Z to teacher.aykel
    const addSubj = await dirAgent
      .post('/api/v1/director/subjects')
      .set('x-csrf-token', dirCsrf)
      .send({
        code: 'ETHCS',
        name: 'Ethiopian Cultural Studies',
        departmentId: deptId,
        gradeLevel: 9,
      });
    expect(addSubj.status).toBe(201);
    const newSubjectId = addSubj.body.id as string;

    const assignRes = await dirAgent
      .post('/api/v1/director/sections/assign')
      .set('x-csrf-token', dirCsrf)
      .send({
        sectionId: sec9Z.id,
        subjectId: newSubjectId,
        teacherId,
        periodsPerWeek: 2,
        isHomeroom: false,
      });
    expect(assignRes.status).toBe(201);

    const tPortalAfter = await teacherAgent.get('/api/v1/portals/teacher');
    const metaAfter = await teacherAgent.get('/api/v1/academics/meta');
    expect(tPortalAfter.status).toBe(200);
    const found9Z = tPortalAfter.body.assignedClasses.find(
      (c: { section_name: string; subject_code: string }) =>
        c.section_name === '9Z' && c.subject_code === 'ETHCS'
    );
    expect(found9Z).toBeTruthy();
    expect(metaAfter.status).toBe(200);
    expect(metaAfter.body.summary.totalClasses).toBe(100);
    expect(metaAfter.body.summary.totalSubjects).toBe(65);
  });
});
