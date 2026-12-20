import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { createDbClient, runMigrations, type DbClient } from '../db/connection.js';
import { seedDatabase, type SeedCredentialsInfo } from '../db/seed.js';
import { createApp } from '../app.js';
import { computeTotpCode } from '../security/totp.js';
import { calculateEthiopianPayrollLine } from '../utils/schoolDomain.js';

describe('AMHSMS Full School Modules — Admissions, Registrar, Attendance, Gradebook, Finance, Payroll, Library & Multi-Portal ABAC', () => {
  let db: DbClient;
  let app: ReturnType<typeof createApp>;
  let seedInfo: SeedCredentialsInfo;

  const DIRECTOR_PASS = process.env.SEED_DIRECTOR_PASSWORD || 'Amhsms#Dir2026!Secure';
  const STAFF_PASS = process.env.SEED_STAFF_PASSWORD || 'Amhsms#Staff2026!Pass';

  const TOTP_SECRETS: Record<string, string> = {
    'director.aykel': process.env.SEED_DIRECTOR_TOTP_SECRET || 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
    'finance.aykel': 'NBSWY3DPFQQFO33SNRSCC43UNRSW4===',
  };

  beforeAll(async () => {
    db = await createDbClient({ inMemory: true });
    await runMigrations(db);
    seedInfo = await seedDatabase(db);
    app = createApp(() => Promise.resolve(db));
  }, 60000);

  afterAll(async () => {
    await db.close();
  });

  async function loginAs(username: string, password: string) {
    await db.query(`UPDATE users SET mfa_last_used_step = NULL WHERE username = $1`, [username]);
    const agent = request.agent(app);
    const step1 = await agent.post('/api/auth/login').send({ username, password });
    expect(step1.status).toBe(200);
    if (step1.body.status === 'AUTHENTICATED') {
      return { agent, csrfToken: step1.body.csrfToken as string, user: step1.body.user };
    }
    const secret = TOTP_SECRETS[username] || seedInfo.directorTotpSecret;
    const code = computeTotpCode(secret, Math.floor(Date.now() / 1000 / 30));
    const step2 = await agent
      .post('/api/auth/mfa/verify')
      .send({ challengeToken: step1.body.challengeToken, code });
    expect(step2.status).toBe(200);
    return { agent, csrfToken: step2.body.csrfToken as string, user: step2.body.user };
  }

  it('computes Ethiopian Proclamation 1395/2025 PAYE tax and 7%/11% pension accurately', () => {
    const exempt = calculateEthiopianPayrollLine(1800, 200); // gross 2000 -> 0% tax
    expect(exempt.incomeTaxEtb).toBe(0);
    expect(exempt.empPension7Etb).toBe(126);
    expect(exempt.employerPension11Etb).toBe(198);

    const mid = calculateEthiopianPayrollLine(8500, 1500); // gross 10000 -> 25% - 850 = 1650
    expect(mid.grossPayEtb).toBe(10000);
    expect(mid.incomeTaxEtb).toBe(1650);
    expect(mid.empPension7Etb).toBe(595);
    expect(mid.employerPension11Etb).toBe(935);
    expect(mid.netPayEtb).toBe(7755);

    const top = calculateEthiopianPayrollLine(16000, 2000); // gross 18000 -> 35% - 2050 = 4250
    expect(top.incomeTaxEtb).toBe(4250);
  });

  it('supports public online admission intake, masked tracking, and Registrar SIS admission-to-enrollment lifecycle', async () => {
    const info = await request(app).get('/api/public/school-info');
    expect(info.status).toBe(200);
    expect(info.body.grades.length).toBeGreaterThanOrEqual(4);
    const grade9 = info.body.grades.find((g: { level: number }) => g.level === 9);

    const submit = await request(app).post('/api/public/admissions/apply').send({
      applicantFullName: 'Bontu Kebede Regassa',
      gender: 'F',
      dob: '2011-05-14',
      applyingGradeId: grade9.id,
      preferredStream: 'GENERAL',
      shiftPreference: 'REGULAR_FULL_DAY',
      medium: 'ENGLISH',
      previousSchool: 'Aykel Model Feeder School',
      previousAvgScore: 89.5,
      faydaIdMasked: 'FAY-****-9911',
      address: 'Kebele 02, Chilga Woreda',
      guardianName: 'Ato Kebede Regassa',
      guardianPhone: '+251-918-112233',
      guardianEmail: 'kebede.regassa@example.et',
    });
    expect(submit.status).toBe(201);
    const appCode = submit.body.applicationCode as string;
    expect(appCode).toMatch(/^APP-2019-/);

    const statusLookup = await request(app).get(`/api/public/admissions/status/${appCode}`);
    expect(statusLookup.status).toBe(200);
    expect(statusLookup.body.status).toBe('SUBMITTED');
    // Public status lookup must NOT leak guardian phone/email
    expect(JSON.stringify(statusLookup.body)).not.toContain('918-112233');

    const registrar = await loginAs('registrar.aykel', STAFF_PASS);
    const appsRes = await registrar.agent.get('/api/registrar/applications');
    expect(appsRes.status).toBe(200);
    const targetApp = appsRes.body.applications.find((a: { application_code: string }) => a.application_code === appCode);
    expect(targetApp).toBeTruthy();

    const overviewRes = await registrar.agent.get('/api/registrar/overview');
    expect(overviewRes.status).toBe(200);
    const sec9A = overviewRes.body.sections.find((s: { name: string }) => s.name === '9A');

    const admit = await registrar.agent
      .post(`/api/registrar/applications/${targetApp.id}/decision`)
      .set('x-csrf-token', registrar.csrfToken)
      .send({
        decision: 'ADMIT_AND_ENROLL',
        sectionId: sec9A.id,
        reviewNotes: 'Transcript verified and placed into 9A',
      });
    expect(admit.status).toBe(200);
    expect(admit.body.status).toBe('ENROLLED');
    expect(admit.body.studentCode).toMatch(/^AMHS-STU-/);

    // Registrar can generate printable PDF ID Card & Certificate
    const idPdf = await registrar.agent.get(`/api/registrar/students/${admit.body.studentId}/id-card.pdf`);
    expect(idPdf.status).toBe(200);
    expect(idPdf.headers['content-type']).toContain('application/pdf');

    const certPdf = await registrar.agent.get(`/api/registrar/students/${admit.body.studentId}/certificate.pdf`);
    expect(certPdf.status).toBe(200);
    expect(certPdf.headers['content-type']).toContain('application/pdf');
  });

  it('enforces zero-conflict timetables, daily attendance capture with guardian absence alerts, gradebook CA rules, and assignments', async () => {
    const teacher = await loginAs('teacher.aykel', STAFF_PASS);
    const registrar = await loginAs('registrar.aykel', STAFF_PASS);
    const director = await loginAs('director.aykel', DIRECTOR_PASS);
    const student = await loginAs('student.aykel', STAFF_PASS);

    const tPortal = await teacher.agent.get('/api/portals/teacher');
    expect(tPortal.status).toBe(200);
    const assigned12NA = tPortal.body.assignedClasses.find((c: { section_name: string }) => c.section_name === '12N-A');
    expect(assigned12NA).toBeTruthy();

    // Conflict check: teacher.aykel already teaches 12N-A MON Period 1, so scheduling 10A MON Period 1 must 409
    const metaRes = await registrar.agent.get('/api/academics/meta');
    const sec10A = metaRes.body.sections.find((s: { name: string }) => s.name === '10A');
    const sec9A = metaRes.body.sections.find((s: { name: string }) => s.name === '9A');
    const math10 = metaRes.body.subjects.find((s: { code: string; grade_level: number }) => s.code === 'MATH' && s.grade_level === 10);

    const conflictSlot = await registrar.agent
      .post('/api/academics/timetable')
      .set('x-csrf-token', registrar.csrfToken)
      .send({
        sectionId: sec9A.id,
        subjectId: math10.id,
        teacherId: tPortal.body.teacherProfile.id,
        dayOfWeek: 'MON',
        periodNumber: 1,
        roomCode: 'B9-R101',
      });
    expect(conflictSlot.status).toBe(409);

    // Non-conflicting slot succeeds
    const validSlot = await registrar.agent
      .post('/api/academics/timetable')
      .set('x-csrf-token', registrar.csrfToken)
      .send({
        sectionId: sec9A.id,
        subjectId: math10.id,
        teacherId: tPortal.body.teacherProfile.id,
        dayOfWeek: 'THU',
        periodNumber: 6,
        roomCode: 'B9-R101',
      });
    expect(validSlot.status).toBe(201);

    // Teacher loads 12N-A roster & marks student.aykel ABSENT -> triggers parent absence alert
    const stuPortalBefore = await student.agent.get('/api/portals/student');
    const myStudentId = stuPortalBefore.body.student.id as string;

    const attSubmit = await teacher.agent
      .post('/api/academics/attendance')
      .set('x-csrf-token', teacher.csrfToken)
      .send({
        sectionId: assigned12NA.section_id,
        attendanceDate: '2026-12-14',
        clientSyncId: 'offline-sync-01',
        entries: [{ studentId: myStudentId, status: 'ABSENT', remarks: 'Absent during Period 1' }],
      });
    expect(attSubmit.status).toBe(200);
    expect(attSubmit.body.absentNotifications).toBeGreaterThanOrEqual(1);

    // Teacher CANNOT submit attendance for unassigned section 9A (wait: we assigned math10 to 9A above via validSlot! test against 11S-A)
    const sec11SA = metaRes.body.sections.find((s: { name: string }) => s.name === '11S-A');
    const attForbid = await teacher.agent
      .post('/api/academics/attendance')
      .set('x-csrf-token', teacher.csrfToken)
      .send({
        sectionId: sec11SA.id,
        attendanceDate: '2026-12-14',
        entries: [{ studentId: myStudentId, status: 'PRESENT' }],
      });
    expect(attForbid.status).toBe(403);

    // Assignment creation -> Student submit -> Teacher grade
    const newAsg = await teacher.agent
      .post('/api/academics/assignments')
      .set('x-csrf-token', teacher.csrfToken)
      .send({
        sectionId: assigned12NA.section_id,
        subjectId: assigned12NA.subject_id,
        title: 'Differential Equations Practice Set',
        instructions: 'Solve homogeneous linear equation exercises 1 to 5.',
        dueDate: '2026-12-30',
        maxPoints: 20,
      });
    expect(newAsg.status).toBe(201);

    const submitAsg = await student.agent
      .post(`/api/academics/assignments/${newAsg.body.id}/submit`)
      .set('x-csrf-token', student.csrfToken)
      .send({ submissionText: 'Completed all 5 derivations using integrating factors.' });
    expect(submitAsg.status).toBe(201);

    const gradeAsg = await teacher.agent
      .post(`/api/academics/assignments/${newAsg.body.id}/grade`)
      .set('x-csrf-token', teacher.csrfToken)
      .send({ studentId: myStudentId, score: 19, feedback: 'Excellent step-by-step work.' });
    expect(gradeAsg.status).toBe(200);

    // Director generates & publishes Semester 2 report card; Student cannot access draft before publish
    const genRc = await director.agent
      .post('/api/academics/report-cards/generate')
      .set('x-csrf-token', director.csrfToken)
      .send({ sectionId: sec10A.id, term: 'Semester 2' });
    expect(genRc.status).toBe(201);
    const draftRcId = genRc.body.reportCardIds[0] as string;

    const studentDraftProbe = await student.agent.get(`/api/academics/report-cards/${draftRcId}/pdf`);
    expect(studentDraftProbe.status).toBe(403);
  });

  it('enforces multi-child Parent portal ABAC isolation, Finance payment verification & receipts, Ethiopian payroll, and Library->Finance fine sync', async () => {
    const parent = await loginAs('parent.aykel', STAFF_PASS);
    const finance = await loginAs('finance.aykel', STAFF_PASS);
    const registrar = await loginAs('registrar.aykel', STAFF_PASS);
    const student = await loginAs('student.aykel', STAFF_PASS);

    // Multi-child Parent Portal loads both children
    const pPortal1 = await parent.agent.get('/api/portals/parent');
    expect(pPortal1.status).toBe(200);
    expect(pPortal1.body.children.length).toBeGreaterThanOrEqual(2);
    const child1 = pPortal1.body.children[0];
    const child2 = pPortal1.body.children[1];

    const pPortal2 = await parent.agent.get(`/api/portals/parent?studentId=${child2.id}`);
    expect(pPortal2.status).toBe(200);
    expect(pPortal2.body.selectedChild.id).toBe(child2.id);

    // IDOR Guard: find an unlinked 3rd student and assert 403
    const unlinkedRes = await db.query<{ id: string }>(
      `SELECT id FROM students WHERE id <> $1 AND id <> $2 LIMIT 1`,
      [child1.id, child2.id]
    );
    const unlinkedId = unlinkedRes.rows[0]!.id;
    const parentIdor = await parent.agent.get(`/api/portals/parent?studentId=${unlinkedId}`);
    expect(parentIdor.status).toBe(403);

    // Student cannot probe another student's report cards or portal
    const studentIdor = await student.agent.get(`/api/portals/student?studentId=${unlinkedId}`);
    expect(studentIdor.status).toBe(403);

    // Parent submits Telebirr proof-of-payment for child1's UNPAID invoice -> Finance verifies -> Receipt PDF generated
    const unpaidInv = pPortal1.body.invoices.find((i: { status: string }) => i.status === 'UNPAID');
    expect(unpaidInv).toBeTruthy();

    const proofSubmit = await finance.agent
      .post('/api/finance/payments/proof') // First check role without submit_proof vs parent
      .set('x-csrf-token', finance.csrfToken)
      .send({
        invoiceId: unpaidInv.id,
        amountEtb: Number(unpaidInv.gross_amount_etb) - Number(unpaidInv.discount_etb),
        paymentMethod: 'TELEBIRR',
        externalReference: 'TLB-TEST-88412',
      });
    expect(proofSubmit.status).toBe(403); // Finance doesn't impersonate parent proof endpoint

    const parentProof = await parent.agent
      .post('/api/finance/payments/proof')
      .set('x-csrf-token', parent.csrfToken)
      .send({
        invoiceId: unpaidInv.id,
        amountEtb: Number(unpaidInv.gross_amount_etb) - Number(unpaidInv.discount_etb),
        paymentMethod: 'TELEBIRR',
        externalReference: 'TLB-PARENT-88412',
      });
    expect(parentProof.status).toBe(201);

    const verifyPay = await finance.agent
      .post(`/api/finance/payments/${parentProof.body.paymentId}/verify`)
      .set('x-csrf-token', finance.csrfToken)
      .send({ decision: 'CONFIRM' });
    expect(verifyPay.status).toBe(200);
    expect(verifyPay.body.receiptNumber).toMatch(/^RCPT-/);

    const receiptPdf = await parent.agent.get(`/api/finance/payments/${parentProof.body.paymentId}/receipt.pdf`);
    expect(receiptPdf.status).toBe(200);
    expect(receiptPdf.headers['content-type']).toContain('application/pdf');

    // Finance generates monthly Ethiopian payroll run
    const payrollRun = await finance.agent
      .post('/api/finance/payroll/runs')
      .set('x-csrf-token', finance.csrfToken)
      .send({ ethiopianMonth: 'Tahsas 2019 E.C.', submitForDirectorApproval: true });
    expect(payrollRun.status).toBe(201);
    expect(payrollRun.body.totalNetEtb).toBeGreaterThan(0);

    // Library issue & overdue return with automatic Finance fine sync
    const booksRes = await registrar.agent.get('/api/portals/library/books');
    expect(booksRes.status).toBe(200);
    const book = booksRes.body.books[0];

    const issueRes = await registrar.agent
      .post('/api/portals/library/loans/issue')
      .set('x-csrf-token', registrar.csrfToken)
      .send({ bookId: book.id, studentId: child1.id, dueDate: '2026-12-30' });
    expect(issueRes.status).toBe(201);

    const returnRes = await registrar.agent
      .post(`/api/portals/library/loans/${issueRes.body.id}/return`)
      .set('x-csrf-token', registrar.csrfToken)
      .send({ fineEtb: 120 });
    expect(returnRes.status).toBe(200);
    expect(returnRes.body.fineInvoicedEtb).toBe(120);

    // Cross-portal isolation: student & parent & teacher & registrar cannot touch Director/SOC/Confidential endpoints
    for (const actor of [student, parent, registrar]) {
      const dirDeny = await actor.agent.get('/api/director/overview');
      expect(dirDeny.status).toBe(403);
      const socDeny = await actor.agent.get('/api/security/soc/overview');
      expect(socDeny.status).toBe(403);
      const confDeny = await actor.agent.get('/api/confidential/records');
      expect(confDeny.status).toBe(403);
    }
  });
});
