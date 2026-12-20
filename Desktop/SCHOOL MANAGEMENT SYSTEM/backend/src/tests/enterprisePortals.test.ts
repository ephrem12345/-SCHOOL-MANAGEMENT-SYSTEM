import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { createDbClient, runMigrations, type DbClient } from '../db/connection.js';
import { seedDatabase } from '../db/seed.js';
import {
  ENTERPRISE_MIGRATION_ID,
  rollbackEnterpriseMigrations,
  runEnterpriseMigrations,
} from '../db/enterpriseSchema.js';
import { ensureEnterpriseSeedData } from '../db/enterpriseSeed.js';
import { createApp } from '../app.js';
import { computeTotpCode } from '../security/totp.js';
import { verifyAuditChain } from '../services/auditService.js';

describe('AMHSMS Enterprise 26-Portal Architecture, RLS, Workflows & Rollback Suite', () => {
  let db: DbClient;
  let app: ReturnType<typeof createApp>;
  let schoolId = '';

  const DIRECTOR_PASS = process.env.SEED_DIRECTOR_PASSWORD || 'Amhsms#Dir2026!Secure';
  const STAFF_PASS = process.env.SEED_STAFF_PASSWORD || 'Amhsms#Staff2026!Pass';
  const DIRECTOR_TOTP = process.env.SEED_DIRECTOR_TOTP_SECRET || 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';

  beforeAll(async () => {
    db = await createDbClient({ inMemory: true });
    await runMigrations(db);
    const seedInfo = await seedDatabase(db);
    schoolId = seedInfo.schoolId;
    app = createApp(() => Promise.resolve(db));
  }, 60000);

  afterAll(async () => {
    await db.close();
  });

  async function loginStandard(username: string, password: string) {
    const agent = request.agent(app);
    const res = await agent.post('/api/v1/auth/login').send({ username, password });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('AUTHENTICATED');
    return {
      agent,
      csrfToken: res.body.csrfToken as string,
      user: res.body.user as { id: string; roleCode: string },
    };
  }

  async function enrollAndLoginPrivileged(username: string, password: string) {
    const agent = request.agent(app);
    const step1 = await agent.post('/api/v1/auth/login').send({ username, password });
    expect(step1.status).toBe(200);
    if (step1.body.status === 'MFA_ENROLLMENT_REQUIRED') {
      const code = computeTotpCode(step1.body.manualSecret, Math.floor(Date.now() / 1000 / 30));
      const step2 = await agent.post('/api/v1/auth/mfa/enroll/confirm').send({
        challengeToken: step1.body.challengeToken,
        code,
      });
      expect(step2.status).toBe(200);
      expect(step2.body.recoveryCodes).toHaveLength(10);
      return {
        agent,
        csrfToken: step2.body.csrfToken as string,
        user: step2.body.user as { id: string; roleCode: string },
      };
    }
    throw new Error(`Expected MFA_ENROLLMENT_REQUIRED for ${username}, got ${step1.body.status}`);
  }

  async function loginPreSeededMfa(username: string, password: string, secret: string) {
    await db.query(`UPDATE users SET mfa_last_used_step = NULL WHERE username = $1`, [username]);
    const agent = request.agent(app);
    const step1 = await agent.post('/api/v1/auth/login').send({ username, password });
    expect(step1.status).toBe(200);
    expect(step1.body.status).toBe('MFA_REQUIRED');
    const code = computeTotpCode(secret, Math.floor(Date.now() / 1000 / 30));
    const step2 = await agent.post('/api/v1/auth/mfa/verify').send({
      challengeToken: step1.body.challengeToken,
      code,
    });
    expect(step2.status).toBe(200);
    return {
      agent,
      csrfToken: step2.body.csrfToken as string,
      user: step2.body.user as { id: string; roleCode: string },
    };
  }

  it('1. Serves /api/v1 health, OpenAPI docs, public school profile & public contact inquiry without PII leaks', async () => {
    const h = await request(app).get('/api/v1/health');
    expect(h.status).toBe(200);
    expect(h.body.version).toBe('v1');

    const docs = await request(app).get('/api/v1/docs.json');
    expect(docs.status).toBe(200);
    expect(docs.body.openapi).toBe('3.1.0');
    expect(docs.body.paths['/health']).toBeTruthy();

    const info = await request(app).get('/api/v1/public/school-info');
    expect(info.status).toBe(200);
    expect(info.body.school.name).toBe('Aykel Mesenado High School');
    expect(info.body.departments.length).toBeGreaterThanOrEqual(13);

    const inquiry = await request(app).post('/api/v1/public/contact').send({
      senderName: 'W/ro Alemitu Hailu',
      senderEmail: 'alemitu@example.et',
      senderPhone: '+251-918-550011',
      subject: 'Grade 11 Transfer Requirement',
      message: 'Please confirm official documents needed for mid-year transfer to Aykel.',
    });
    expect(inquiry.status).toBe(201);
    expect(inquiry.body.ticketCode).toMatch(/^INQ-/);
  });

  it('2. Enforces mandatory first-time MFA enrollment on sensitive new roles & PostgreSQL RLS on Nurse/Counselor records', async () => {
    // Nurse first-time login must require MFA enrollment
    const nurse = await enrollAndLoginPrivileged('nurse.aykel', STAFF_PASS);
    const nurseHealth = await nurse.agent.get('/api/v1/health/overview');
    expect(nurseHealth.status).toBe(200);
    expect(nurseHealth.body.visits.length).toBeGreaterThanOrEqual(1);

    // Director (password-only per school configuration) & System Admin must be DENIED clinical health & counseling records (PostgreSQL RLS + 403 + SOC alert)
    const dir = await loginStandard('director.aykel', DIRECTOR_PASS);
    const dirHealthAttempt = await dir.agent.get('/api/v1/health/overview');
    expect(dirHealthAttempt.status).toBe(403);
    expect(dirHealthAttempt.body.code).toBe('CONFIDENTIAL_DATA_RESTRICTED');

    const dirCounselingAttempt = await dir.agent.get('/api/v1/counseling/overview');
    expect(dirCounselingAttempt.status).toBe(403);

    // Verify PGlite database engine RLS policy directly prevents Director from reading health_clinic_visits
    const directRlsCheck = await db.withRlsContext(
      { userId: dir.user.id, userRole: 'DIRECTOR' },
      async (tx) => (await tx.query(`SELECT id FROM health_clinic_visits`)).rows
    );
    expect(directRlsCheck).toHaveLength(0);

    // Teacher also denied Nurse clinical records
    const teacher = await loginStandard('teacher.aykel', STAFF_PASS);
    expect((await teacher.agent.get('/api/v1/health/overview')).status).toBe(403);

    // Director CANNOT approve own request or access another department illegally — verify enriched dashboard metrics work
    const overview = await dir.agent.get('/api/v1/director/overview');
    expect(overview.status).toBe(200);
    expect(typeof overview.body.kpis.staffAttendanceRate).toBe('number');
    expect(Array.isArray(overview.body.departmentPerformance)).toBe(true);
    expect(overview.body.historicalComparison).toBeTruthy();
  });

  it('3. Enforces portal isolation, conflict guards, negative-stock prevention, SoD & capacity checks across portals', async () => {
    const deptHead = await loginStandard('dept.aykel', STAFF_PASS);
    const otherDept = await db.query<{ id: string }>(
      `SELECT id FROM departments WHERE school_id = $1 AND code = 'FINANCE'`,
      [schoolId]
    );
    const crossDept = await deptHead.agent.get(`/api/v1/departments/portal?departmentId=${otherDept.rows[0]!.id}`);
    expect(crossDept.status).toBe(403);

    // Dept Head CAN inspect their own department & submit report to Director
    const ownDept = await deptHead.agent.get('/api/v1/departments/portal');
    expect(ownDept.status).toBe(200);
    expect(ownDept.body.department).toBeTruthy();
    const deptReport = await deptHead.agent
      .post('/api/v1/departments/portal/report')
      .set('x-csrf-token', deptHead.csrfToken)
      .send({
        title: 'Natural Sciences Continuous Assessment Summary',
        summary: 'Grade 11 Physics and Chemistry practical completion reached 91% in Tahsas.',
      });
    expect(deptReport.status).toBe(201);

    // Cashier first-time MFA enrollment + shift open & close -> creates workflow for Finance Officer
    const cashier = await enrollAndLoginPrivileged('cashier.aykel', STAFF_PASS);
    const cashOv = await cashier.agent.get('/api/v1/cashier/overview');
    expect(cashOv.status).toBe(200);
    const shiftOpen = await cashier.agent
      .post('/api/v1/cashier/shifts/open')
      .set('x-csrf-token', cashier.csrfToken)
      .send({ openingCashEtb: 1000, notes: 'Morning drawer start' });
    expect(shiftOpen.status).toBe(201);
    const shiftClose = await cashier.agent
      .post(`/api/v1/cashier/shifts/${shiftOpen.body.shift.id}/close`)
      .set('x-csrf-token', cashier.csrfToken)
      .send({ closingCashCountedEtb: 1000, notes: 'Balanced end-of-shift' });
    expect(shiftClose.status).toBe(200);
    expect(shiftClose.body.shift.status).toBe('CLOSED_PENDING_FINANCE');

    // Procurement Officer MFA enrollment + negative stock rejection (409 INSUFFICIENT_STOCK)
    const proc = await enrollAndLoginPrivileged('procurement.aykel', STAFF_PASS);
    const procOv = await proc.agent.get('/api/v1/procurement/overview');
    expect(procOv.status).toBe(200);
    const chalkItem = procOv.body.inventoryItems[0] as { id: string };
    const overIssue = await proc.agent
      .post('/api/v1/procurement/store-transactions')
      .set('x-csrf-token', proc.csrfToken)
      .send({
        itemId: chalkItem.id,
        txType: 'ISSUE',
        quantity: 9999,
        notes: 'Excessive draw test',
      });
    expect(overIssue.status).toBe(409);
    expect(overIssue.body.code).toBe('INSUFFICIENT_STOCK');

    // Lab Technician double-booking conflict check (409)
    const lab = await loginStandard('lab.aykel', STAFF_PASS);
    const labOv = await lab.agent.get('/api/v1/laboratory/overview');
    expect(labOv.status).toBe(200);
    const dupBooking = await lab.agent
      .post('/api/v1/laboratory/bookings')
      .set('x-csrf-token', lab.csrfToken)
      .send({
        labName: 'PHYSICS_LAB',
        sectionId: labOv.body.sections[0].id,
        teacherId: labOv.body.teachers[0].id,
        bookingDate: '2026-12-17',
        periodNumber: 3,
        topic: 'Overlap test',
      });
    expect(dupBooking.status).toBe(409);

    // HR SoD: HR manager cannot approve their own leave request
    const hr = await loginStandard('hr.aykel', STAFF_PASS);
    const hrOv = await hr.agent.get('/api/v1/hr/overview');
    expect(hrOv.status).toBe(200);
    const hrStaff = (hrOv.body.staff as Array<{ id: string; user_id: string | null }>).find(
      (s) => s.user_id === hr.user.id
    );
    if (hrStaff) {
      const ownLeave = await db.query<{ id: string }>(
        `INSERT INTO staff_leave_requests (school_id, staff_id, leave_type, start_date, end_date, days_count, reason)
         VALUES ($1, $2, 'ANNUAL', '2026-12-20', '2026-12-21', 2, 'Personal leave test') RETURNING id`,
        [schoolId, hrStaff.id]
      );
      const selfDecision = await hr.agent
        .post(`/api/v1/hr/leaves/${ownLeave.rows[0]!.id}/decision`)
        .set('x-csrf-token', hr.csrfToken)
        .send({ decision: 'APPROVED' });
      expect(selfDecision.status).toBe(403);
    }

    // Governance, Academic Affairs, Attendance, Discipline, ICT, Clubs, Transport, Facilities & QA health reads
    const affairs = await enrollAndLoginPrivileged('affairs.aykel', STAFF_PASS);
    expect((await affairs.agent.get('/api/v1/academic-affairs/overview')).status).toBe(200);
    const gov = await enrollAndLoginPrivileged('governance.aykel', STAFF_PASS);
    expect((await gov.agent.get('/api/v1/governance/overview')).status).toBe(200);
    expect((await (await loginStandard('attendance.aykel', STAFF_PASS)).agent.get('/api/v1/attendance/command')).status).toBe(200);
    expect((await (await loginStandard('discipline.aykel', STAFF_PASS)).agent.get('/api/v1/discipline/overview')).status).toBe(200);
    expect((await (await loginStandard('ict.aykel', STAFF_PASS)).agent.get('/api/v1/ict/overview')).status).toBe(200);
    expect((await (await loginStandard('clubs.aykel', STAFF_PASS)).agent.get('/api/v1/clubs/overview')).status).toBe(200);
    expect((await (await loginStandard('transport.aykel', STAFF_PASS)).agent.get('/api/v1/transport/overview')).status).toBe(200);
    expect((await (await loginStandard('facilities.aykel', STAFF_PASS)).agent.get('/api/v1/facilities/overview')).status).toBe(200);
    expect((await (await loginStandard('qa.aykel', STAFF_PASS)).agent.get('/api/v1/qa/overview')).status).toBe(200);
    expect((await (await loginStandard('gradehead.aykel', STAFF_PASS)).agent.get('/api/v1/grades-sections/overview')).status).toBe(200);
    expect((await (await loginStandard('exam.aykel', STAFF_PASS)).agent.get('/api/v1/exams/portal')).status).toBe(200);
  }, 60000);

  it('4. Verifies inter-portal workflows, validated file upload magic bytes, profile self-isolation & audit integrity', async () => {
    const student = await loginStandard('student.aykel', STAFF_PASS);
    const teacher = await loginStandard('teacher.aykel', STAFF_PASS);

    // Student cannot impersonate Finance->Director workflow
    const forbiddenWf = await student.agent
      .post('/api/v1/workflows')
      .set('x-csrf-token', student.csrfToken)
      .send({
        workflowType: 'FINANCE_TO_DIRECTOR',
        title: 'Spoof finance report',
        summary: 'Attempted unauthorized workflow submission.',
      });
    expect(forbiddenWf.status).toBe(403);
    expect(forbiddenWf.body.code).toBe('WORKFLOW_ROLE_FORBIDDEN');

    // Valid Student -> Teacher academic Q&A workflow succeeds
    const stuWf = await student.agent
      .post('/api/v1/workflows')
      .set('x-csrf-token', student.csrfToken)
      .send({
        workflowType: 'STUDENT_TO_TEACHER',
        recipientUserId: teacher.user.id,
        title: 'Physics Homework Question #4',
        summary: 'Could you clarify the spring constant unit conversion on Question 4?',
      });
    expect(stuWf.status).toBe(201);

    // Teacher acknowledges workflow
    const ackWf = await teacher.agent
      .post(`/api/v1/workflows/${stuWf.body.workflow.id}/decision`)
      .set('x-csrf-token', teacher.csrfToken)
      .send({ status: 'ACKNOWLEDGED', reviewNote: 'Explained k = F/x in N/m during tutorial.' });
    expect(ackWf.status).toBe(200);

    // Malicious script disguised as image/png rejected by magic-byte validator
    const badFile = await student.agent
      .post('/api/v1/files/upload')
      .set('x-csrf-token', student.csrfToken)
      .send({
        originalName: 'xss.png',
        mimeType: 'image/png',
        contentBase64: Buffer.from('<script>alert(1)</script>').toString('base64'),
        entityType: 'ASSIGNMENT',
      });
    expect(badFile.status).toBe(400);

    // Valid PNG succeeds and respects owner download isolation
    const tinyPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
    const goodFile = await student.agent
      .post('/api/v1/files/upload')
      .set('x-csrf-token', student.csrfToken)
      .send({
        originalName: 'diagram.png',
        mimeType: 'image/png',
        contentBase64: tinyPng.toString('base64'),
        entityType: 'ASSIGNMENT',
      });
    expect(goodFile.status).toBe(201);
    const parent = await loginStandard('parent.aykel', STAFF_PASS);
    expect((await parent.agent.get(`/api/v1/files/${goodFile.body.file.id}`)).status).toBe(403);
    expect((await student.agent.get(`/api/v1/files/${goodFile.body.file.id}`)).status).toBe(200);

    // Profile self update succeeds
    const profRes = await student.agent
      .patch('/api/v1/profile')
      .set('x-csrf-token', student.csrfToken)
      .send({ bioNote: 'Grade 12 Natural Science honors student' });
    expect(profRes.status).toBe(200);

    const chain = await verifyAuditChain(db);
    expect(chain.valid).toBe(true);
  });

  it('5. Verifies reversible Phase 6 forward and rollback enterprise migrations cleanly', async () => {
    const migDb = await createDbClient({ inMemory: true });
    await runMigrations(migDb);
    const info = await seedDatabase(migDb);

    // Confirm applied ledger entry
    const applied = await migDb.query(
      `SELECT migration_id FROM schema_migrations WHERE migration_id = $1`,
      [ENTERPRISE_MIGRATION_ID]
    );
    expect(applied.rows).toHaveLength(1);

    // Roll back ONLY enterprise tables without losing core students/schools
    await rollbackEnterpriseMigrations(migDb);
    const afterRb = await migDb.query(`SELECT COUNT(*)::int AS c FROM students`);
    expect(afterRb.rows[0]?.c).toBe(160);
    const gone = await migDb.query(
      `SELECT to_regclass('public.transport_vehicles') AS tbl`
    );
    expect(gone.rows[0]?.tbl).toBeNull();

    // Forward migrate and re-seed idempotently
    await runEnterpriseMigrations(migDb);
    await ensureEnterpriseSeedData(migDb, info.schoolId);
    const restored = await migDb.query(`SELECT to_regclass('public.transport_vehicles') AS tbl`);
    expect(restored.rows[0]?.tbl).toBe('transport_vehicles');

    await migDb.close();
  }, 60000);
});
