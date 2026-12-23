import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createDbClient, runMigrations, type DbClient } from '../db/connection.js';
import { seedDatabase } from '../db/seed.js';
import { createApp } from '../app.js';

describe('Semester Marks Submission — Validation, Notifications, Review & Gradebook Bounds', () => {
  let db: DbClient;
  let app: ReturnType<typeof createApp>;
  let schoolId = '';
  let teacherAgent: ReturnType<typeof request.agent>;
  let teacherCsrf = '';
  let dirAgent: ReturnType<typeof request.agent>;
  let dirCsrf = '';
  let directorUserId = '';
  let sectionId = '';
  let subjectId = '';
  let studentIds: string[] = [];

  const STAFF_PASS = process.env.SEED_STAFF_PASSWORD || 'Amhsms#Staff2026!Pass';
  const DIRECTOR_PASS = process.env.SEED_DIRECTOR_PASSWORD || 'Amhsms#Dir2026!Secure';

  beforeAll(async () => {
    db = await createDbClient({ inMemory: true });
    await runMigrations(db);
    const seed = await seedDatabase(db);
    schoolId = seed.schoolId;
    app = createApp(() => Promise.resolve(db));

    teacherAgent = request.agent(app);
    const tLogin = await teacherAgent.post('/api/v1/auth/login').send({
      username: 'teacher.aykel',
      password: STAFF_PASS,
    });
    expect(tLogin.status).toBe(200);
    teacherCsrf = tLogin.body.csrfToken as string;

    dirAgent = request.agent(app);
    const dLogin = await dirAgent.post('/api/v1/auth/login').send({
      username: 'director.aykel',
      password: DIRECTOR_PASS,
    });
    expect(dLogin.status).toBe(200);
    dirCsrf = dLogin.body.csrfToken as string;
    directorUserId = dLogin.body.user.id as string;

    const tPortal = await teacherAgent.get('/api/v1/portals/teacher');
    expect(tPortal.status).toBe(200);
    const assignment = tPortal.body.assignedClasses[0];
    sectionId = assignment.section_id as string;
    subjectId = assignment.subject_id as string;

    const stuRes = await db.query<{ id: string }>(
      `SELECT id FROM students
       WHERE school_id = $1 AND section_id = $2
         AND enrollment_status IN ('ENROLLED', 'NEW_ADMISSION', 'TRANSFERRED_IN')
       ORDER BY full_name ASC`,
      [schoolId, sectionId]
    );
    studentIds = stuRes.rows.map((r) => r.id);
    expect(studentIds.length).toBeGreaterThanOrEqual(2);
  }, 60000);

  afterAll(async () => {
    await db.close();
  });

  it('allows DRAFT roster initialization with empty entries, but rejects empty Submit to Head with specific detail', async () => {
    const draftRes = await teacherAgent
      .post('/api/v1/academics/semester-marks')
      .set('x-csrf-token', teacherCsrf)
      .send({
        sectionId,
        subjectId,
        academicYear: '2018 E.C.',
        semester: 'First Semester',
        examType: 'Midterm',
        status: 'DRAFT',
        entries: [],
      });
    expect(draftRes.status).toBe(200);
    expect(draftRes.body.ok).toBe(true);
    expect(draftRes.body.status).toBe('DRAFT');
    expect(typeof draftRes.body.sheetId).toBe('string');

    const emptySubmitRes = await teacherAgent
      .post('/api/v1/academics/semester-marks')
      .set('x-csrf-token', teacherCsrf)
      .send({
        sectionId,
        subjectId,
        academicYear: '2018 E.C.',
        semester: 'First Semester',
        examType: 'Midterm',
        status: 'SUBMITTED',
        entries: [],
      });
    expect(emptySubmitRes.status).toBe(400);
    expect(emptySubmitRes.body.code).toBe('VALIDATION_ERROR');
    expect(String(emptySubmitRes.body.detail)).toContain('Enter at least one student mark');

    const nullMarksSubmitRes = await teacherAgent
      .post('/api/v1/academics/semester-marks')
      .set('x-csrf-token', teacherCsrf)
      .send({
        sectionId,
        subjectId,
        academicYear: '2018 E.C.',
        semester: 'First Semester',
        examType: 'Midterm',
        status: 'SUBMITTED',
        entries: [{ studentId: studentIds[0], classwork: null, homework: null }],
      });
    expect(nullMarksSubmitRes.status).toBe(400);
    expect(nullMarksSubmitRes.body.code).toBe('VALIDATION_ERROR');
    expect(String(nullMarksSubmitRes.body.detail)).toContain('Enter at least one student mark');
  });

  it('returns specific row and component bounds when scores exceed allowed limits', async () => {
    const hwRes = await teacherAgent
      .post('/api/v1/academics/semester-marks')
      .set('x-csrf-token', teacherCsrf)
      .send({
        sectionId,
        subjectId,
        academicYear: '2018 E.C.',
        semester: 'First Semester',
        examType: 'Midterm',
        status: 'SUBMITTED',
        entries: [
          {
            studentId: studentIds[0],
            classwork: 18,
            homework: 15,
            quiz: 8,
            test: 16,
            midterm: 35,
          },
        ],
      });
    expect(hwRes.status).toBe(400);
    expect(hwRes.body.code).toBe('VALIDATION_ERROR');
    expect(String(hwRes.body.detail)).toContain('Row #1');
    expect(String(hwRes.body.detail)).toContain('Homework (0–10)');

    const finalExamRes = await teacherAgent
      .post('/api/v1/academics/semester-marks')
      .set('x-csrf-token', teacherCsrf)
      .send({
        sectionId,
        subjectId,
        academicYear: '2018 E.C.',
        semester: 'First Semester',
        examType: 'Final',
        status: 'SUBMITTED',
        entries: [
          {
            studentId: studentIds[0],
            classwork: 18,
            homework: 9,
            quiz: 8,
            test: 16,
            midterm: 45,
          },
        ],
      });
    expect(finalExamRes.status).toBe(400);
    expect(finalExamRes.body.code).toBe('VALIDATION_ERROR');
    expect(String(finalExamRes.body.detail)).toContain('Row #1');
    expect(String(finalExamRes.body.detail)).toContain('Final Exam (0–40)');
  });

  it('submits valid semester marks, notifies Director, logs audit event, approves, and blocks re-edits', async () => {
    const submitRes = await teacherAgent
      .post('/api/v1/academics/semester-marks')
      .set('x-csrf-token', teacherCsrf)
      .send({
        sectionId,
        subjectId,
        academicYear: '2018 E.C.',
        semester: 'Second Semester',
        examType: 'Final',
        status: 'SUBMITTED',
        entries: [
          {
            studentId: studentIds[0],
            classwork: 18,
            homework: 9,
            quiz: 9,
            test: 17,
            midterm: 36,
          },
          {
            studentId: studentIds[1],
            classwork: 15,
            homework: 8,
            quiz: 7,
            test: 15,
            midterm: 31,
          },
        ],
      });
    expect(submitRes.status).toBe(200);
    expect(submitRes.body.ok).toBe(true);
    expect(submitRes.body.status).toBe('SUBMITTED');
    const sheetId = submitRes.body.sheetId as string;

    const entriesRes = await dirAgent.get(`/api/v1/academics/semester-marks/${sheetId}/entries`);
    expect(entriesRes.status).toBe(200);
    expect(entriesRes.body.entries.length).toBeGreaterThanOrEqual(2);
    const s0Entry = entriesRes.body.entries.find((e: { student_id: string }) => e.student_id === studentIds[0]);
    expect(Number(s0Entry.total)).toBe(89);

    const auditRes = await db.query<{ action: string }>(
      `SELECT action FROM audit_logs WHERE school_id = $1 AND resource_id = $2 AND action = 'SEMESTER_MARKS_SUBMITTED'`,
      [schoolId, sheetId]
    );
    expect(auditRes.rows.length).toBe(1);

    const notifRes = await db.query<{ subject: string }>(
      `SELECT subject FROM notification_deliveries WHERE school_id = $1 AND recipient_user_id = $2 AND template_key = $3`,
      [schoolId, directorUserId, `semester_marks_submitted_${sheetId}`]
    );
    expect(notifRes.rows.length).toBe(1);

    const approveRes = await dirAgent
      .post(`/api/v1/academics/semester-marks/${sheetId}/review`)
      .set('x-csrf-token', dirCsrf)
      .send({ action: 'APPROVE' });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.status).toBe('APPROVED');

    const conflictRes = await teacherAgent
      .post('/api/v1/academics/semester-marks')
      .set('x-csrf-token', teacherCsrf)
      .send({
        sectionId,
        subjectId,
        academicYear: '2018 E.C.',
        semester: 'Second Semester',
        examType: 'Final',
        status: 'SUBMITTED',
        entries: [
          { studentId: studentIds[0], classwork: 20, homework: 10, quiz: 10, test: 20, midterm: 40 },
        ],
      });
    expect(conflictRes.status).toBe(409);
    expect(conflictRes.body.code).toBe('CONFLICT');
  });

  it('returns clear VALIDATION_ERROR detail when Continuous Assessment mark exceeds maxScore', async () => {
    const createRes = await teacherAgent
      .post('/api/v1/academics/gradebook/assessments')
      .set('x-csrf-token', teacherCsrf)
      .send({
        sectionId,
        subjectId,
        term: 'Semester 2',
        title: 'Unit 3 Quiz',
        assessmentType: 'QUIZ',
        maxScore: 20,
        weightPct: 5,
      });
    expect(createRes.status).toBe(201);
    const assessmentId = createRes.body.id as string;

    const badMarksRes = await teacherAgent
      .post(`/api/v1/academics/gradebook/assessments/${assessmentId}/marks`)
      .set('x-csrf-token', teacherCsrf)
      .send({
        entries: [{ studentId: studentIds[0], score: 25 }],
      });
    expect(badMarksRes.status).toBe(400);
    expect(badMarksRes.body.code).toBe('VALIDATION_ERROR');
    expect(String(badMarksRes.body.detail)).toContain('exceeds maximum possible score');
  });
});
