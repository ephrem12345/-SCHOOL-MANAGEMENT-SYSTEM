import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createDbClient, runMigrations, type DbClient } from '../db/connection.js';
import { seedDatabase } from '../db/seed.js';
import { createApp } from '../app.js';

describe('Teacher Portal Attendance — Sessions, Draft/Submit, 50% Alert, Reports & PDF Export', () => {
  let db: DbClient;
  let app: ReturnType<typeof createApp>;
  let schoolId = '';
  let teacherAgent: ReturnType<typeof request.agent>;
  let teacherCsrf = '';
  let dirAgent: ReturnType<typeof request.agent>;
  let dirCsrf = '';
  let assignedSectionId = '';
  let unassignedSectionId = '';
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
    const login = await teacherAgent.post('/api/v1/auth/login').send({
      username: 'teacher.aykel',
      password: STAFF_PASS,
    });
    expect(login.status).toBe(200);
    expect(login.body.status).toBe('AUTHENTICATED');
    teacherCsrf = login.body.csrfToken as string;

    dirAgent = request.agent(app);
    const dirLogin = await dirAgent.post('/api/v1/auth/login').send({
      username: 'director.aykel',
      password: DIRECTOR_PASS,
    });
    expect(dirLogin.status).toBe(200);
    expect(dirLogin.body.status).toBe('AUTHENTICATED');
    dirCsrf = dirLogin.body.csrfToken as string;

    const tPortal = await teacherAgent.get('/api/v1/portals/teacher');
    expect(tPortal.status).toBe(200);
    assignedSectionId = tPortal.body.assignedClasses[0].section_id as string;

    const secRes = await db.query<{ id: string }>(
      `SELECT id FROM sections WHERE school_id = $1 AND name = '11S-A' LIMIT 1`,
      [schoolId]
    );
    unassignedSectionId = secRes.rows[0]!.id;

    const stuRes = await db.query<{ id: string }>(
      `SELECT id FROM students
       WHERE school_id = $1 AND section_id = $2
         AND enrollment_status IN ('ENROLLED', 'NEW_ADMISSION', 'TRANSFERRED_IN')
       ORDER BY full_name ASC`,
      [schoolId, assignedSectionId]
    );
    studentIds = stuRes.rows.map((r) => r.id);
    expect(studentIds.length).toBeGreaterThanOrEqual(2);
  }, 60000);

  afterAll(async () => {
    await db.close();
  });

  it('saves Draft without parent/head alerts, then Submits Morning and Afternoon sessions independently', async () => {
    const testDate = '2026-12-21'; // Monday
    const targetStudentId = studentIds[0]!;

    // 1. Save DRAFT for Morning
    const draftRes = await teacherAgent
      .post('/api/v1/academics/attendance')
      .set('x-csrf-token', teacherCsrf)
      .send({
        sectionId: assignedSectionId,
        attendanceDate: testDate,
        session: 'MORNING',
        submissionStatus: 'DRAFT',
        entries: studentIds.map((id, i) => ({
          studentId: id,
          status: i === 0 ? 'ABSENT' : 'PRESENT',
          remarks: i === 0 ? 'Sick draft' : '',
        })),
      });
    expect(draftRes.status).toBe(200);
    expect(draftRes.body.submissionStatus).toBe('DRAFT');
    expect(draftRes.body.absentNotifications).toBe(0);
    expect(draftRes.body.triggeredAlerts).toEqual([]);

    // Reload Morning roster -> shows DRAFT
    const morningDraftGet = await teacherAgent.get(
      `/api/v1/academics/attendance?sectionId=${assignedSectionId}&date=${testDate}&session=MORNING`
    );
    expect(morningDraftGet.status).toBe(200);
    expect(morningDraftGet.body.submissionStatus).toBe('DRAFT');
    expect(morningDraftGet.body.session).toBe('MORNING');

    // Afternoon session on same date is still NOT_MARKED
    const afternoonGet = await teacherAgent.get(
      `/api/v1/academics/attendance?sectionId=${assignedSectionId}&date=${testDate}&session=AFTERNOON`
    );
    expect(afternoonGet.status).toBe(200);
    expect(afternoonGet.body.submissionStatus).toBe('NOT_MARKED');
    expect(afternoonGet.body.session).toBe('AFTERNOON');

    // 2. Submit Morning as SUBMITTED (studentIds[0] ABSENT -> 1 of 1 = 100% >= 50%)
    const submitMorning = await teacherAgent
      .post('/api/v1/academics/attendance')
      .set('x-csrf-token', teacherCsrf)
      .send({
        sectionId: assignedSectionId,
        attendanceDate: testDate,
        session: 'MORNING',
        submissionStatus: 'SUBMITTED',
        entries: studentIds.map((id, i) => ({
          studentId: id,
          status: i === 0 ? 'ABSENT' : 'PRESENT',
          remarks: i === 0 ? 'Sick' : '',
        })),
      });
    expect(submitMorning.status).toBe(200);
    expect(submitMorning.body.submissionStatus).toBe('SUBMITTED');
    expect(submitMorning.body.triggeredAlerts.length).toBeGreaterThanOrEqual(1);
    expect(submitMorning.body.triggeredAlerts.some((a: { studentId: string }) => a.studentId === targetStudentId)).toBe(true);

    // 3. Submit Afternoon on same date with different statuses (studentIds[1] LATE, studentIds[0] PRESENT -> 1 of 2 = 50% absent!)
    const submitAfternoon = await teacherAgent
      .post('/api/v1/academics/attendance')
      .set('x-csrf-token', teacherCsrf)
      .send({
        sectionId: assignedSectionId,
        attendanceDate: testDate,
        session: 'AFTERNOON',
        submissionStatus: 'SUBMITTED',
        entries: studentIds.map((id, i) => ({
          studentId: id,
          status: i === 1 ? 'LATE' : 'PRESENT',
          remarks: i === 1 ? 'Traffic' : '',
        })),
      });
    expect(submitAfternoon.status).toBe(200);
    expect(submitAfternoon.body.session).toBe('AFTERNOON');

    // Verify School Head notification + audit log entry exist
    const notifRes = await db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM notification_deliveries
       WHERE school_id = $1 AND template_key = $2`,
      [schoolId, `attendance_50pct_${targetStudentId}_2026-12-21`]
    );
    expect(Number(notifRes.rows[0]?.count ?? 0)).toBeGreaterThanOrEqual(1);

    const auditRes = await db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM audit_logs
       WHERE school_id = $1 AND action = 'ATTENDANCE_50PCT_ALERT_TRIGGERED' AND resource_id = $2`,
      [schoolId, targetStudentId]
    );
    expect(Number(auditRes.rows[0]?.count ?? 0)).toBe(1);

    // Stats endpoint reflects session & 50% alert
    const statsAfternoon = await teacherAgent.get(
      `/api/v1/academics/attendance/stats?sectionId=${assignedSectionId}&date=${testDate}&session=AFTERNOON`
    );
    expect(statsAfternoon.status).toBe(200);
    expect(statsAfternoon.body.late).toBe(1);
    expect(statsAfternoon.body.weeklyAbsenceAlerts.length).toBeGreaterThanOrEqual(1);
    expect(statsAfternoon.body.weeklyAbsenceAlerts[0].absence_pct).toBe(50);
  });

  it('serves Daily/Weekly/Monthly/Yearly reports, logs report view, exports PDF, and blocks unassigned sections', async () => {
    const testDate = '2026-12-21';

    for (const period of ['daily', 'weekly', 'monthly', 'yearly'] as const) {
      const rep = await teacherAgent.get(
        `/api/v1/academics/attendance/reports?sectionId=${assignedSectionId}&date=${testDate}&session=MORNING&period=${period}`
      );
      expect(rep.status).toBe(200);
      expect(rep.body.period).toBe(period);
      expect(Array.isArray(rep.body.reportRows)).toBe(true);
      expect(rep.body.reportRows.length).toBeGreaterThanOrEqual(1);
      expect(Array.isArray(rep.body.classWiseReports)).toBe(true);
      expect(rep.body.classWiseReports.length).toBeGreaterThanOrEqual(1);
      expect(rep.body.weeklySummary.totalRecords).toBeGreaterThan(0);
    }

    // View Class Report logs activity
    const viewed = await teacherAgent
      .post('/api/v1/academics/attendance/report-viewed')
      .set('x-csrf-token', teacherCsrf)
      .send({ sectionId: assignedSectionId, period: 'daily', date: testDate });
    expect(viewed.status).toBe(200);

    const repAfter = await teacherAgent.get(
      `/api/v1/academics/attendance/reports?sectionId=${assignedSectionId}&date=${testDate}&session=MORNING&period=daily`
    );
    expect(
      repAfter.body.recentActivities.some((a: { action: string }) => a.action === 'ATTENDANCE_REPORT_VIEWED')
    ).toBe(true);

    // Export PDF
    const pdfRes = await teacherAgent.get(
      `/api/v1/academics/attendance/report.pdf?sectionId=${assignedSectionId}&date=${testDate}&session=MORNING&period=daily`
    );
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers['content-type']).toContain('application/pdf');

    // ABAC: unassigned section blocked with 403
    const forbidRep = await teacherAgent.get(
      `/api/v1/academics/attendance/reports?sectionId=${unassignedSectionId}&date=${testDate}&period=daily`
    );
    expect(forbidRep.status).toBe(403);

    const forbidPdf = await teacherAgent.get(
      `/api/v1/academics/attendance/report.pdf?sectionId=${unassignedSectionId}&date=${testDate}&period=daily`
    );
    expect(forbidPdf.status).toBe(403);
  });

  it('joins Teacher Submit-to-Head flow live with School Head Attendance Dashboard, alerts, notifications and PDF review', async () => {
    const syncDate = '2026-12-28'; // Fresh ISO week Monday
    const targetStudentId = studentIds[0]!;

    // 1. Before teacher marks attendance, Head Dashboard shows section as pending NOT_MARKED
    const beforeHead = await dirAgent.get(
      `/api/v1/director/attendance-dashboard?date=${syncDate}&session=MORNING`
    );
    expect(beforeHead.status).toBe(200);
    const pendingBefore = beforeHead.body.alerts.pendingClasses as Array<{ sectionId: string; status: string }>;
    const initialPendingCount = beforeHead.body.alerts.classesPendingSubmissionCount as number;
    expect(pendingBefore.find((c) => c.sectionId === assignedSectionId)?.status).toBe('NOT_MARKED');
    expect(beforeHead.body.periods.daily.total).toBe(0);

    // 2. Teacher saves DRAFT -> Head Dashboard still keeps section pending (DRAFT) and does not count as submitted
    const draftRes = await teacherAgent
      .post('/api/v1/academics/attendance')
      .set('x-csrf-token', teacherCsrf)
      .send({
        sectionId: assignedSectionId,
        attendanceDate: syncDate,
        session: 'MORNING',
        submissionStatus: 'DRAFT',
        entries: studentIds.map((id, i) => ({
          studentId: id,
          status: i === 0 ? 'ABSENT' : 'PRESENT',
        })),
      });
    expect(draftRes.status).toBe(200);

    const draftHead = await dirAgent.get(
      `/api/v1/director/attendance-dashboard?date=${syncDate}&session=MORNING`
    );
    expect(draftHead.status).toBe(200);
    expect(draftHead.body.periods.daily.total).toBe(0);
    expect(
      (draftHead.body.alerts.pendingClasses as Array<{ sectionId: string; status: string }>).find(
        (c) => c.sectionId === assignedSectionId
      )?.status
    ).toBe('DRAFT');

    // 3. Teacher clicks Submit to Head -> syncs live to School Head Attendance Dashboard & Notifications
    const subRes = await teacherAgent
      .post('/api/v1/academics/attendance')
      .set('x-csrf-token', teacherCsrf)
      .send({
        sectionId: assignedSectionId,
        attendanceDate: syncDate,
        session: 'MORNING',
        submissionStatus: 'SUBMITTED',
        entries: studentIds.map((id, i) => ({
          studentId: id,
          status: i === 0 ? 'ABSENT' : 'PRESENT',
          remarks: i === 0 ? 'Family emergency' : '',
        })),
      });
    expect(subRes.status).toBe(200);
    expect(subRes.body.headNotificationsSent).toBeGreaterThanOrEqual(1);

    const afterHead = await dirAgent.get(
      `/api/v1/director/attendance-dashboard?date=${syncDate}&session=MORNING`
    );
    expect(afterHead.status).toBe(200);
    expect(afterHead.body.periods.daily.total).toBe(studentIds.length);
    expect(afterHead.body.periods.daily.present).toBe(studentIds.length - 1);
    expect(afterHead.body.periods.daily.absent).toBe(1);
    expect(afterHead.body.alerts.classesPendingSubmissionCount).toBe(initialPendingCount - 1);
    expect(
      (afterHead.body.alerts.pendingClasses as Array<{ sectionId: string }>).some(
        (c) => c.sectionId === assignedSectionId
      )
    ).toBe(false);

    const compRow = (afterHead.body.classComparison as Array<{
      sectionId: string;
      submissionStatus: string;
      submittedBy: string | null;
      present: number;
    }>).find((c) => c.sectionId === assignedSectionId);
    expect(compRow?.submissionStatus).toBe('SUBMITTED');
    expect(compRow?.submittedBy).toBeTruthy();
    expect(compRow?.present).toBe(studentIds.length - 1);

    expect(afterHead.body.alerts.students50PctAbsentCount).toBeGreaterThanOrEqual(1);
    expect(
      (afterHead.body.alerts.students50PctAbsent as Array<{ studentId: string }>).some(
        (s) => s.studentId === targetStudentId
      )
    ).toBe(true);
    expect(
      (afterHead.body.recentActivities as Array<{ action: string }>).some(
        (a) => a.action === 'ATTENDANCE_REGISTER_SUBMITTED'
      )
    ).toBe(true);

    // 4. School Head Notification Centre received both submission + 50% absence alert notifications
    const headNotifs = await dirAgent.get('/api/v1/notifications/my');
    expect(headNotifs.status).toBe(200);
    const notifSubjects = (headNotifs.body.notifications as Array<{ subject: string }>).map((n) => n.subject);
    expect(notifSubjects.some((s) => s.startsWith('Attendance Submitted:'))).toBe(true);
    expect(notifSubjects.some((s) => s.startsWith('50% Weekly Absence Alert:'))).toBe(true);

    // 5. Director overview portal includes attendanceDashboard & Head can export class PDF, while SoD holds
    const overviewPortal = await dirAgent.get('/api/v1/director/overview-portal');
    expect(overviewPortal.status).toBe(200);
    expect(overviewPortal.body.attendanceDashboard).toBeTruthy();

    const headPdf = await dirAgent.get(
      `/api/v1/academics/attendance/report.pdf?sectionId=${assignedSectionId}&date=${syncDate}&session=MORNING&period=daily`
    );
    expect(headPdf.status).toBe(200);
    expect(headPdf.headers['content-type']).toContain('application/pdf');

    const teacherForbidden = await teacherAgent.get('/api/v1/director/attendance-dashboard');
    expect(teacherForbidden.status).toBe(403);

    const headMutateForbidden = await dirAgent
      .post('/api/v1/academics/attendance')
      .set('x-csrf-token', dirCsrf)
      .send({
        sectionId: assignedSectionId,
        attendanceDate: syncDate,
        session: 'MORNING',
        submissionStatus: 'SUBMITTED',
        entries: [{ studentId: targetStudentId, status: 'PRESENT' }],
      });
    expect(headMutateForbidden.status).toBe(403);
  });
});
