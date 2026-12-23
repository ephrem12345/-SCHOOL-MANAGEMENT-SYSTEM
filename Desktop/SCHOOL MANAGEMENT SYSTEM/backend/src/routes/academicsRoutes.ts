import { Router } from 'express';
import { z } from 'zod';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { type DbClient } from '../db/connection.js';
import { createAuthMiddleware, getClientMeta } from '../middleware/authMiddleware.js';
import { appendAuditLog } from '../services/auditService.js';
import { recordSecurityEvent } from '../services/socDetectionEngine.js';
import { sendNotification } from '../services/notificationService.js';
import {
  canAccessStudentRecord,
  canTeacherManageClass,
  resolveStudentProfile,
  resolveTeacherProfile,
} from '../security/portalAccess.js';
import { gregorianToEthiopian, formatAddisAbabaTimestamp } from '../utils/ethiopianCalendar.js';
import { formatAttendanceActivity, getIsoWeekRange } from '../services/attendanceDashboardService.js';
import { resolveRequestLang } from '../utils/errorLocalization.js';
import { configureEthiopicPdfDocument, getPdfLabels } from '../utils/pdfLocalization.js';
import {
  computeEarlyWarningSignals,
  computeMoeLetterGrade,
  ETHIOPIAN_PERIOD_TIMES,
  generateVerificationCode,
} from '../utils/schoolDomain.js';
import { getSubjectCurriculumMetadata } from '../utils/ethiopianCurriculum.js';

const createTimetableSlotSchema = z.object({
  sectionId: z.string().uuid(),
  subjectId: z.string().uuid(),
  teacherId: z.string().uuid(),
  dayOfWeek: z.enum(['MON', 'TUE', 'WED', 'THU', 'FRI']),
  periodNumber: z.number().int().min(1).max(8),
  shiftType: z.enum(['REGULAR_FULL_DAY', 'MORNING_HALF_DAY', 'AFTERNOON_HALF_DAY']).default('REGULAR_FULL_DAY'),
  roomCode: z.string().trim().min(2).max(30),
});

const batchAttendanceSchema = z.object({
  sectionId: z.string().uuid(),
  attendanceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  session: z.enum(['MORNING', 'AFTERNOON', 'Morning', 'Afternoon']).optional().default('MORNING'),
  submissionStatus: z.enum(['DRAFT', 'SUBMITTED']).optional().default('SUBMITTED'),
  clientSyncId: z.string().trim().max(80).optional(),
  entries: z
    .array(
      z.object({
        studentId: z.string().uuid(),
        status: z.enum(['PRESENT', 'ABSENT', 'LATE', 'EXCUSED']),
        remarks: z.string().trim().max(240).optional(),
      })
    )
    .min(1)
    .max(100),
});

function normalizeAttSession(raw: unknown): 'MORNING' | 'AFTERNOON' {
  return String(raw ?? 'MORNING').trim().toUpperCase() === 'AFTERNOON' ? 'AFTERNOON' : 'MORNING';
}

const createAssessmentSchema = z.object({
  sectionId: z.string().uuid(),
  subjectId: z.string().uuid(),
  term: z.string().trim().min(2).max(30).default('Semester 2'),
  title: z.string().trim().min(3).max(160),
  assessmentType: z.enum(['QUIZ', 'TEST', 'ASSIGNMENT', 'MIDTERM', 'FINAL', 'LAB_PRACTICAL']),
  weightPct: z.number().positive().max(100),
  maxScore: z.number().positive().max(200),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

const batchMarksSchema = z.object({
  entries: z
    .array(
      z.object({
        studentId: z.string().uuid(),
        score: z.number().min(0),
        teacherComment: z.string().trim().max(240).optional(),
      })
    )
    .min(1)
    .max(100),
});

const createAssignmentSchema = z.object({
  sectionId: z.string().uuid(),
  subjectId: z.string().uuid(),
  title: z.string().trim().min(3).max(180),
  instructions: z.string().trim().min(5).max(2000),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  maxPoints: z.number().positive().max(100).default(20),
});

const submitAssignmentSchema = z.object({
  submissionText: z.string().trim().min(3).max(4000),
  attachmentRef: z.string().trim().max(260).optional(),
});

const gradeSubmissionSchema = z.object({
  studentId: z.string().uuid(),
  score: z.number().min(0),
  feedback: z.string().trim().max(500).optional().default('Reviewed'),
});

const createMaterialSchema = z.object({
  gradeId: z.string().uuid(),
  subjectId: z.string().uuid(),
  title: z.string().trim().min(3).max(180),
  topic: z.string().trim().max(120).optional(),
  materialType: z.enum(['LESSON_NOTE', 'STUDY_GUIDE', 'WORKSHEET', 'LAB_MANUAL']).default('LESSON_NOTE'),
  contentSummary: z.string().trim().min(5).max(2000),
  resourceUrl: z.string().trim().max(300).optional(),
});

const createInterventionSchema = z.object({
  studentId: z.string().uuid(),
  actionPlan: z.string().trim().min(5).max(1000),
  status: z.enum(['OPEN', 'IN_PROGRESS', 'RESOLVED']).default('OPEN'),
});

export function createAcademicsRouter(dbProvider: () => Promise<DbClient>) {
  const router = Router();
  const { requireSession, requirePermission } = createAuthMiddleware(dbProvider);

  router.use(requireSession);

  // Reference metadata for dropdowns (scoped appropriately)
  router.get('/meta', async (req, res, next) => {
    try {
      const db = await dbProvider();
      const auth = req.auth!;
      const [gradesRes, sectionsRes, subjectsRes, teachersRes, assignCountRes] = await Promise.all([
        db.query(
          `SELECT id, level, name, stream, sections_count FROM grades WHERE school_id = $1 ORDER BY level, stream`,
          [auth.schoolId]
        ),
        db.query(
          `SELECT sec.id, sec.name, sec.grade_id, sec.capacity, sec.enrolled_count,
                  g.name AS grade_name, g.level, g.stream,
                  ts.full_name AS homeroom_teacher_name
           FROM sections sec
           JOIN grades g ON g.id = sec.grade_id
           LEFT JOIN teachers_staff ts ON ts.id = sec.homeroom_teacher_id
           WHERE sec.school_id = $1
           ORDER BY g.level, sec.name`,
          [auth.schoolId]
        ),
        db.query<{ id: string; code: string; name: string; grade_level: number; department_name: string }>(
          `SELECT s.id, s.code, s.name, s.grade_level, COALESCE(d.name, 'Academic Affairs') AS department_name
           FROM subjects s
           LEFT JOIN departments d ON d.id = s.department_id
           WHERE s.school_id = $1
           ORDER BY s.grade_level, s.name`,
          [auth.schoolId]
        ),
        db.query(
          `SELECT id, employee_code, full_name FROM teachers_staff
           WHERE school_id = $1 AND staff_category = 'TEACHER' ORDER BY full_name`,
          [auth.schoolId]
        ),
        db.query<{ c: string }>(
          `SELECT COUNT(*)::text AS c FROM teacher_subject_assignments WHERE school_id = $1`,
          [auth.schoolId]
        ),
      ]);
      const subjects = subjectsRes.rows.map((s) => {
        const meta = getSubjectCurriculumMetadata(s.code);
        return {
          ...s,
          stream_category: meta.streamCategory,
          stream_label: meta.streamLabel,
          periods_per_week: meta.periodsPerWeek,
        };
      });
      res.json({
        grades: gradesRes.rows,
        sections: sectionsRes.rows,
        subjects,
        teachers: teachersRes.rows,
        summary: {
          totalClasses: sectionsRes.rows.length,
          totalSubjects: subjects.length,
          totalAssignments: Number(assignCountRes.rows[0]?.c ?? 0),
        },
      });
    } catch (err) {
      next(err);
    }
  });

  // ----------------- 1. CONFLICT-FREE TIMETABLE -----------------
  router.get('/timetable', requirePermission('academics.timetable.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const auth = req.auth!;
      let sectionId = typeof req.query.sectionId === 'string' ? req.query.sectionId : '';
      let teacherId = typeof req.query.teacherId === 'string' ? req.query.teacherId : '';

      if (auth.roleCode === 'STUDENT') {
        const stu = await resolveStudentProfile(db, auth.schoolId, auth.userId);
        if (!stu) {
          res.json({ slots: [] });
          return;
        }
        sectionId = stu.section_id;
        teacherId = '';
      } else if (auth.roleCode === 'TEACHER' && !sectionId && !teacherId) {
        const tch = await resolveTeacherProfile(db, auth.schoolId, auth.userId);
        if (tch) teacherId = tch.id;
      }

      const params: unknown[] = [auth.schoolId];
      let where = 'WHERE t.school_id = $1';
      if (sectionId) {
        params.push(sectionId);
        where += ` AND t.section_id = $${params.length}`;
      }
      if (teacherId) {
        params.push(teacherId);
        where += ` AND t.teacher_id = $${params.length}`;
      }

      const rows = await db.query(
        `SELECT t.*, sec.name AS section_name, g.name AS grade_name,
                sub.name AS subject_name, sub.code AS subject_code,
                ts.full_name AS teacher_name
         FROM timetable_slots t
         JOIN sections sec ON sec.id = t.section_id
         JOIN grades g ON g.id = sec.grade_id
         JOIN subjects sub ON sub.id = t.subject_id
         JOIN teachers_staff ts ON ts.id = t.teacher_id
         ${where}
         ORDER BY CASE t.day_of_week
                    WHEN 'MON' THEN 1 WHEN 'TUE' THEN 2 WHEN 'WED' THEN 3 WHEN 'THU' THEN 4 ELSE 5
                  END, t.period_number`,
        params
      );
      res.json({ slots: rows.rows });
    } catch (err) {
      next(err);
    }
  });

  router.post('/timetable', requirePermission('academics.timetable.manage'), async (req, res, next) => {
    try {
      const parsed = createTimetableSlotSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid timetable slot details' });
        return;
      }
      const db = await dbProvider();
      const auth = req.auth!;
      const meta = getClientMeta(req);
      const d = parsed.data;

      const conflict = await db.query<{ kind: string; detail: string }>(
        `SELECT 'SECTION' AS kind, 'Section already scheduled at this period' AS detail
         FROM timetable_slots WHERE school_id = $1 AND academic_year = '2018 E.C.' AND section_id = $2 AND day_of_week = $3 AND period_number = $4
         UNION ALL
         SELECT 'TEACHER' AS kind, 'Teacher already assigned to another class at this period' AS detail
         FROM timetable_slots WHERE school_id = $1 AND academic_year = '2018 E.C.' AND teacher_id = $5 AND day_of_week = $3 AND period_number = $4
         UNION ALL
         SELECT 'ROOM' AS kind, 'Classroom already occupied at this period' AS detail
         FROM timetable_slots WHERE school_id = $1 AND academic_year = '2018 E.C.' AND room_code = $6 AND day_of_week = $3 AND period_number = $4
         LIMIT 1`,
        [auth.schoolId, d.sectionId, d.dayOfWeek, d.periodNumber, d.teacherId, d.roomCode]
      );
      if (conflict.rows[0]) {
        res.status(409).json({
          error: conflict.rows[0].detail,
          code: `${conflict.rows[0].kind}_TIMETABLE_CONFLICT`,
        });
        return;
      }

      const pt = ETHIOPIAN_PERIOD_TIMES[d.periodNumber]!;
      const ins = await db.query<{ id: string }>(
        `INSERT INTO timetable_slots (
           school_id, academic_year, section_id, subject_id, teacher_id,
           day_of_week, period_number, start_time_gc, end_time_gc,
           ethiopian_time_label, shift_type, room_code
         ) VALUES ($1, '2018 E.C.', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         RETURNING id`,
        [
          auth.schoolId,
          d.sectionId,
          d.subjectId,
          d.teacherId,
          d.dayOfWeek,
          d.periodNumber,
          pt.startGc,
          pt.endGc,
          pt.ethLabel,
          d.shiftType,
          d.roomCode,
        ]
      );

      await db.query(
        `INSERT INTO teacher_subject_assignments (
           school_id, academic_year, teacher_id, section_id, subject_id, is_homeroom, periods_per_week
         ) VALUES ($1, '2018 E.C.', $2, $3, $4, false, 4)
         ON CONFLICT (academic_year, section_id, subject_id, teacher_id) DO NOTHING`,
        [auth.schoolId, d.teacherId, d.sectionId, d.subjectId]
      );

      await appendAuditLog(db, {
        schoolId: auth.schoolId,
        actorId: auth.userId,
        actorUsername: auth.username,
        actorRole: auth.roleCode,
        action: 'TIMETABLE_SLOT_CREATED',
        resourceType: 'timetable_slots',
        resourceId: ins.rows[0]!.id,
        outcome: 'SUCCESS',
        classification: 'INTERNAL',
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        metadata: d,
      });

      res.status(201).json({ ok: true, id: ins.rows[0]!.id });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/timetable/:id', requirePermission('academics.timetable.manage'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const del = await db.query(
        `DELETE FROM timetable_slots WHERE id = $1 AND school_id = $2 RETURNING id`,
        [req.params.id, req.auth!.schoolId]
      );
      if (!del.rows[0]) {
        res.status(404).json({ error: 'Timetable slot not found' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // ----------------- 2. DAILY CLASS ATTENDANCE REGISTER -----------------
  async function getTeacherSectionScopeIds(
    db: DbClient,
    schoolId: string,
    userId: string,
    roleCode: string,
    fallbackSectionId: string
  ): Promise<string[]> {
    if (roleCode !== 'TEACHER') return [fallbackSectionId];
    const teacher = await resolveTeacherProfile(db, schoolId, userId);
    if (!teacher) return [fallbackSectionId];
    const secRows = await db.query<{ section_id: string }>(
      `SELECT DISTINCT section_id FROM (
         SELECT section_id FROM teacher_subject_assignments WHERE school_id = $1 AND teacher_id = $2
         UNION
         SELECT id AS section_id FROM sections WHERE school_id = $1 AND homeroom_teacher_id = $2
       ) t`,
      [schoolId, teacher.id]
    );
    const ids = secRows.rows.map((r) => r.section_id);
    if (!ids.includes(fallbackSectionId)) ids.push(fallbackSectionId);
    return ids;
  }

  async function buildAttendanceReportPayload(
    db: DbClient,
    schoolId: string,
    userId: string,
    roleCode: string,
    sectionId: string,
    dateStr: string,
    session: 'MORNING' | 'AFTERNOON',
    period: 'daily' | 'weekly' | 'monthly' | 'yearly'
  ) {
    const { weekStart, weekEnd } = getIsoWeekRange(dateStr);
    const secMetaRes = await db.query<{
      id: string;
      name: string;
      grade_name: string;
      enrolled_count: number;
    }>(
      `SELECT sec.id, sec.name, g.name AS grade_name,
              (SELECT COUNT(*)::int FROM students s
               WHERE s.school_id = $1 AND s.section_id = sec.id
                 AND s.enrollment_status IN ('ENROLLED', 'NEW_ADMISSION', 'TRANSFERRED_IN')) AS enrolled_count
       FROM sections sec
       JOIN grades g ON g.id = sec.grade_id
       WHERE sec.school_id = $1 AND sec.id = $2`,
      [schoolId, sectionId]
    );
    const secMeta = secMetaRes.rows[0];
    const sectionTotal = secMeta?.enrolled_count ?? 0;

    let reportRows: Array<{
      label: string;
      sublabel: string;
      total: number;
      present: number;
      absent: number;
      late: number;
      excused: number;
      rate: number;
      submissionStatus: string;
    }> = [];

    if (period === 'daily') {
      const dailyRes = await db.query<{
        attendance_date: string;
        total: string;
        present: string;
        absent: string;
        late: string;
        excused: string;
        submission_status: string;
      }>(
        `SELECT attendance_date::text,
                COUNT(*)::text AS total,
                COUNT(*) FILTER (WHERE status = 'PRESENT')::text AS present,
                COUNT(*) FILTER (WHERE status = 'ABSENT')::text AS absent,
                COUNT(*) FILTER (WHERE status = 'LATE')::text AS late,
                COUNT(*) FILTER (WHERE status = 'EXCUSED')::text AS excused,
                MAX(submission_status) AS submission_status
         FROM student_attendance_records
         WHERE school_id = $1 AND section_id = $2 AND session = $3
         GROUP BY attendance_date
         ORDER BY (attendance_date = $4::date) DESC, attendance_date DESC
         LIMIT 7`,
        [schoolId, sectionId, session, dateStr]
      );
      reportRows = dailyRes.rows.map((r) => {
        const present = Number(r.present);
        const total = Number(r.total);
        return {
          label: r.attendance_date,
          sublabel: session === 'AFTERNOON' ? 'Afternoon' : 'Morning',
          total,
          present,
          absent: Number(r.absent),
          late: Number(r.late),
          excused: Number(r.excused),
          rate: total > 0 ? Math.round((100 * present) / total) : 0,
          submissionStatus: r.submission_status,
        };
      });
      if (!reportRows.some((r) => r.label === dateStr)) {
        reportRows.unshift({
          label: dateStr,
          sublabel: session === 'AFTERNOON' ? 'Afternoon' : 'Morning',
          total: sectionTotal,
          present: 0,
          absent: 0,
          late: 0,
          excused: 0,
          rate: 0,
          submissionStatus: 'NOT_MARKED',
        });
      }
    } else if (period === 'weekly') {
      const weeklyRes = await db.query<{
        wk_start: string;
        wk_end: string;
        total: string;
        present: string;
        absent: string;
        late: string;
        excused: string;
      }>(
        `SELECT date_trunc('week', attendance_date)::date::text AS wk_start,
                (date_trunc('week', attendance_date)::date + 6)::text AS wk_end,
                COUNT(*)::text AS total,
                COUNT(*) FILTER (WHERE status = 'PRESENT')::text AS present,
                COUNT(*) FILTER (WHERE status = 'ABSENT')::text AS absent,
                COUNT(*) FILTER (WHERE status = 'LATE')::text AS late,
                COUNT(*) FILTER (WHERE status = 'EXCUSED')::text AS excused
         FROM student_attendance_records
         WHERE school_id = $1 AND section_id = $2
         GROUP BY date_trunc('week', attendance_date)
         ORDER BY date_trunc('week', attendance_date) DESC
         LIMIT 6`,
        [schoolId, sectionId]
      );
      reportRows = weeklyRes.rows.map((r) => {
        const present = Number(r.present);
        const total = Number(r.total);
        return {
          label: `${r.wk_start} to ${r.wk_end}`,
          sublabel: 'Weekly Sessions',
          total,
          present,
          absent: Number(r.absent),
          late: Number(r.late),
          excused: Number(r.excused),
          rate: total > 0 ? Math.round((100 * present) / total) : 0,
          submissionStatus: 'SUBMITTED',
        };
      });
    } else if (period === 'monthly') {
      const monthlyRes = await db.query<{
        month_key: string;
        total: string;
        present: string;
        absent: string;
        late: string;
        excused: string;
      }>(
        `SELECT to_char(attendance_date, 'YYYY-MM') AS month_key,
                COUNT(*)::text AS total,
                COUNT(*) FILTER (WHERE status = 'PRESENT')::text AS present,
                COUNT(*) FILTER (WHERE status = 'ABSENT')::text AS absent,
                COUNT(*) FILTER (WHERE status = 'LATE')::text AS late,
                COUNT(*) FILTER (WHERE status = 'EXCUSED')::text AS excused
         FROM student_attendance_records
         WHERE school_id = $1 AND section_id = $2
         GROUP BY to_char(attendance_date, 'YYYY-MM')
         ORDER BY month_key DESC
         LIMIT 6`,
        [schoolId, sectionId]
      );
      reportRows = monthlyRes.rows.map((r) => {
        const present = Number(r.present);
        const total = Number(r.total);
        return {
          label: r.month_key,
          sublabel: 'Monthly Aggregate',
          total,
          present,
          absent: Number(r.absent),
          late: Number(r.late),
          excused: Number(r.excused),
          rate: total > 0 ? Math.round((100 * present) / total) : 0,
          submissionStatus: 'SUBMITTED',
        };
      });
    } else {
      const yearlyRes = await db.query<{
        yr: string;
        total: string;
        present: string;
        absent: string;
        late: string;
        excused: string;
      }>(
        `SELECT to_char(attendance_date, 'YYYY') AS yr,
                COUNT(*)::text AS total,
                COUNT(*) FILTER (WHERE status = 'PRESENT')::text AS present,
                COUNT(*) FILTER (WHERE status = 'ABSENT')::text AS absent,
                COUNT(*) FILTER (WHERE status = 'LATE')::text AS late,
                COUNT(*) FILTER (WHERE status = 'EXCUSED')::text AS excused
         FROM student_attendance_records
         WHERE school_id = $1 AND section_id = $2
         GROUP BY to_char(attendance_date, 'YYYY')
         ORDER BY yr DESC
         LIMIT 4`,
        [schoolId, sectionId]
      );
      reportRows = yearlyRes.rows.map((r) => {
        const present = Number(r.present);
        const total = Number(r.total);
        return {
          label: `${r.yr} Academic Year`,
          sublabel: 'Annual Summary',
          total,
          present,
          absent: Number(r.absent),
          late: Number(r.late),
          excused: Number(r.excused),
          rate: total > 0 ? Math.round((100 * present) / total) : 0,
          submissionStatus: 'SUBMITTED',
        };
      });
    }

    const scopeSectionIds = await getTeacherSectionScopeIds(db, schoolId, userId, roleCode, sectionId);
    const scopeSet = new Set(scopeSectionIds);

    const [sectionsInfoRes, classWiseCountsRes, weeklySummaryRes, auditRowsRes, historyRes] = await Promise.all([
      db.query<{ id: string; name: string; grade_name: string; enrolled_count: number }>(
        `SELECT sec.id, sec.name, g.name AS grade_name,
                (SELECT COUNT(*)::int FROM students s
                 WHERE s.school_id = $1 AND s.section_id = sec.id
                   AND s.enrollment_status IN ('ENROLLED', 'NEW_ADMISSION', 'TRANSFERRED_IN')) AS enrolled_count
         FROM sections sec
         JOIN grades g ON g.id = sec.grade_id
         WHERE sec.school_id = $1
         ORDER BY g.level, sec.name`,
        [schoolId]
      ),
      db.query<{
        section_id: string;
        total: string;
        present: string;
        absent: string;
        late: string;
        excused: string;
      }>(
        `SELECT section_id,
                COUNT(*)::text AS total,
                COUNT(*) FILTER (WHERE status = 'PRESENT')::text AS present,
                COUNT(*) FILTER (WHERE status = 'ABSENT')::text AS absent,
                COUNT(*) FILTER (WHERE status = 'LATE')::text AS late,
                COUNT(*) FILTER (WHERE status = 'EXCUSED')::text AS excused
         FROM student_attendance_records
         WHERE school_id = $1 AND attendance_date = $2::date AND session = $3
         GROUP BY section_id`,
        [schoolId, dateStr, session]
      ),
      db.query<{
        section_id: string;
        total: string;
        present: string;
        absent: string;
        late: string;
        excused: string;
      }>(
        `SELECT section_id,
                COUNT(*)::text AS total,
                COUNT(*) FILTER (WHERE status = 'PRESENT')::text AS present,
                COUNT(*) FILTER (WHERE status = 'ABSENT')::text AS absent,
                COUNT(*) FILTER (WHERE status = 'LATE')::text AS late,
                COUNT(*) FILTER (WHERE status = 'EXCUSED')::text AS excused
         FROM student_attendance_records
         WHERE school_id = $1
           AND attendance_date >= $2::date
           AND attendance_date <= $3::date
         GROUP BY section_id`,
        [schoolId, weekStart, weekEnd]
      ),
      db.query<{
        id: string;
        action: string;
        actor_id: string | null;
        actor_username: string | null;
        resource_id: string | null;
        metadata: Record<string, unknown> | null;
        created_at: string;
      }>(
        `SELECT id, action, actor_id, actor_username, resource_id, metadata, created_at::text
         FROM audit_logs
         WHERE school_id = $1
           AND action IN (
             'ATTENDANCE_REGISTER_SUBMITTED',
             'ATTENDANCE_DRAFT_SAVED',
             'ATTENDANCE_50PCT_ALERT_TRIGGERED',
             'ATTENDANCE_REPORT_VIEWED',
             'ATTENDANCE_REPORT_EXPORTED'
           )
         ORDER BY seq_num DESC
         LIMIT 30`,
        [schoolId]
      ),
      db.query<{
        attendance_date: string;
        ethiopian_date: string;
        session: string;
        submission_status: string;
        total: string;
        present: string;
        absent: string;
        late: string;
        excused: string;
        conflicts: string;
        recorded_at: string;
      }>(
        `SELECT attendance_date::text,
                MAX(ethiopian_date) AS ethiopian_date,
                session,
                MAX(submission_status) AS submission_status,
                COUNT(*)::text AS total,
                COUNT(*) FILTER (WHERE status = 'PRESENT')::text AS present,
                COUNT(*) FILTER (WHERE status = 'ABSENT')::text AS absent,
                COUNT(*) FILTER (WHERE status = 'LATE')::text AS late,
                COUNT(*) FILTER (WHERE status = 'EXCUSED')::text AS excused,
                COUNT(*) FILTER (WHERE conflict_flagged = true)::text AS conflicts,
                MAX(recorded_at)::text AS recorded_at
         FROM student_attendance_records
         WHERE school_id = $1 AND section_id = $2
         GROUP BY attendance_date, session
         ORDER BY attendance_date DESC, session DESC
         LIMIT 20`,
        [schoolId, sectionId]
      ),
    ]);

    const countBySec = new Map(classWiseCountsRes.rows.map((r) => [r.section_id, r]));
    const classWiseReports = sectionsInfoRes.rows
      .filter((s) => scopeSet.has(s.id))
      .map((s) => {
        const c = countBySec.get(s.id);
        const total = Number(c?.total ?? 0);
        const present = Number(c?.present ?? 0);
        return {
          sectionId: s.id,
          gradeName: s.grade_name,
          sectionName: s.name,
          enrolledCount: s.enrolled_count,
          total,
          present,
          absent: Number(c?.absent ?? 0),
          late: Number(c?.late ?? 0),
          excused: Number(c?.excused ?? 0),
          rate: total > 0 ? Math.round((100 * present) / total) : 0,
        };
      });

    let sumTotal = 0;
    let sumPresent = 0;
    let sumAbsent = 0;
    let sumLate = 0;
    let sumExcused = 0;
    for (const r of weeklySummaryRes.rows) {
      if (!scopeSet.has(r.section_id)) continue;
      sumTotal += Number(r.total);
      sumPresent += Number(r.present);
      sumAbsent += Number(r.absent);
      sumLate += Number(r.late);
      sumExcused += Number(r.excused);
    }

    const weeklySummary = {
      weekStart,
      weekEnd,
      totalRecords: sumTotal,
      present: sumPresent,
      absent: sumAbsent,
      late: sumLate,
      excused: sumExcused,
      attendanceRate: sumTotal > 0 ? Number(((100 * sumPresent) / sumTotal).toFixed(1)) : 0,
    };

    const sectionNameById = new Map(sectionsInfoRes.rows.map((s) => [s.id, `${s.grade_name} – ${s.name}`]));
    const recentActivities = auditRowsRes.rows
      .filter((row) => {
        const md = row.metadata ?? {};
        const mdSec = typeof md.sectionId === 'string' ? md.sectionId : '';
        return (
          row.actor_id === userId ||
          (row.resource_id && scopeSet.has(row.resource_id)) ||
          (mdSec && scopeSet.has(mdSec))
        );
      })
      .slice(0, 8)
      .map((row) => formatAttendanceActivity(row, sectionNameById));

    const historyEntries = historyRes.rows.map((h) => {
      const total = Number(h.total);
      const present = Number(h.present);
      return {
        attendanceDate: h.attendance_date,
        ethiopianDate: h.ethiopian_date,
        session: h.session,
        submissionStatus: h.submission_status,
        total,
        present,
        absent: Number(h.absent),
        late: Number(h.late),
        excused: Number(h.excused),
        rate: total > 0 ? Math.round((100 * present) / total) : 0,
        conflictsCount: Number(h.conflicts),
        recordedAt: h.recorded_at,
      };
    });

    return {
      section: secMeta
        ? { id: secMeta.id, name: secMeta.name, gradeName: secMeta.grade_name, enrolledCount: secMeta.enrolled_count }
        : null,
      period,
      date: dateStr,
      session,
      reportRows,
      classWiseReports,
      weeklySummary,
      recentActivities,
      historyEntries,
    };
  }

  router.get('/attendance', requirePermission('academics.attendance.mark'), async (req, res, next) => {
    try {
      const sectionId = typeof req.query.sectionId === 'string' ? req.query.sectionId : '';
      const dateStr =
        typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
          ? req.query.date
          : new Date().toISOString().slice(0, 10);
      const session = normalizeAttSession(req.query.session);
      if (!sectionId) {
        res.status(400).json({ error: 'sectionId query parameter is required' });
        return;
      }
      const db = await dbProvider();
      const allowed = await canTeacherManageClass(db, req.auth!, sectionId, null, req);
      if (!allowed) {
        res.status(403).json({ error: 'Not authorized to access this class attendance register' });
        return;
      }

      const [secRes, roster] = await Promise.all([
        db.query<{ name: string; grade_name: string }>(
          `SELECT sec.name, g.name AS grade_name FROM sections sec JOIN grades g ON g.id = sec.grade_id WHERE sec.id = $1 AND sec.school_id = $2`,
          [sectionId, req.auth!.schoolId]
        ),
        db.query<{
          student_id: string;
          student_code: string;
          full_name: string;
          gender: string;
          attendance_rate: string;
          marked_status: string | null;
          remarks: string | null;
          submission_status: string | null;
          parent_alert_sent: boolean | null;
          conflict_flagged: boolean | null;
          recorded_at: string | null;
        }>(
          `SELECT s.id AS student_id, s.student_code, s.full_name, s.gender, s.attendance_rate,
                  ar.status AS marked_status, ar.remarks, ar.submission_status,
                  ar.parent_alert_sent, ar.conflict_flagged, ar.recorded_at::text
           FROM students s
           LEFT JOIN student_attendance_records ar
             ON ar.student_id = s.id AND ar.attendance_date = $3 AND ar.session = $4
           WHERE s.school_id = $1 AND s.section_id = $2
             AND s.enrollment_status IN ('ENROLLED', 'NEW_ADMISSION', 'TRANSFERRED_IN')
           ORDER BY s.full_name ASC`,
          [req.auth!.schoolId, sectionId, dateStr, session]
        ),
      ]);

      const anySubmitted = roster.rows.some((r) => r.submission_status === 'SUBMITTED');
      const anyDraft = roster.rows.some((r) => r.submission_status === 'DRAFT');
      const submissionStatus = anySubmitted ? 'SUBMITTED' : anyDraft ? 'DRAFT' : 'NOT_MARKED';

      res.json({
        sectionId,
        sectionName: secRes.rows[0]?.name ?? '',
        gradeName: secRes.rows[0]?.grade_name ?? '',
        attendanceDate: dateStr,
        ethiopianDate: gregorianToEthiopian(dateStr).formatted,
        session,
        submissionStatus,
        roster: roster.rows,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/attendance', requirePermission('academics.attendance.mark'), async (req, res, next) => {
    try {
      const parsed = batchAttendanceSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid attendance payload', issues: parsed.error.issues });
        return;
      }
      const db = await dbProvider();
      const auth = req.auth!;
      const meta = getClientMeta(req);
      const { sectionId, attendanceDate, entries, clientSyncId, submissionStatus } = parsed.data;
      const session = normalizeAttSession(parsed.data.session);

      if (auth.roleCode === 'DIRECTOR') {
        res.status(403).json({ error: 'Directors have oversight view only and cannot modify teacher attendance registers' });
        return;
      }

      const allowed = await canTeacherManageClass(db, auth, sectionId, null, req);
      if (!allowed) {
        res.status(403).json({ error: 'Not authorized to submit attendance for this section' });
        return;
      }

      const secInfoRes = await db.query<{ name: string; grade_name: string }>(
        `SELECT sec.name, g.name AS grade_name FROM sections sec JOIN grades g ON g.id = sec.grade_id WHERE sec.id = $1 AND sec.school_id = $2`,
        [sectionId, auth.schoolId]
      );
      const sectionName = secInfoRes.rows[0]?.name ?? sectionId;
      const gradeName = secInfoRes.rows[0]?.grade_name ?? '';
      const sectionLabel = gradeName ? `${gradeName} – ${sectionName}` : sectionName;

      const ethDate = gregorianToEthiopian(attendanceDate).formatted;
      let absentNotifications = 0;
      let conflictsDetected = 0;
      let headNotificationsSent = 0;
      let secPresentCount = 0;
      let secAbsentCount = 0;
      let secLateCount = 0;
      let secExcusedCount = 0;
      let secRecordedCount = 0;

      await db.withTransaction(async (tx) => {
        for (const item of entries) {
          const validStudent = await tx.query<{ id: string; full_name: string }>(
            `SELECT id, full_name FROM students WHERE id = $1 AND section_id = $2 AND school_id = $3`,
            [item.studentId, sectionId, auth.schoolId]
          );
          if (!validStudent.rows[0]) continue;
          secRecordedCount++;
          if (item.status === 'PRESENT') secPresentCount++;
          else if (item.status === 'ABSENT') secAbsentCount++;
          else if (item.status === 'LATE') secLateCount++;
          else if (item.status === 'EXCUSED') secExcusedCount++;

          const existingRec = await tx.query<{ status: string; client_sync_id: string | null; parent_alert_sent: boolean }>(
            `SELECT status, client_sync_id, parent_alert_sent FROM student_attendance_records
             WHERE student_id = $1 AND attendance_date = $2 AND session = $3`,
            [item.studentId, attendanceDate, session]
          );
          const conflictFlag = Boolean(
            existingRec.rows[0] &&
              clientSyncId &&
              existingRec.rows[0].client_sync_id &&
              existingRec.rows[0].client_sync_id !== clientSyncId &&
              existingRec.rows[0].status !== item.status
          );
          if (conflictFlag) conflictsDetected++;

          const cleanRemark = item.remarks === undefined ? null : item.remarks.trim();
          const shouldAlertParent = submissionStatus === 'SUBMITTED' && item.status === 'ABSENT';

          await tx.query(
            `INSERT INTO student_attendance_records (
               school_id, student_id, section_id, attendance_date, ethiopian_date,
               session, status, submission_status, remarks, recorded_by, client_sync_id, conflict_flagged, parent_alert_sent
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NULLIF($9, ''), $10, $11, $12, $13)
             ON CONFLICT (student_id, attendance_date, session)
             DO UPDATE SET status = EXCLUDED.status,
                           submission_status = EXCLUDED.submission_status,
                           remarks = CASE WHEN $9::text IS NULL THEN student_attendance_records.remarks ELSE NULLIF($9::text, '') END,
                           recorded_by = EXCLUDED.recorded_by,
                           client_sync_id = COALESCE(EXCLUDED.client_sync_id, student_attendance_records.client_sync_id),
                           conflict_flagged = student_attendance_records.conflict_flagged OR EXCLUDED.conflict_flagged,
                           parent_alert_sent = student_attendance_records.parent_alert_sent OR EXCLUDED.parent_alert_sent,
                           recorded_at = NOW()`,
            [
              auth.schoolId,
              item.studentId,
              sectionId,
              attendanceDate,
              ethDate,
              session,
              item.status,
              submissionStatus,
              cleanRemark,
              auth.userId,
              clientSyncId ?? null,
              conflictFlag,
              shouldAlertParent,
            ]
          );

          // Notify linked guardians via direct_messages on new SUBMITTED ABSENT mark
          if (shouldAlertParent && !existingRec.rows[0]?.parent_alert_sent) {
            const guardians = await tx.query<{ guardian_user_id: string }>(
              `SELECT guardian_user_id FROM guardian_student_links WHERE school_id = $1 AND student_id = $2`,
              [auth.schoolId, item.studentId]
            );
            for (const g of guardians.rows) {
              await tx.query(
                `INSERT INTO direct_messages (
                   school_id, sender_user_id, recipient_user_id, related_student_id, subject, body
                 ) VALUES ($1, $2, $3, $4, $5, $6)`,
                [
                  auth.schoolId,
                  auth.userId,
                  g.guardian_user_id,
                  item.studentId,
                  `Absence Alert (${ethDate})`,
                  `${validStudent.rows[0].full_name} was marked ABSENT (${session.toLowerCase()}) on ${ethDate} (${attendanceDate}). ${item.remarks ?? ''}`.trim(),
                ]
              );
              absentNotifications++;
            }
          }

          if (submissionStatus === 'SUBMITTED') {
            // Recompute cumulative student attendance rate from submitted days
            await tx.query(
              `UPDATE students s
               SET attendance_rate = COALESCE((
                 SELECT ROUND(
                   (COUNT(*) FILTER (WHERE ar.status IN ('PRESENT', 'LATE', 'EXCUSED'))::numeric / NULLIF(COUNT(*), 0)) * 100,
                   2
                 )
                 FROM student_attendance_records ar WHERE ar.student_id = s.id AND ar.submission_status = 'SUBMITTED'
               ), s.attendance_rate)
               WHERE s.id = $1`,
              [item.studentId]
            );
          }
        }

        if (submissionStatus === 'SUBMITTED') {
          // Update daily aggregate snapshot for Executive Dashboard telemetry
          const agg = await tx.query<{ present: number; total: number }>(
            `SELECT
               COUNT(*) FILTER (WHERE status IN ('PRESENT', 'LATE'))::int AS present,
               COUNT(*)::int AS total
             FROM student_attendance_records
             WHERE school_id = $1 AND attendance_date = $2 AND submission_status = 'SUBMITTED'`,
            [auth.schoolId, attendanceDate]
          );
          const presentCnt = agg.rows[0]?.present ?? 0;
          const totalCnt = Math.max(agg.rows[0]?.total ?? 0, presentCnt);
          const existingStat = await tx.query<{ id: string }>(
            `SELECT id FROM attendance_daily_stats WHERE school_id = $1 AND stat_date = $2 AND grade_id IS NULL LIMIT 1`,
            [auth.schoolId, attendanceDate]
          );
          if (existingStat.rows[0]) {
            await tx.query(
              `UPDATE attendance_daily_stats SET student_present = $1, student_total = GREATEST(student_total, $2) WHERE id = $3`,
              [presentCnt, totalCnt, existingStat.rows[0].id]
            );
          } else {
            await tx.query(
              `INSERT INTO attendance_daily_stats (
                 school_id, stat_date, ethiopian_date, grade_id, student_present, student_total,
                 teacher_present, teacher_total, admin_present, admin_total
               ) VALUES ($1, $2, $3, NULL, $4, $5, 24, 26, 9, 10)`,
              [auth.schoolId, attendanceDate, ethDate, presentCnt, totalCnt]
            );
          }
        }
      });

      const triggeredAlerts: Array<{
        studentId: string;
        fullName: string;
        studentCode: string;
        absentSessions: number;
        totalSessions: number;
        absencePct: number;
      }> = [];

      if (submissionStatus === 'DRAFT') {
        await appendAuditLog(db, {
          schoolId: auth.schoolId,
          actorId: auth.userId,
          actorUsername: auth.username,
          actorRole: auth.roleCode,
          action: 'ATTENDANCE_DRAFT_SAVED',
          resourceType: 'sections',
          resourceId: sectionId,
          outcome: 'SUCCESS',
          classification: 'INTERNAL',
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          metadata: {
            sectionId,
            sectionName,
            sectionLabel,
            actorName: auth.fullName,
            attendanceDate,
            session,
            count: entries.length,
          },
        });
      } else {
        await appendAuditLog(db, {
          schoolId: auth.schoolId,
          actorId: auth.userId,
          actorUsername: auth.username,
          actorRole: auth.roleCode,
          action: 'ATTENDANCE_REGISTER_SUBMITTED',
          resourceType: 'sections',
          resourceId: sectionId,
          outcome: 'SUCCESS',
          classification: 'INTERNAL',
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
            metadata: {
              sectionId,
              sectionName,
              sectionLabel,
              actorName: auth.fullName,
              attendanceDate,
              session,
              count: secRecordedCount,
              presentCount: secPresentCount,
              absentCount: secAbsentCount,
              lateCount: secLateCount,
              excusedCount: secExcusedCount,
              absentNotifications,
              conflictsDetected,
            },
          });

        const activeHeads = await db.query<{ id: string }>(
          `SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id
           WHERE u.school_id = $1 AND r.code = 'DIRECTOR' AND u.account_status = 'ACTIVE'`,
          [auth.schoolId]
        );
        const sessPretty = session === 'AFTERNOON' ? 'Afternoon' : 'Morning';
        for (const head of activeHeads.rows) {
          await sendNotification(db, {
            schoolId: auth.schoolId,
            recipientUserId: head.id,
            channel: 'IN_APP',
            subject: `Attendance Submitted: ${sectionLabel} (${sessPretty})`,
            body: `${auth.fullName} submitted ${secRecordedCount} records for ${sectionLabel} on ${ethDate} (${attendanceDate}). Present: ${secPresentCount}, Absent: ${secAbsentCount}, Late: ${secLateCount}, Excused: ${secExcusedCount}.`,
            templateKey: `attendance_submitted_${sectionId}_${attendanceDate}_${session}`,
          }).catch(() => undefined);
          headNotificationsSent++;
        }

        // Evaluate 50% Weekly Absence Rule across sessions in the ISO week of attendanceDate
        const { weekStart, weekEnd } = getIsoWeekRange(attendanceDate);
        const alertCandidates = await db.query<{
          student_id: string;
          full_name: string;
          student_code: string;
          absent_sessions: string;
          total_sessions: string;
        }>(
          `SELECT s.id AS student_id, s.full_name, s.student_code,
                  COUNT(*) FILTER (WHERE ar.status = 'ABSENT')::text AS absent_sessions,
                  COUNT(*)::text AS total_sessions
           FROM students s
           JOIN student_attendance_records ar ON ar.student_id = s.id
           WHERE s.school_id = $1 AND s.section_id = $2
             AND ar.submission_status = 'SUBMITTED'
             AND ar.attendance_date >= $3::date
             AND ar.attendance_date <= $4::date
           GROUP BY s.id, s.full_name, s.student_code
           HAVING COUNT(*) > 0
              AND ROUND(100.0 * COUNT(*) FILTER (WHERE ar.status = 'ABSENT') / COUNT(*)) >= 50`,
          [auth.schoolId, sectionId, weekStart, weekEnd]
        );

        if (alertCandidates.rows.length > 0) {
          for (const al of alertCandidates.rows) {
            const absentSessions = Number(al.absent_sessions);
            const totalSessions = Number(al.total_sessions);
            const absencePct = Math.round((100 * absentSessions) / totalSessions);
            triggeredAlerts.push({
              studentId: al.student_id,
              fullName: al.full_name,
              studentCode: al.student_code,
              absentSessions,
              totalSessions,
              absencePct,
            });

            const existingAlert = await db.query<{ id: string }>(
              `SELECT id FROM audit_logs
               WHERE school_id = $1
                 AND action = 'ATTENDANCE_50PCT_ALERT_TRIGGERED'
                 AND resource_id = $2
                 AND metadata->>'weekStart' = $3
               LIMIT 1`,
              [auth.schoolId, al.student_id, weekStart]
            );
            if (!existingAlert.rows[0]) {
              for (const dir of activeHeads.rows) {
                await sendNotification(db, {
                  schoolId: auth.schoolId,
                  recipientUserId: dir.id,
                  channel: 'IN_APP',
                  subject: `50% Weekly Absence Alert: ${al.full_name}`,
                  body: `${al.full_name} (${sectionLabel}) reached ${absencePct}% absence (${absentSessions} of ${totalSessions} sessions) during ${weekStart} – ${weekEnd}.`,
                  templateKey: `attendance_50pct_${al.student_id}_${weekStart}`,
                }).catch(() => undefined);
              }
              await appendAuditLog(db, {
                schoolId: auth.schoolId,
                actorId: auth.userId,
                actorUsername: auth.username,
                actorRole: auth.roleCode,
                action: 'ATTENDANCE_50PCT_ALERT_TRIGGERED',
                resourceType: 'students',
                resourceId: al.student_id,
                outcome: 'SUCCESS',
                classification: 'INTERNAL',
                ipAddress: meta.ipAddress,
                userAgent: meta.userAgent,
                metadata: {
                  studentId: al.student_id,
                  studentName: al.full_name,
                  studentCode: al.student_code,
                  sectionId,
                  sectionName,
                  sectionLabel,
                  actorName: auth.fullName,
                  weekStart,
                  weekEnd,
                  absentSessions,
                  totalSessions,
                  absencePct,
                },
              });
            }
          }
        }
      }

      res.json({
        ok: true,
        recorded: entries.length,
        submissionStatus,
        session,
        absentNotifications,
        headNotificationsSent,
        conflictsDetected,
        triggeredAlerts,
      });
    } catch (err) {
      next(err);
    }
  });

  // Attendance class stats -- GET /attendance/stats?sectionId=...&date=...&session=...
  router.get('/attendance/stats', requirePermission('academics.attendance.mark'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const auth = req.auth!;
      const sectionId = typeof req.query.sectionId === 'string' ? req.query.sectionId : '';
      const dateStr =
        typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
          ? req.query.date
          : new Date().toISOString().slice(0, 10);
      const session = normalizeAttSession(req.query.session);
      if (!sectionId) {
        res.status(400).json({ error: 'sectionId required' });
        return;
      }
      const allowed = await canTeacherManageClass(db, auth, sectionId, null, req);
      if (!allowed) {
        res.status(403).json({ error: 'Not authorized' });
        return;
      }

      const { weekStart, weekEnd } = getIsoWeekRange(dateStr);

      const [secRes, dayRes, totalRes, weekRes, alertRes, activityRes] = await Promise.all([
        db.query<{ name: string; grade_name: string }>(
          `SELECT sec.name, g.name AS grade_name FROM sections sec JOIN grades g ON g.id = sec.grade_id WHERE sec.id = $1 AND sec.school_id = $2`,
          [sectionId, auth.schoolId]
        ),
        db.query<{ status: string; submission_status: string; cnt: string }>(
          `SELECT status, MAX(submission_status) AS submission_status, COUNT(*)::text AS cnt
           FROM student_attendance_records
           WHERE school_id = $1 AND section_id = $2 AND attendance_date = $3 AND session = $4
           GROUP BY status`,
          [auth.schoolId, sectionId, dateStr, session]
        ),
        db.query<{ c: string }>(
          `SELECT COUNT(*)::text AS c FROM students
           WHERE school_id = $1 AND section_id = $2 AND enrollment_status IN ('ENROLLED','NEW_ADMISSION','TRANSFERRED_IN')`,
          [auth.schoolId, sectionId]
        ),
        db.query<{
          attendance_date: string;
          total: string;
          present: string;
          absent: string;
          late: string;
          excused: string;
        }>(
          `SELECT attendance_date::text,
                  COUNT(*)::text AS total,
                  COUNT(*) FILTER (WHERE status = 'PRESENT')::text AS present,
                  COUNT(*) FILTER (WHERE status = 'ABSENT')::text AS absent,
                  COUNT(*) FILTER (WHERE status = 'LATE')::text AS late,
                  COUNT(*) FILTER (WHERE status = 'EXCUSED')::text AS excused
           FROM student_attendance_records
           WHERE school_id = $1 AND section_id = $2
             AND attendance_date >= $3::date
             AND attendance_date <= $4::date
           GROUP BY attendance_date
           ORDER BY attendance_date ASC`,
          [auth.schoolId, sectionId, weekStart, weekEnd]
        ),
        db.query<{
          student_id: string;
          full_name: string;
          student_code: string;
          absent_days: string;
          total_days: string;
        }>(
          `SELECT s.id AS student_id, s.full_name, s.student_code,
                  COUNT(*) FILTER (WHERE ar.status = 'ABSENT')::text AS absent_days,
                  COUNT(*)::text AS total_days
           FROM students s
           JOIN student_attendance_records ar ON ar.student_id = s.id
           WHERE s.school_id = $1 AND s.section_id = $2
             AND ar.attendance_date >= $3::date
             AND ar.attendance_date <= $4::date
           GROUP BY s.id, s.full_name, s.student_code
           HAVING COUNT(*) > 0
              AND ROUND(100.0 * COUNT(*) FILTER (WHERE ar.status = 'ABSENT') / COUNT(*)) >= 50
           ORDER BY ROUND(100.0 * COUNT(*) FILTER (WHERE ar.status = 'ABSENT') / COUNT(*)) DESC, s.full_name ASC`,
          [auth.schoolId, sectionId, weekStart, weekEnd]
        ),
        db.query<{ attendance_date: string; session: string; submission_status: string; total: string; present: string; submitted_at: string }>(
          `SELECT attendance_date::text, session, MAX(submission_status) AS submission_status,
                  COUNT(*)::text AS total,
                  COUNT(*) FILTER (WHERE status = 'PRESENT')::text AS present,
                  MAX(recorded_at)::text AS submitted_at
           FROM student_attendance_records
           WHERE school_id = $1 AND section_id = $2
           GROUP BY attendance_date, session
           ORDER BY attendance_date DESC, session DESC LIMIT 8`,
          [auth.schoolId, sectionId]
        ),
      ]);

      const total = Number(totalRes.rows[0]?.c ?? 0);
      const counts: Record<string, number> = {};
      let submissionStatus: 'NOT_MARKED' | 'DRAFT' | 'SUBMITTED' = 'NOT_MARKED';
      for (const r of dayRes.rows) {
        counts[r.status] = Number(r.cnt);
        if (r.submission_status === 'SUBMITTED') submissionStatus = 'SUBMITTED';
        else if (r.submission_status === 'DRAFT' && submissionStatus !== 'SUBMITTED') submissionStatus = 'DRAFT';
      }

      const sectionName = secRes.rows[0]?.name ?? '';
      const gradeName = secRes.rows[0]?.grade_name ?? '';

      res.json({
        date: dateStr,
        session,
        submissionStatus,
        sectionName,
        gradeName,
        weekStart,
        weekEnd,
        total,
        present: counts['PRESENT'] ?? 0,
        absent: counts['ABSENT'] ?? 0,
        late: counts['LATE'] ?? 0,
        excused: counts['EXCUSED'] ?? 0,
        attendanceRate: total > 0 ? Math.round((100 * (counts['PRESENT'] ?? 0)) / total) : 0,
        weekTrend: weekRes.rows.map((w) => ({
          attendance_date: w.attendance_date,
          total: Number(w.total),
          present: Number(w.present),
          absent: Number(w.absent),
          late: Number(w.late),
          excused: Number(w.excused),
        })),
        weeklyAbsenceAlerts: alertRes.rows.map((al) => {
          const absentSessions = Number(al.absent_days);
          const totalSessions = Number(al.total_days);
          return {
            ...al,
            section_id: sectionId,
            section_name: sectionName,
            grade_name: gradeName,
            week_start: weekStart,
            week_end: weekEnd,
            absent_sessions: absentSessions,
            total_sessions: totalSessions,
            absence_pct: totalSessions > 0 ? Math.round((100 * absentSessions) / totalSessions) : 0,
          };
        }),
        recentHistory: activityRes.rows,
      });
    } catch (err) {
      next(err);
    }
  });

  // Class Attendance Reports, Class-Wise Summary, Weekly Summary & Activities
  router.get('/attendance/reports', requirePermission('academics.attendance.mark'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const auth = req.auth!;
      const sectionId = typeof req.query.sectionId === 'string' ? req.query.sectionId : '';
      const dateStr =
        typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
          ? req.query.date
          : new Date().toISOString().slice(0, 10);
      const session = normalizeAttSession(req.query.session);
      const rawPeriod = typeof req.query.period === 'string' ? req.query.period.toLowerCase() : 'daily';
      const period = (['daily', 'weekly', 'monthly', 'yearly'].includes(rawPeriod) ? rawPeriod : 'daily') as
        | 'daily'
        | 'weekly'
        | 'monthly'
        | 'yearly';

      if (!sectionId) {
        res.status(400).json({ error: 'sectionId required' });
        return;
      }
      const allowed = await canTeacherManageClass(db, auth, sectionId, null, req);
      if (!allowed) {
        res.status(403).json({ error: 'Not authorized' });
        return;
      }

      const payload = await buildAttendanceReportPayload(
        db,
        auth.schoolId,
        auth.userId,
        auth.roleCode,
        sectionId,
        dateStr,
        session,
        period
      );
      res.json(payload);
    } catch (err) {
      next(err);
    }
  });

  // Log when teacher opens / views class attendance report
  router.post('/attendance/report-viewed', requirePermission('academics.attendance.mark'), async (req, res, next) => {
    try {
      const schema = z.object({
        sectionId: z.string().uuid(),
        period: z.enum(['daily', 'weekly', 'monthly', 'yearly']).optional().default('daily'),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      });
      const parsed = schema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid report view payload' });
        return;
      }
      const db = await dbProvider();
      const auth = req.auth!;
      const allowed = await canTeacherManageClass(db, auth, parsed.data.sectionId, null, req);
      if (!allowed) {
        res.status(403).json({ error: 'Not authorized' });
        return;
      }
      const secRes = await db.query<{ name: string; grade_name: string }>(
        `SELECT sec.name, g.name AS grade_name FROM sections sec JOIN grades g ON g.id = sec.grade_id WHERE sec.id = $1 AND sec.school_id = $2`,
        [parsed.data.sectionId, auth.schoolId]
      );
      const secLabel = secRes.rows[0] ? `${secRes.rows[0].grade_name} – ${secRes.rows[0].name}` : parsed.data.sectionId;
      const meta = getClientMeta(req);
      await appendAuditLog(db, {
        schoolId: auth.schoolId,
        actorId: auth.userId,
        actorUsername: auth.username,
        actorRole: auth.roleCode,
        action: 'ATTENDANCE_REPORT_VIEWED',
        resourceType: 'sections',
        resourceId: parsed.data.sectionId,
        outcome: 'SUCCESS',
        classification: 'INTERNAL',
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        metadata: {
          sectionId: parsed.data.sectionId,
          sectionLabel: secLabel,
          actorName: auth.fullName,
          period: parsed.data.period,
          date: parsed.data.date ?? new Date().toISOString().slice(0, 10),
        },
      });
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // Export Class Attendance Report as PDF
  router.get('/attendance/report.pdf', requirePermission('academics.attendance.mark'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const auth = req.auth!;
      const sectionId = typeof req.query.sectionId === 'string' ? req.query.sectionId : '';
      const dateStr =
        typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
          ? req.query.date
          : new Date().toISOString().slice(0, 10);
      const session = normalizeAttSession(req.query.session);
      const rawPeriod = typeof req.query.period === 'string' ? req.query.period.toLowerCase() : 'daily';
      const period = (['daily', 'weekly', 'monthly', 'yearly'].includes(rawPeriod) ? rawPeriod : 'daily') as
        | 'daily'
        | 'weekly'
        | 'monthly'
        | 'yearly';

      if (!sectionId) {
        res.status(400).json({ error: 'sectionId required' });
        return;
      }
      const allowed = await canTeacherManageClass(db, auth, sectionId, null, req);
      if (!allowed) {
        res.status(403).json({ error: 'Not authorized' });
        return;
      }

      const report = await buildAttendanceReportPayload(
        db,
        auth.schoolId,
        auth.userId,
        auth.roleCode,
        sectionId,
        dateStr,
        session,
        period
      );
      const sectionLabel = report.section
        ? `${report.section.gradeName} – ${report.section.name}`
        : sectionId;
      const reqLang = resolveRequestLang(req);
      const pdfLabels = getPdfLabels(reqLang);
      const ts = formatAddisAbabaTimestamp(new Date(), reqLang);
      const meta = getClientMeta(req);

      await appendAuditLog(db, {
        schoolId: auth.schoolId,
        actorId: auth.userId,
        actorUsername: auth.username,
        actorRole: auth.roleCode,
        action: 'ATTENDANCE_REPORT_EXPORTED',
        resourceType: 'sections',
        resourceId: sectionId,
        outcome: 'SUCCESS',
        classification: 'INTERNAL',
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        metadata: { sectionId, sectionLabel, actorName: auth.fullName, period, date: dateStr },
      });

      const doc = new PDFDocument({ margin: 44, size: 'A4' });
      const { regularFont, boldFont } = configureEthiopicPdfDocument(doc);
      const chunks: Buffer[] = [];
      doc.on('data', (c: Buffer) => chunks.push(c));
      const pdfDone = new Promise<Buffer>((resolve) => {
        doc.on('end', () => resolve(Buffer.concat(chunks)));
      });

      doc.font(boldFont).fontSize(15).fillColor('#1e3a5f').text(pdfLabels.schoolTitle);
      doc.font(boldFont).fontSize(12).fillColor('#0f172a').text(`Class Attendance Report (${period.toUpperCase()})`);
      doc.font(regularFont).fontSize(10).fillColor('#475569').text(`Class: ${sectionLabel} | Enrolled: ${report.section?.enrolledCount ?? 0}`);
      doc.text(`Reference Date: ${dateStr} (${gregorianToEthiopian(dateStr).formatted}) | Session: ${session === 'AFTERNOON' ? 'Afternoon' : 'Morning'}`);
      doc.text(`${pdfLabels.generatedLabel}: ${ts.ethiopian} (${ts.gregorian}) | Teacher: ${auth.fullName}`);
      doc.moveDown(0.8);

      // Table Header
      doc.font(boldFont).fontSize(9.5).fillColor('#1e3a5f');
      const startX = 44;
      let y = doc.y;
      doc.text('Period / Date', startX, y, { width: 170 });
      doc.text('Total', startX + 175, y, { width: 50, align: 'right' });
      doc.text('Present', startX + 230, y, { width: 55, align: 'right' });
      doc.text('Absent', startX + 290, y, { width: 55, align: 'right' });
      doc.text('Late', startX + 350, y, { width: 45, align: 'right' });
      doc.text('Excused', startX + 400, y, { width: 55, align: 'right' });
      doc.text('Rate', startX + 460, y, { width: 45, align: 'right' });
      doc.moveDown(0.4);
      doc.moveTo(startX, doc.y).lineTo(551, doc.y).strokeColor('#cbd5e1').stroke();
      doc.moveDown(0.35);

      doc.font(regularFont).fontSize(9.5).fillColor('#0f172a');
      for (const row of report.reportRows) {
        y = doc.y;
        doc.text(row.label, startX, y, { width: 170 });
        doc.text(String(row.total), startX + 175, y, { width: 50, align: 'right' });
        doc.text(String(row.present), startX + 230, y, { width: 55, align: 'right' });
        doc.text(String(row.absent), startX + 290, y, { width: 55, align: 'right' });
        doc.text(String(row.late), startX + 350, y, { width: 45, align: 'right' });
        doc.text(String(row.excused), startX + 400, y, { width: 55, align: 'right' });
        doc.text(`${row.rate}%`, startX + 460, y, { width: 45, align: 'right' });
        doc.moveDown(0.4);
      }

      doc.moveDown(0.8);
      doc.font(boldFont).fontSize(11).fillColor('#1e3a5f').text('Assigned Classes Summary (Selected Date)');
      doc.moveDown(0.3);
      doc.font(regularFont).fontSize(9.5).fillColor('#0f172a');
      for (const cw of report.classWiseReports) {
        doc.text(
          `- ${cw.gradeName} – ${cw.sectionName}: Present ${cw.present}, Absent ${cw.absent}, Late ${cw.late}, Excused ${cw.excused} (${cw.rate}%)`
        );
      }

      doc.end();
      const buffer = await pdfDone;
      const safeSec = (report.section?.name ?? 'Class').replace(/[^a-zA-Z0-9_-]+/g, '_');
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="AMHSMS_Attendance_${safeSec}_${period}.pdf"`);
      res.send(buffer);
    } catch (err) {
      next(err);
    }
  });
  router.get('/gradebook/assessments', async (req, res, next) => {
    try {
      const db = await dbProvider();
      const auth = req.auth!;
      const sectionId = typeof req.query.sectionId === 'string' ? req.query.sectionId : '';
      const subjectId = typeof req.query.subjectId === 'string' ? req.query.subjectId : '';

      const params: unknown[] = [auth.schoolId];
      let where = 'WHERE ga.school_id = $1';
      if (auth.roleCode === 'TEACHER') {
        const tch = await resolveTeacherProfile(db, auth.schoolId, auth.userId);
        if (!tch) {
          res.json({ assessments: [] });
          return;
        }
        params.push(tch.id);
        where += ` AND ga.teacher_id = $${params.length}`;
      } else if (!['DIRECTOR', 'VICE_DIRECTOR', 'EXAM_COORDINATOR', 'REGISTRAR'].includes(auth.roleCode)) {
        res.status(403).json({ error: 'Not authorized to inspect class gradebooks' });
        return;
      }

      if (sectionId) {
        params.push(sectionId);
        where += ` AND ga.section_id = $${params.length}`;
      }
      if (subjectId) {
        params.push(subjectId);
        where += ` AND ga.subject_id = $${params.length}`;
      }

      const rows = await db.query(
        `SELECT ga.*, sec.name AS section_name, sub.name AS subject_name, sub.code AS subject_code,
                ts.full_name AS teacher_name,
                (SELECT COUNT(*) FROM student_marks sm WHERE sm.assessment_id = ga.id)::int AS graded_count
         FROM gradebook_assessments ga
         JOIN sections sec ON sec.id = ga.section_id
         JOIN subjects sub ON sub.id = ga.subject_id
         JOIN teachers_staff ts ON ts.id = ga.teacher_id
         ${where}
         ORDER BY ga.created_at DESC`,
        params
      );
      res.json({ assessments: rows.rows });
    } catch (err) {
      next(err);
    }
  });

  router.post('/gradebook/assessments', requirePermission('academics.grades.manage'), async (req, res, next) => {
    try {
      const parsed = createAssessmentSchema.safeParse(req.body);
      if (!parsed.success) {
        const issueMsg = parsed.error.issues
          .map((iss) => `${iss.path.join('.') || 'field'}: ${iss.message}`)
          .join('; ');
        res.status(400).json({
          error: `Invalid assessment data (${issueMsg})`,
          code: 'VALIDATION_ERROR',
          detail: `Invalid assessment data: ${issueMsg}`,
          issues: parsed.error.issues,
        });
        return;
      }
      const db = await dbProvider();
      const auth = req.auth!;
      const meta = getClientMeta(req);
      const d = parsed.data;

      const allowed = await canTeacherManageClass(db, auth, d.sectionId, d.subjectId, req);
      if (!allowed) {
        res.status(403).json({ error: 'Not authorized to create assessments for this class/subject' });
        return;
      }

      const tch = await resolveTeacherProfile(db, auth.schoolId, auth.userId);
      const fallbackTchRes = !tch
        ? await db.query<{ teacher_id: string }>(
            `SELECT teacher_id FROM teacher_subject_assignments WHERE section_id = $1 AND subject_id = $2 LIMIT 1`,
            [d.sectionId, d.subjectId]
          )
        : null;
      const teacherId = tch?.id ?? fallbackTchRes?.rows[0]?.teacher_id;
      if (!teacherId) {
        res.status(400).json({ error: 'No teacher profile linked for this subject assignment' });
        return;
      }

      const weightCheck = await db.query<{ total_weight: string }>(
        `SELECT COALESCE(SUM(weight_pct), 0)::text AS total_weight
         FROM gradebook_assessments
         WHERE school_id = $1 AND section_id = $2 AND subject_id = $3 AND term = $4`,
        [auth.schoolId, d.sectionId, d.subjectId, d.term]
      );
      const currentTotal = Number(weightCheck.rows[0]?.total_weight ?? 0);
      if (currentTotal + d.weightPct > 100.01) {
        const msg = `Total continuous assessment weight exceeds 100% (currently ${currentTotal}%, requested +${d.weightPct}%).`;
        res.status(400).json({
          error: msg,
          code: 'VALIDATION_ERROR',
          detail: msg,
        });
        return;
      }

      const ins = await db.query<{ id: string }>(
        `INSERT INTO gradebook_assessments (
           school_id, academic_year, term, section_id, subject_id, teacher_id,
           title, assessment_type, weight_pct, max_score, due_date, status
         ) VALUES ($1, '2018 E.C.', $2, $3, $4, $5, $6, $7, $8, $9, $10, 'OPEN')
         RETURNING id`,
        [
          auth.schoolId,
          d.term,
          d.sectionId,
          d.subjectId,
          teacherId,
          d.title,
          d.assessmentType,
          d.weightPct,
          d.maxScore,
          d.dueDate ?? null,
        ]
      );

      await appendAuditLog(db, {
        schoolId: auth.schoolId,
        actorId: auth.userId,
        actorUsername: auth.username,
        actorRole: auth.roleCode,
        action: 'GRADEBOOK_ASSESSMENT_CREATED',
        resourceType: 'gradebook_assessments',
        resourceId: ins.rows[0]!.id,
        outcome: 'SUCCESS',
        classification: 'INTERNAL',
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        metadata: d,
      });

      res.status(201).json({ ok: true, id: ins.rows[0]!.id });
    } catch (err) {
      next(err);
    }
  });

  router.get('/gradebook/assessments/:id/marks', async (req, res, next) => {
    try {
      const db = await dbProvider();
      const auth = req.auth!;
      const aRes = await db.query<{
        id: string;
        section_id: string;
        subject_id: string;
        title: string;
        max_score: string;
        weight_pct: string;
        status: string;
      }>(
        `SELECT id, section_id, subject_id, title, max_score, weight_pct, status
         FROM gradebook_assessments WHERE id = $1 AND school_id = $2`,
        [req.params.id, auth.schoolId]
      );
      const assess = aRes.rows[0];
      if (!assess) {
        res.status(404).json({ error: 'Assessment not found' });
        return;
      }
      const allowed = await canTeacherManageClass(db, auth, assess.section_id, assess.subject_id, req);
      if (!allowed) {
        res.status(403).json({ error: 'Not authorized to inspect marks for this assessment' });
        return;
      }

      const roster = await db.query(
        `SELECT s.id AS student_id, s.student_code, s.full_name, sm.score, sm.teacher_comment, sm.updated_at
         FROM students s
         LEFT JOIN student_marks sm ON sm.assessment_id = $3 AND sm.student_id = s.id
         WHERE s.school_id = $1 AND s.section_id = $2
           AND s.enrollment_status IN ('ENROLLED', 'NEW_ADMISSION', 'TRANSFERRED_IN')
         ORDER BY s.full_name ASC`,
        [auth.schoolId, assess.section_id, assess.id]
      );
      res.json({ assessment: assess, marks: roster.rows });
    } catch (err) {
      next(err);
    }
  });

  router.post('/gradebook/assessments/:id/marks', requirePermission('academics.grades.manage'), async (req, res, next) => {
    try {
      const parsed = batchMarksSchema.safeParse(req.body);
      if (!parsed.success) {
        const issueMsg = parsed.error.issues
          .map((iss) => `${iss.path.join('.') || 'marks'}: ${iss.message}`)
          .join('; ');
        res.status(400).json({
          error: `Invalid marks submission: ${issueMsg}`,
          code: 'VALIDATION_ERROR',
          detail: `Invalid marks submission: ${issueMsg}`,
        });
        return;
      }
      const db = await dbProvider();
      const auth = req.auth!;
      const meta = getClientMeta(req);

      const aRes = await db.query<{
        id: string;
        section_id: string;
        subject_id: string;
        max_score: string;
        status: string;
      }>(`SELECT id, section_id, subject_id, max_score, status FROM gradebook_assessments WHERE id = $1 AND school_id = $2`, [
        req.params.id,
        auth.schoolId,
      ]);
      const assess = aRes.rows[0];
      if (!assess) {
        res.status(404).json({ error: 'Assessment not found' });
        return;
      }
      if (assess.status === 'LOCKED') {
        res.status(409).json({ error: 'Assessment marks are locked after official report card publication' });
        return;
      }

      const allowed = await canTeacherManageClass(db, auth, assess.section_id, assess.subject_id, req);
      if (!allowed) {
        res.status(403).json({ error: 'Not authorized to record marks for this class or subject' });
        return;
      }

      const maxScore = Number(assess.max_score);
      for (const e of parsed.data.entries) {
        if (e.score > maxScore) {
          const msg = `Score ${e.score} exceeds maximum possible score (${maxScore}).`;
          res.status(400).json({ error: msg, code: 'VALIDATION_ERROR', detail: msg });
          return;
        }
      }

      await db.withTransaction(async (tx) => {
        for (const e of parsed.data.entries) {
          await tx.query(
            `INSERT INTO student_marks (school_id, assessment_id, student_id, score, teacher_comment, recorded_by, updated_by)
             VALUES ($1, $2, $3, $4, $5, $6, $6)
             ON CONFLICT (assessment_id, student_id)
             DO UPDATE SET score = EXCLUDED.score,
                           teacher_comment = COALESCE(EXCLUDED.teacher_comment, student_marks.teacher_comment),
                           updated_by = EXCLUDED.updated_by,
                           updated_at = NOW()`,
            [auth.schoolId, assess.id, e.studentId, e.score, e.teacherComment ?? null, auth.userId]
          );

          // Recompute student weighted GPA across all graded assessments
          const avgRes = await tx.query<{ weighted_avg: string | null }>(
            `SELECT
               CASE WHEN SUM(ga.weight_pct) > 0
                 THEN ROUND((SUM((sm.score / ga.max_score) * ga.weight_pct) / SUM(ga.weight_pct)) * 100, 2)::text
                 ELSE NULL
               END AS weighted_avg
             FROM student_marks sm
             JOIN gradebook_assessments ga ON ga.id = sm.assessment_id
             WHERE sm.student_id = $1`,
            [e.studentId]
          );
          if (avgRes.rows[0]?.weighted_avg) {
            const newGpa = Number(avgRes.rows[0].weighted_avg);
            const stuAttRes = await tx.query<{ attendance_rate: string }>(
              `SELECT attendance_rate FROM students WHERE id = $1`,
              [e.studentId]
            );
            const attRate = Number(stuAttRes.rows[0]?.attendance_rate ?? 90);
            const risk = computeEarlyWarningSignals(newGpa, attRate, 0);
            await tx.query(
              `UPDATE students SET gpa_avg = $1, at_academic_risk = $2, support_required = $3 WHERE id = $4`,
              [newGpa, risk.atAcademicRisk, risk.supportRequired, e.studentId]
            );
          }
        }
      });

      await appendAuditLog(db, {
        schoolId: auth.schoolId,
        actorId: auth.userId,
        actorUsername: auth.username,
        actorRole: auth.roleCode,
        action: 'GRADEBOOK_MARKS_RECORDED',
        resourceType: 'gradebook_assessments',
        resourceId: assess.id,
        outcome: 'SUCCESS',
        classification: 'INTERNAL',
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        metadata: { count: parsed.data.entries.length },
      });

      res.json({ ok: true, recorded: parsed.data.entries.length });
    } catch (err) {
      next(err);
    }
  });

  // Generate draft/ready report cards for a section (Coordinator / Director / Vice Director only)
  router.post('/report-cards/generate', requirePermission('academics.grades.verify'), async (req, res, next) => {
    try {
      const bodySchema = z.object({
        sectionId: z.string().uuid(),
        term: z.string().trim().min(2).max(30).default('Semester 2'),
      });
      const parsed = bodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'sectionId and term are required' });
        return;
      }
      const db = await dbProvider();
      const auth = req.auth!;
      const meta = getClientMeta(req);
      const { sectionId, term } = parsed.data;

      const students = await db.query<{
        id: string;
        student_code: string;
        gpa_avg: string;
        attendance_rate: string;
        conduct_status: string;
      }>(
        `SELECT id, student_code, gpa_avg, attendance_rate, conduct_status
         FROM students WHERE school_id = $1 AND section_id = $2
           AND enrollment_status IN ('ENROLLED', 'NEW_ADMISSION', 'TRANSFERRED_IN')
         ORDER BY gpa_avg DESC`,
        [auth.schoolId, sectionId]
      );

      if (students.rows.length === 0) {
        res.status(404).json({ error: 'No active students found in selected section' });
        return;
      }

      const generatedIds: string[] = [];
      await db.withTransaction(async (tx) => {
        for (let idx = 0; idx < students.rows.length; idx++) {
          const st = students.rows[idx]!;
          const subjMarks = await tx.query<{ subject_name: string; weighted_score: string }>(
            `SELECT sub.name AS subject_name,
                    ROUND((SUM((sm.score / ga.max_score) * ga.weight_pct) / NULLIF(SUM(ga.weight_pct), 0)) * 100, 1)::text AS weighted_score
             FROM student_marks sm
             JOIN gradebook_assessments ga ON ga.id = sm.assessment_id
             JOIN subjects sub ON sub.id = ga.subject_id
             WHERE sm.student_id = $1 AND ga.term = $2
             GROUP BY sub.name`,
            [st.id, term]
          );

          const breakdown =
            subjMarks.rows.length > 0
              ? subjMarks.rows.map((r) => ({
                  subject: r.subject_name,
                  score: Number(r.weighted_score),
                  grade: computeMoeLetterGrade(Number(r.weighted_score)),
                }))
              : [
                  {
                    subject: 'Cumulative Continuous Assessment',
                    score: Number(st.gpa_avg),
                    grade: computeMoeLetterGrade(Number(st.gpa_avg)),
                  },
                ];

          const avg = Number(
            (breakdown.reduce((acc, b) => acc + b.score, 0) / breakdown.length).toFixed(2)
          );
          const total = Number(breakdown.reduce((acc, b) => acc + b.score, 0).toFixed(2));
          const verRes = await tx.query<{ max_ver: number }>(
            `SELECT COALESCE(MAX(version_no), 0)::int AS max_ver FROM report_cards WHERE student_id = $1 AND term = $2`,
            [st.id, term]
          );
          const nextVer = (verRes.rows[0]?.max_ver ?? 0) + 1;

          const ins = await tx.query<{ id: string }>(
            `INSERT INTO report_cards (
               school_id, student_id, academic_year, term, version_no,
               total_score, avg_score, letter_grade, rank_in_section, total_students_in_section,
               attendance_pct, conduct_rating, subject_breakdown, teacher_comment, status, verification_code
             ) VALUES (
               $1, $2, '2018 E.C.', $3, $4,
               $5, $6, $7, $8, $9,
               $10, $11, $12::jsonb, $13, 'READY_FOR_REVIEW', $14
             ) RETURNING id`,
            [
              auth.schoolId,
              st.id,
              term,
              nextVer,
              total,
              avg,
              computeMoeLetterGrade(avg),
              idx + 1,
              students.rows.length,
              Number(st.attendance_rate),
              st.conduct_status,
              JSON.stringify(breakdown),
              avg >= 75
                ? 'Strong academic achievement and reliable participation.'
                : 'Recommended for targeted review in weaker continuous assessment units.',
              generateVerificationCode(`RC-${st.student_code.slice(-4)}`),
            ]
          );
          generatedIds.push(ins.rows[0]!.id);
        }
      });

      await appendAuditLog(db, {
        schoolId: auth.schoolId,
        actorId: auth.userId,
        actorUsername: auth.username,
        actorRole: auth.roleCode,
        action: 'REPORT_CARDS_GENERATED',
        resourceType: 'sections',
        resourceId: sectionId,
        outcome: 'SUCCESS',
        classification: 'INTERNAL',
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        metadata: { term, generatedCount: generatedIds.length },
      });

      res.status(201).json({ ok: true, generatedCount: generatedIds.length, reportCardIds: generatedIds });
    } catch (err) {
      next(err);
    }
  });

  router.get('/report-cards', async (req, res, next) => {
    try {
      const db = await dbProvider();
      const auth = req.auth!;
      const sectionId = typeof req.query.sectionId === 'string' ? req.query.sectionId : '';
      const studentId = typeof req.query.studentId === 'string' ? req.query.studentId : '';

      if (studentId) {
        const ok = await canAccessStudentRecord(db, auth, studentId, req, 'report cards');
        if (!ok) {
          res.status(403).json({ error: 'Not authorized to access this student report card' });
          return;
        }
      } else if (!['DIRECTOR', 'VICE_DIRECTOR', 'EXAM_COORDINATOR', 'REGISTRAR', 'TEACHER'].includes(auth.roleCode)) {
        res.status(403).json({ error: 'studentId is required for student/parent report card lookup' });
        return;
      }

      const params: unknown[] = [auth.schoolId];
      let where = 'WHERE rc.school_id = $1';
      if (studentId) {
        params.push(studentId);
        where += ` AND rc.student_id = $${params.length}`;
      }
      if (sectionId) {
        params.push(sectionId);
        where += ` AND s.section_id = $${params.length}`;
      }
      // Students & Parents only ever see PUBLISHED official report cards
      if (auth.roleCode === 'STUDENT' || auth.roleCode === 'PARENT') {
        where += ` AND rc.status = 'PUBLISHED'`;
      }

      const rows = await db.query(
        `SELECT rc.*, s.student_code, s.full_name AS student_name, g.name AS grade_name, sec.name AS section_name
         FROM report_cards rc
         JOIN students s ON s.id = rc.student_id
         JOIN grades g ON g.id = s.grade_id
         JOIN sections sec ON sec.id = s.section_id
         ${where}
         ORDER BY rc.created_at DESC LIMIT 100`,
        params
      );
      res.json({ reportCards: rows.rows });
    } catch (err) {
      next(err);
    }
  });

  router.post('/report-cards/:id/publish', requirePermission('academics.grades.verify'), async (req, res, next) => {
    try {
      const principalComment =
        typeof req.body?.principalComment === 'string' && req.body.principalComment.trim()
          ? req.body.principalComment.trim()
          : 'Verified by Examination Office and approved for official distribution.';
      const db = await dbProvider();
      const auth = req.auth!;
      const meta = getClientMeta(req);

      const rcRes = await db.query<{
        id: string;
        student_id: string;
        term: string;
        status: string;
        subject_breakdown: unknown[];
      }>(`SELECT id, student_id, term, status, subject_breakdown FROM report_cards WHERE id = $1 AND school_id = $2`, [
        req.params.id,
        auth.schoolId,
      ]);
      const rc = rcRes.rows[0];
      if (!rc) {
        res.status(404).json({ error: 'Report card not found' });
        return;
      }
      if (!Array.isArray(rc.subject_breakdown) || rc.subject_breakdown.length === 0) {
        res.status(400).json({ error: 'Report card readiness check failed: no subject marks recorded' });
        return;
      }

      await db.withTransaction(async (tx) => {
        await tx.query(
          `UPDATE report_cards SET status = 'SUPERSEDED'
           WHERE student_id = $1 AND term = $2 AND status = 'PUBLISHED' AND id <> $3`,
          [rc.student_id, rc.term, rc.id]
        );
        await tx.query(
          `UPDATE report_cards
           SET status = 'PUBLISHED', principal_comment = $1, published_by = $2, published_at = NOW()
           WHERE id = $3`,
          [principalComment, auth.userId, rc.id]
        );
      });

      await appendAuditLog(db, {
        schoolId: auth.schoolId,
        actorId: auth.userId,
        actorUsername: auth.username,
        actorRole: auth.roleCode,
        action: 'REPORT_CARD_PUBLISHED',
        resourceType: 'report_cards',
        resourceId: rc.id,
        outcome: 'SUCCESS',
        classification: 'INTERNAL',
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        metadata: { studentId: rc.student_id, term: rc.term },
      });

      res.json({ ok: true, status: 'PUBLISHED' });
    } catch (err) {
      next(err);
    }
  });

  router.get('/report-cards/:id/pdf', async (req, res, next) => {
    try {
      const db = await dbProvider();
      const auth = req.auth!;
      const rcRes = await db.query<{
        id: string;
        student_id: string;
        student_code: string;
        student_name: string;
        grade_name: string;
        section_name: string;
        academic_year: string;
        term: string;
        version_no: number;
        avg_score: string;
        letter_grade: string;
        rank_in_section: number | null;
        total_students_in_section: number | null;
        attendance_pct: string;
        conduct_rating: string;
        subject_breakdown: Array<{ subject: string; score: number; grade: string }>;
        teacher_comment: string | null;
        principal_comment: string | null;
        status: string;
        verification_code: string;
      }>(
        `SELECT rc.*, s.student_code, s.full_name AS student_name, g.name AS grade_name, sec.name AS section_name
         FROM report_cards rc
         JOIN students s ON s.id = rc.student_id
         JOIN grades g ON g.id = s.grade_id
         JOIN sections sec ON sec.id = s.section_id
         WHERE rc.id = $1 AND rc.school_id = $2`,
        [req.params.id, auth.schoolId]
      );
      const rc = rcRes.rows[0];
      if (!rc) {
        res.status(404).json({ error: 'Report card not found' });
        return;
      }
      const allowed = await canAccessStudentRecord(db, auth, rc.student_id, req, 'report card PDF');
      if (!allowed) {
        res.status(403).json({ error: 'Not authorized to access this report card PDF' });
        return;
      }
      if ((auth.roleCode === 'STUDENT' || auth.roleCode === 'PARENT') && rc.status !== 'PUBLISHED') {
        res.status(403).json({ error: 'Draft report card is not yet published' });
        return;
      }

      const reqLang = resolveRequestLang(req);
      const pdfLabels = getPdfLabels(reqLang);
      const qrPng = await QRCode.toBuffer(
        `AMHSMS|REPORT_CARD|${rc.verification_code}|${rc.student_code}|AVG=${rc.avg_score}`,
        { width: 96, margin: 1 }
      );
      const ts = formatAddisAbabaTimestamp(new Date(), reqLang);

      const pdfBuffer = await new Promise<Buffer>((resolve, reject) => {
        const doc = new PDFDocument({ margin: 44, size: 'A4' });
        configureEthiopicPdfDocument(doc);
        const chunks: Buffer[] = [];
        doc.on('data', (c: Buffer) => chunks.push(c));
        doc.on('end', () => resolve(Buffer.concat(chunks)));
        doc.on('error', reject);

        doc.fontSize(16).fillColor('#1e1b4b').text(pdfLabels.reportCardTitle, { align: 'center' });
        doc.fontSize(10).fillColor('#475569').text(`${pdfLabels.academicYear}: ${rc.academic_year} • ${pdfLabels.term}: ${rc.term} (${pdfLabels.version} v${rc.version_no})`, { align: 'center' });
        doc.moveDown(1);

        doc.fillColor('#0f172a').fontSize(11);
        doc.text(`${pdfLabels.studentLabel}: ${rc.student_name} (${rc.student_code})`);
        doc.text(`${pdfLabels.gradeSectionLabel}: ${rc.grade_name} — ${rc.section_name}`);
        doc.text(`${pdfLabels.avgScoreLabel}: ${rc.avg_score}% (${rc.letter_grade})   |   ${pdfLabels.classRankLabel}: ${rc.rank_in_section ?? '-'} / ${rc.total_students_in_section ?? '-'}`);
        doc.text(`${pdfLabels.attendanceLabel}: ${rc.attendance_pct}%   |   ${pdfLabels.conductLabel}: ${rc.conduct_rating}`);
        doc.moveDown(1);

        doc.fontSize(12).fillColor('#1e1b4b').text(pdfLabels.subjectBreakdown);
        doc.moveDown(0.4);
        doc.fontSize(10).fillColor('#0f172a');
        for (const item of rc.subject_breakdown || []) {
          doc.text(`• ${item.subject}: ${item.score}% (${item.grade})`);
        }
        doc.moveDown(1);
        if (rc.teacher_comment) doc.text(`${pdfLabels.homeroomComment}: ${rc.teacher_comment}`);
        if (rc.principal_comment) doc.text(`${pdfLabels.directorNote}: ${rc.principal_comment}`);
        doc.moveDown(1);
        doc.fontSize(9).fillColor('#64748b').text(`${pdfLabels.verificationCode}: ${rc.verification_code} | ${pdfLabels.generatedLabel}: ${ts.ethiopian} (${ts.gregorian})`);
        doc.image(qrPng, 455, 650, { width: 90 });
        doc.end();
      });

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="${rc.student_code}_Report_Card_v${rc.version_no}.pdf"`);
      res.send(pdfBuffer);
    } catch (err) {
      next(err);
    }
  });

  // ----------------- 4. ASSIGNMENTS & LEARNING MATERIALS -----------------
  router.get('/assignments', async (req, res, next) => {
    try {
      const db = await dbProvider();
      const auth = req.auth!;
      const sectionId = typeof req.query.sectionId === 'string' ? req.query.sectionId : '';

      const params: unknown[] = [auth.schoolId];
      let where = 'WHERE a.school_id = $1';

      if (auth.roleCode === 'STUDENT') {
        const stu = await resolveStudentProfile(db, auth.schoolId, auth.userId);
        if (!stu) {
          res.json({ assignments: [] });
          return;
        }
        params.push(stu.section_id);
        where += ` AND a.section_id = $${params.length}`;
      } else if (auth.roleCode === 'TEACHER') {
        const tch = await resolveTeacherProfile(db, auth.schoolId, auth.userId);
        if (!tch) {
          res.json({ assignments: [] });
          return;
        }
        params.push(tch.id);
        where += ` AND a.teacher_id = $${params.length}`;
      } else if (auth.roleCode === 'PARENT' && typeof req.query.studentId === 'string') {
        const ok = await canAccessStudentRecord(db, auth, req.query.studentId, req, 'child assignments');
        if (!ok) {
          res.status(403).json({ error: 'Not authorized to inspect assignments for this student' });
          return;
        }
        const stuSec = await db.query<{ section_id: string }>(`SELECT section_id FROM students WHERE id = $1`, [
          req.query.studentId,
        ]);
        if (stuSec.rows[0]) {
          params.push(stuSec.rows[0].section_id);
          where += ` AND a.section_id = $${params.length}`;
        }
      }

      if (sectionId) {
        params.push(sectionId);
        where += ` AND a.section_id = $${params.length}`;
      }

      const rows = await db.query(
        `SELECT a.*, sec.name AS section_name, sub.name AS subject_name, ts.full_name AS teacher_name,
                (SELECT COUNT(*) FROM assignment_submissions sub_m WHERE sub_m.assignment_id = a.id)::int AS submission_count
         FROM assignments a
         JOIN sections sec ON sec.id = a.section_id
         JOIN subjects sub ON sub.id = a.subject_id
         JOIN teachers_staff ts ON ts.id = a.teacher_id
         ${where}
         ORDER BY a.due_date DESC`,
        params
      );
      res.json({ assignments: rows.rows });
    } catch (err) {
      next(err);
    }
  });

  router.post('/assignments', requirePermission('academics.assignments.manage'), async (req, res, next) => {
    try {
      const parsed = createAssignmentSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid assignment data' });
        return;
      }
      const db = await dbProvider();
      const auth = req.auth!;
      const d = parsed.data;
      const allowed = await canTeacherManageClass(db, auth, d.sectionId, d.subjectId, req);
      if (!allowed) {
        res.status(403).json({ error: 'Not authorized to publish assignments for this class/subject' });
        return;
      }
      const tch = await resolveTeacherProfile(db, auth.schoolId, auth.userId);
      const teacherId = tch?.id ?? (await db.query<{ id: string }>(`SELECT id FROM teachers_staff WHERE school_id = $1 LIMIT 1`, [auth.schoolId])).rows[0]?.id;
      const ins = await db.query<{ id: string }>(
        `INSERT INTO assignments (
           school_id, academic_year, section_id, subject_id, teacher_id,
           title, instructions, due_date, max_points, status
         ) VALUES ($1, '2018 E.C.', $2, $3, $4, $5, $6, $7, $8, 'PUBLISHED') RETURNING id`,
        [auth.schoolId, d.sectionId, d.subjectId, teacherId, d.title, d.instructions, d.dueDate, d.maxPoints]
      );
      res.status(201).json({ ok: true, id: ins.rows[0]!.id });
    } catch (err) {
      next(err);
    }
  });

  router.post('/assignments/:id/submit', requirePermission('academics.assignments.submit'), async (req, res, next) => {
    try {
      const parsed = submitAssignmentSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Submission answer text is required' });
        return;
      }
      const db = await dbProvider();
      const auth = req.auth!;
      const stu = await resolveStudentProfile(db, auth.schoolId, auth.userId);
      if (!stu) {
        res.status(403).json({ error: 'Student profile is not linked to this account' });
        return;
      }

      const asgRes = await db.query<{ id: string; section_id: string; due_date: string }>(
        `SELECT id, section_id, due_date FROM assignments WHERE id = $1 AND school_id = $2`,
        [req.params.id, auth.schoolId]
      );
      const asg = asgRes.rows[0];
      if (!asg) {
        res.status(404).json({ error: 'Assignment not found' });
        return;
      }
      if (asg.section_id !== stu.section_id) {
        res.status(403).json({ error: 'Cannot submit an assignment belonging to another section' });
        return;
      }

      const isLate = new Date().toISOString().slice(0, 10) > String(asg.due_date).slice(0, 10);
      await db.query(
        `INSERT INTO assignment_submissions (
           school_id, assignment_id, student_id, submission_text, attachment_ref, status
         ) VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (assignment_id, student_id)
         DO UPDATE SET submission_text = EXCLUDED.submission_text,
                       attachment_ref = EXCLUDED.attachment_ref,
                       submitted_at = NOW(),
                       status = EXCLUDED.status`,
        [
          auth.schoolId,
          asg.id,
          stu.id,
          parsed.data.submissionText,
          parsed.data.attachmentRef ?? null,
          isLate ? 'LATE' : 'SUBMITTED',
        ]
      );
      res.status(201).json({ ok: true, status: isLate ? 'LATE' : 'SUBMITTED' });
    } catch (err) {
      next(err);
    }
  });

  router.get('/assignments/:id/submissions', requirePermission('academics.assignments.manage'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const auth = req.auth!;
      const asgRes = await db.query<{ section_id: string; subject_id: string; max_points: string }>(
        `SELECT section_id, subject_id, max_points FROM assignments WHERE id = $1 AND school_id = $2`,
        [req.params.id, auth.schoolId]
      );
      const asg = asgRes.rows[0];
      if (!asg) {
        res.status(404).json({ error: 'Assignment not found' });
        return;
      }
      const allowed = await canTeacherManageClass(db, auth, asg.section_id, asg.subject_id, req);
      if (!allowed) {
        res.status(403).json({ error: 'Not authorized to view submissions for this class assignment' });
        return;
      }

      const rows = await db.query(
        `SELECT sub_m.*, s.student_code, s.full_name
         FROM assignment_submissions sub_m
         JOIN students s ON s.id = sub_m.student_id
         WHERE sub_m.assignment_id = $1
         ORDER BY sub_m.submitted_at DESC`,
        [req.params.id]
      );
      res.json({ maxPoints: asg.max_points, submissions: rows.rows });
    } catch (err) {
      next(err);
    }
  });

  router.post('/assignments/:id/grade', requirePermission('academics.assignments.manage'), async (req, res, next) => {
    try {
      const parsed = gradeSubmissionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid grading payload' });
        return;
      }
      const db = await dbProvider();
      const auth = req.auth!;
      const asgRes = await db.query<{ section_id: string; subject_id: string; max_points: string }>(
        `SELECT section_id, subject_id, max_points FROM assignments WHERE id = $1 AND school_id = $2`,
        [req.params.id, auth.schoolId]
      );
      const asg = asgRes.rows[0];
      if (!asg) {
        res.status(404).json({ error: 'Assignment not found' });
        return;
      }
      if (parsed.data.score > Number(asg.max_points)) {
        res.status(400).json({ error: `Score cannot exceed maxPoints (${asg.max_points})` });
        return;
      }
      const allowed = await canTeacherManageClass(db, auth, asg.section_id, asg.subject_id, req);
      if (!allowed) {
        res.status(403).json({ error: 'Not authorized to grade this assignment' });
        return;
      }
      const upd = await db.query(
        `UPDATE assignment_submissions
         SET score = $1, feedback = $2, graded_by = $3, graded_at = NOW(), status = 'GRADED'
         WHERE assignment_id = $4 AND student_id = $5 RETURNING id`,
        [parsed.data.score, parsed.data.feedback, auth.userId, req.params.id, parsed.data.studentId]
      );
      if (!upd.rows[0]) {
        res.status(404).json({ error: 'Submission not found for student' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.get('/materials', async (req, res, next) => {
    try {
      const db = await dbProvider();
      const rows = await db.query(
        `SELECT lm.*, g.name AS grade_name, sub.name AS subject_name, ts.full_name AS teacher_name
         FROM learning_materials lm
         JOIN grades g ON g.id = lm.grade_id
         JOIN subjects sub ON sub.id = lm.subject_id
         JOIN teachers_staff ts ON ts.id = lm.teacher_id
         WHERE lm.school_id = $1 ORDER BY lm.created_at DESC LIMIT 60`,
        [req.auth!.schoolId]
      );
      res.json({ materials: rows.rows });
    } catch (err) {
      next(err);
    }
  });

  router.post('/materials', requirePermission('academics.assignments.manage'), async (req, res, next) => {
    try {
      const parsed = createMaterialSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid learning material data' });
        return;
      }
      const db = await dbProvider();
      const auth = req.auth!;
      const tch = await resolveTeacherProfile(db, auth.schoolId, auth.userId);
      const teacherId = tch?.id ?? (await db.query<{ id: string }>(`SELECT id FROM teachers_staff WHERE school_id = $1 LIMIT 1`, [auth.schoolId])).rows[0]?.id;
      const d = parsed.data;
      const ins = await db.query<{ id: string }>(
        `INSERT INTO learning_materials (
           school_id, grade_id, subject_id, teacher_id, title, topic, material_type, content_summary, resource_url
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
        [auth.schoolId, d.gradeId, d.subjectId, teacherId, d.title, d.topic ?? null, d.materialType, d.contentSummary, d.resourceUrl ?? null]
      );
      res.status(201).json({ ok: true, id: ins.rows[0]!.id });
    } catch (err) {
      next(err);
    }
  });

  // ----------------- 5. EARLY WARNING & INTERVENTIONS -----------------
  router.get('/early-warning', requirePermission('academics.early_warning.manage'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const auth = req.auth!;
      let sectionFilter = '';
      const params: unknown[] = [auth.schoolId];
      if (auth.roleCode === 'TEACHER') {
        const tch = await resolveTeacherProfile(db, auth.schoolId, auth.userId);
        if (!tch) {
          res.json({ atRiskStudents: [], interventions: [] });
          return;
        }
        params.push(tch.id);
        sectionFilter = ` AND s.section_id IN (SELECT section_id FROM teacher_subject_assignments WHERE teacher_id = $2 UNION SELECT id FROM sections WHERE homeroom_teacher_id = $2)`;
      }

      const [atRiskRes, interventionsRes] = await Promise.all([
        db.query(
          `SELECT s.id, s.student_code, s.full_name, g.name AS grade_name, sec.name AS section_name,
                  s.gpa_avg, s.attendance_rate, s.conduct_status
           FROM students s
           JOIN grades g ON g.id = s.grade_id
           JOIN sections sec ON sec.id = s.section_id
           WHERE s.school_id = $1 AND s.enrollment_status IN ('ENROLLED', 'NEW_ADMISSION', 'TRANSFERRED_IN')
             AND (s.at_academic_risk = true OR s.gpa_avg < 65 OR s.attendance_rate < 85)${sectionFilter}
           ORDER BY s.gpa_avg ASC LIMIT 40`,
          params
        ),
        db.query(
          `SELECT si.*, s.student_code, s.full_name AS student_name, sec.name AS section_name
           FROM student_interventions si
           JOIN students s ON s.id = si.student_id
           JOIN sections sec ON sec.id = s.section_id
           WHERE si.school_id = $1${sectionFilter.replace(/s\.section_id/g, 's.section_id')}
           ORDER BY si.created_at DESC LIMIT 30`,
          params
        ),
      ]);

      const enriched = atRiskRes.rows.map((st) => ({
        ...st,
        signals: computeEarlyWarningSignals(Number(st.gpa_avg), Number(st.attendance_rate), 0),
      }));

      res.json({ atRiskStudents: enriched, interventions: interventionsRes.rows });
    } catch (err) {
      next(err);
    }
  });

  router.post('/early-warning/interventions', requirePermission('academics.early_warning.manage'), async (req, res, next) => {
    try {
      const parsed = createInterventionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid intervention payload' });
        return;
      }
      const db = await dbProvider();
      const auth = req.auth!;
      const allowed = await canAccessStudentRecord(db, auth, parsed.data.studentId, req, 'early warning intervention');
      if (!allowed) {
        res.status(403).json({ error: 'Not authorized to log intervention for this student' });
        return;
      }

      const stuRes = await db.query<{ gpa_avg: string; attendance_rate: string }>(
        `SELECT gpa_avg, attendance_rate FROM students WHERE id = $1`,
        [parsed.data.studentId]
      );
      const stu = stuRes.rows[0];
      if (!stu) {
        res.status(404).json({ error: 'Student not found' });
        return;
      }
      const signals = computeEarlyWarningSignals(Number(stu.gpa_avg), Number(stu.attendance_rate), 0);

      const ins = await db.query<{ id: string }>(
        `INSERT INTO student_interventions (
           school_id, student_id, risk_level, trigger_reasons, action_plan, assigned_to, status, created_by
         ) VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $6) RETURNING id`,
        [
          auth.schoolId,
          parsed.data.studentId,
          signals.riskLevel,
          JSON.stringify(signals.reasons),
          parsed.data.actionPlan,
          auth.userId,
          parsed.data.status,
        ]
      );
      res.status(201).json({ ok: true, id: ins.rows[0]!.id });
    } catch (err) {
      next(err);
    }
  });

  // Teacher Lesson Plans & Curriculum Unit Submission
  router.get('/lesson-plans', requirePermission('portal.teacher.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const teacher = await resolveTeacherProfile(db, req.auth!.schoolId, req.auth!.userId);
      const rows = await db.query(
        `SELECT lp.*, sec.name AS section_name, sub.name AS subject_name
         FROM lesson_plans lp
         JOIN sections sec ON sec.id = lp.section_id
         JOIN subjects sub ON sub.id = lp.subject_id
         WHERE lp.school_id = $1 AND ($2::uuid IS NULL OR lp.teacher_id = $2)
         ORDER BY lp.created_at DESC LIMIT 40`,
        [req.auth!.schoolId, teacher?.id ?? null]
      );
      res.json({ lessonPlans: rows.rows });
    } catch (err) {
      next(err);
    }
  });

  router.post('/lesson-plans', requirePermission('academics.grades.manage'), async (req, res, next) => {
    try {
      const schema = z.object({
        sectionId: z.string().uuid(),
        subjectId: z.string().uuid(),
        unitTitle: z.string().trim().min(4).max(180),
        lessonTopic: z.string().trim().min(4).max(200),
        ethiopianWeek: z.string().trim().min(3).max(40),
        objectives: z.string().trim().min(10).max(2000),
        activities: z.string().trim().min(10).max(2000),
        homeworkNotes: z.string().trim().max(500).optional().default(''),
        submitNow: z.boolean().optional().default(true),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid lesson plan details' });
        return;
      }
      const d = parsed.data;
      const db = await dbProvider();
      const ok = await canTeacherManageClass(db, req.auth!, d.sectionId, d.subjectId, req);
      if (!ok) {
        res.status(403).json({ error: 'Teacher is not assigned to this section/subject' });
        return;
      }
      const teacher = await resolveTeacherProfile(db, req.auth!.schoolId, req.auth!.userId);
      if (!teacher) {
        res.status(403).json({ error: 'Teacher profile missing' });
        return;
      }
      const created = await db.query(
        `INSERT INTO lesson_plans (
           school_id, teacher_id, section_id, subject_id, unit_title, lesson_topic,
           ethiopian_week, objectives, activities, homework_notes, status
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *`,
        [
          req.auth!.schoolId,
          teacher.id,
          d.sectionId,
          d.subjectId,
          d.unitTitle,
          d.lessonTopic,
          d.ethiopianWeek,
          d.objectives,
          d.activities,
          d.homeworkNotes,
          d.submitNow ? 'SUBMITTED' : 'DRAFT',
        ]
      );
      res.status(201).json({ lessonPlan: created.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  // ─────────── SEMESTER GRADE SHEETS ───────────────────────────────────────

  // GET /academics/semester-marks – list sheets for teacher (or all for head review)
  router.get('/semester-marks', async (req, res, next) => {
    try {
      const db = await dbProvider();
      const auth = req.auth!;
      const meta = getClientMeta(req);
      const allowedRoles = ['DIRECTOR', 'VICE_DIRECTOR', 'ACADEMIC_AFFAIRS', 'EXAM_COORDINATOR', 'DEPARTMENT_HEAD', 'REGISTRAR', 'TEACHER'];
      if (!allowedRoles.includes(auth.roleCode)) {
        await appendAuditLog(db, {
          schoolId: auth.schoolId,
          actorId: auth.userId,
          actorUsername: auth.username,
          actorRole: auth.roleCode,
          action: 'DENIED:semester_marks.list',
          resourceType: 'semester_grade_sheets',
          outcome: 'DENIED',
          classification: 'RESTRICTED',
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        });
        await recordSecurityEvent(db, {
          schoolId: auth.schoolId,
          eventCode: 'UNAUTHORIZED_PORTAL_ACCESS',
          category: 'AUTHZ',
          severity: 'HIGH',
          detectionSource: 'ACADEMICS_GRADE_GUARD',
          actorUserId: auth.userId,
          actorUsername: auth.username,
          actorRole: auth.roleCode,
          targetResource: 'semester_grade_sheets',
          sourceIp: meta.ipAddress,
          httpMethod: req.method,
          requestPath: req.originalUrl,
          httpStatus: 403,
          userAgent: meta.userAgent,
          summary: `Unauthorized access attempt by ${auth.username} (${auth.roleCode}) to semester grade sheets.`,
        });
        res.status(403).json({
          error: 'Not authorized to inspect semester grade sheets.',
          code: 'FORBIDDEN',
          detail: 'Missing required role scope for semester grade sheets',
        });
        return;
      }
      const { sectionId, subjectId, semester, examType } = req.query as Record<string, string>;

      let where = `sgs.school_id = $1`;
      const params: unknown[] = [auth.schoolId];

      if (auth.roleCode === 'TEACHER') {
        const tch = await resolveTeacherProfile(db, auth.schoolId, auth.userId);
        if (!tch) { res.json({ sheets: [] }); return; }
        params.push(tch.id);
        where += ` AND sgs.teacher_id = $${params.length}`;
      }
      if (sectionId) { params.push(sectionId); where += ` AND sgs.section_id = $${params.length}`; }
      if (subjectId) { params.push(subjectId); where += ` AND sgs.subject_id = $${params.length}`; }
      if (semester)  { params.push(semester);  where += ` AND sgs.semester = $${params.length}`; }
      if (examType)  { params.push(examType);  where += ` AND sgs.exam_type = $${params.length}`; }

      const rows = await db.query(
        `SELECT sgs.*, sec.name AS section_name, g.name AS grade_name,
                sub.name AS subject_name, ts.full_name AS teacher_name,
                (SELECT COUNT(*) FROM semester_grade_entries e WHERE e.sheet_id = sgs.id) AS entry_count
         FROM semester_grade_sheets sgs
         JOIN sections sec ON sec.id = sgs.section_id
         JOIN grades g ON g.id = sec.grade_id
         JOIN subjects sub ON sub.id = sgs.subject_id
         JOIN teachers_staff ts ON ts.id = sgs.teacher_id
         WHERE ${where}
         ORDER BY sgs.created_at DESC LIMIT 100`,
        params
      );
      res.json({ sheets: rows.rows });
    } catch (err) { next(err); }
  });

  // GET /academics/semester-marks/:sheetId/entries – load roster with current scores
  router.get('/semester-marks/:sheetId/entries', async (req, res, next) => {
    try {
      const db = await dbProvider();
      const auth = req.auth!;
      const meta = getClientMeta(req);
      const allowedRoles = ['DIRECTOR', 'VICE_DIRECTOR', 'ACADEMIC_AFFAIRS', 'EXAM_COORDINATOR', 'DEPARTMENT_HEAD', 'REGISTRAR', 'TEACHER'];
      if (!allowedRoles.includes(auth.roleCode)) {
        res.status(403).json({ error: 'Not authorized to inspect grade sheet entries.', code: 'FORBIDDEN' });
        return;
      }
      const { sheetId } = req.params;

      const sheetRow = await db.query<{
        id: string; school_id: string; section_id: string; subject_id: string; teacher_id: string; status: string;
      }>(`SELECT id, school_id, section_id, subject_id, teacher_id, status FROM semester_grade_sheets WHERE id = $1`, [sheetId]);
      const sheet = sheetRow.rows[0];
      if (!sheet || sheet.school_id !== auth.schoolId) { res.status(404).json({ error: 'Sheet not found' }); return; }

      if (auth.roleCode === 'TEACHER') {
        const tch = await resolveTeacherProfile(db, auth.schoolId, auth.userId);
        const ownsSheet = Boolean(tch && sheet.teacher_id === tch.id);
        const teachesSection = await canTeacherManageClass(db, auth, sheet.section_id, sheet.subject_id, req);
        if (!ownsSheet && !teachesSection) {
          await appendAuditLog(db, {
            schoolId: auth.schoolId,
            actorId: auth.userId,
            actorUsername: auth.username,
            actorRole: auth.roleCode,
            action: 'DENIED:semester_marks.entries',
            resourceType: 'semester_grade_sheets',
            resourceId: sheet.id,
            outcome: 'DENIED',
            classification: 'RESTRICTED',
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
          });
          res.status(403).json({
            error: 'You are not assigned to this class or subject grade sheet.',
            code: 'CLASS_SCOPE_FORBIDDEN',
          });
          return;
        }
      }

      const entries = await db.query(
        `SELECT s.id AS student_id, s.student_code, s.full_name,
                e.id AS entry_id, e.classwork, e.homework, e.quiz, e.test, e.midterm, e.total
         FROM students s
         LEFT JOIN semester_grade_entries e ON e.student_id = s.id AND e.sheet_id = $1
         WHERE s.section_id = $2 AND s.school_id = $3
           AND s.enrollment_status IN ('ENROLLED','NEW_ADMISSION','TRANSFERRED_IN')
         ORDER BY s.full_name`,
        [sheetId, sheet.section_id, auth.schoolId]
      );
      res.json({ sheet: sheetRow.rows[0], entries: entries.rows });
    } catch (err) { next(err); }
  });

  // POST /academics/semester-marks – create or get sheet, upsert entries
  router.post('/semester-marks', requirePermission('academics.grades.manage'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const auth = req.auth!;
      const tch = await resolveTeacherProfile(db, auth.schoolId, auth.userId);
      if (!tch) { res.status(403).json({ error: 'Teacher profile not found' }); return; }

      const bodySchema = z.object({
        sectionId:    z.string().uuid(),
        subjectId:    z.string().uuid(),
        semester:     z.string().min(1).max(30).default('First Semester'),
        examType:     z.enum(['Midterm','Final']).default('Midterm'),
        academicYear: z.string().min(1).max(20).default('2019 E.C.'),
        status:       z.enum(['DRAFT','SUBMITTED']).default('DRAFT'),
        entries: z.array(z.object({
          studentId: z.string().uuid(),
          classwork: z.number().min(0).max(20).nullable().optional(),
          homework:  z.number().min(0).max(10).nullable().optional(),
          quiz:      z.number().min(0).max(10).nullable().optional(),
          test:      z.number().min(0).max(20).nullable().optional(),
          midterm:   z.number().min(0).max(40).nullable().optional(),
        })),
      });
      const parsed = bodySchema.safeParse(req.body);
      if (!parsed.success) {
        const fieldBounds: Record<string, string> = {
          classwork: 'Classwork (0–20)',
          homework: 'Homework (0–10)',
          quiz: 'Quiz (0–10)',
          test: 'Test (0–20)',
          midterm: `${(req.body as { examType?: string })?.examType === 'Final' ? 'Final Exam' : 'Midterm'} (0–40)`,
        };
        const formatted = parsed.error.issues.slice(0, 3).map((iss) => {
          const [root, idx, field] = iss.path;
          if (root === 'entries' && typeof idx === 'number' && typeof field === 'string') {
            const label = fieldBounds[field] ?? field;
            return `Row #${idx + 1} ${label}: ${iss.message}`;
          }
          return `${iss.path.join('.') || 'field'}: ${iss.message}`;
        });
        const detailMsg = `Invalid semester marks: ${formatted.join('; ')}`;
        res.status(400).json({
          error: detailMsg,
          code: 'VALIDATION_ERROR',
          detail: detailMsg,
          details: parsed.error.flatten(),
        });
        return;
      }
      const d = parsed.data;

      if (d.status === 'SUBMITTED') {
        const hasAnyScore = d.entries.some(
          (e) =>
            e.classwork !== null && e.classwork !== undefined ||
            e.homework !== null && e.homework !== undefined ||
            e.quiz !== null && e.quiz !== undefined ||
            e.test !== null && e.test !== undefined ||
            e.midterm !== null && e.midterm !== undefined
        );
        if (!hasAnyScore) {
          const msg = 'Enter at least one student mark before submitting to School Head.';
          res.status(400).json({ error: msg, code: 'VALIDATION_ERROR', detail: msg });
          return;
        }
      }

      // Verify teacher owns this section/subject assignment
      const assignCheck = await db.query(
        `SELECT id FROM teacher_subject_assignments WHERE school_id=$1 AND teacher_id=$2 AND section_id=$3 AND subject_id=$4 LIMIT 1`,
        [auth.schoolId, tch.id, d.sectionId, d.subjectId]
      );
      if (!assignCheck.rows[0]) { res.status(403).json({ error: 'You are not assigned to this class/subject' }); return; }

      const existingSheet = await db.query<{ id: string; status: string }>(
        `SELECT id, status FROM semester_grade_sheets
         WHERE school_id = $1 AND academic_year = $2 AND semester = $3
           AND section_id = $4 AND subject_id = $5 AND exam_type = $6
         LIMIT 1`,
        [auth.schoolId, d.academicYear, d.semester, d.sectionId, d.subjectId, d.examType]
      );
      if (existingSheet.rows[0]?.status === 'APPROVED') {
        res.status(409).json({
          error: 'This grade sheet has already been approved by School Head.',
          code: 'CONFLICT',
        });
        return;
      }

      // Upsert sheet
      const sheetRes = await db.query<{ id: string; status: string }>(
        `INSERT INTO semester_grade_sheets
           (school_id, academic_year, semester, section_id, subject_id, teacher_id, exam_type, status, submitted_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (school_id, academic_year, semester, section_id, subject_id, exam_type)
         DO UPDATE SET
           status = CASE WHEN semester_grade_sheets.status = 'APPROVED' THEN 'APPROVED'
                         ELSE EXCLUDED.status END,
           submitted_at = CASE WHEN EXCLUDED.status = 'SUBMITTED' THEN NOW() ELSE semester_grade_sheets.submitted_at END,
           updated_at = NOW()
         RETURNING id, status`,
        [auth.schoolId, d.academicYear, d.semester, d.sectionId, d.subjectId, tch.id, d.examType,
         d.status, d.status === 'SUBMITTED' ? new Date().toISOString() : null]
      );
      const sheetId = sheetRes.rows[0]!.id;

      // Upsert entries
      for (const entry of d.entries) {
        await db.query(
          `INSERT INTO semester_grade_entries (sheet_id, student_id, classwork, homework, quiz, test, midterm, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,NOW())
           ON CONFLICT (sheet_id, student_id)
           DO UPDATE SET
             classwork  = COALESCE(EXCLUDED.classwork,  semester_grade_entries.classwork),
             homework   = COALESCE(EXCLUDED.homework,   semester_grade_entries.homework),
             quiz       = COALESCE(EXCLUDED.quiz,       semester_grade_entries.quiz),
             test       = COALESCE(EXCLUDED.test,       semester_grade_entries.test),
             midterm    = COALESCE(EXCLUDED.midterm,    semester_grade_entries.midterm),
             updated_at = NOW()`,
          [sheetId, entry.studentId, entry.classwork ?? null, entry.homework ?? null,
           entry.quiz ?? null, entry.test ?? null, entry.midterm ?? null]
        );
      }

      if (d.status === 'SUBMITTED') {
        const meta = getClientMeta(req);
        await appendAuditLog(db, {
          schoolId: auth.schoolId,
          actorId: auth.userId,
          actorUsername: auth.username,
          actorRole: auth.roleCode,
          action: 'SEMESTER_MARKS_SUBMITTED',
          resourceType: 'semester_grade_sheets',
          resourceId: sheetId,
          outcome: 'SUCCESS',
          classification: 'INTERNAL',
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          metadata: {
            sectionId: d.sectionId,
            subjectId: d.subjectId,
            semester: d.semester,
            examType: d.examType,
            academicYear: d.academicYear,
            entryCount: d.entries.length,
          },
        });
        const activeHeads = await db.query<{ id: string }>(
          `SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id
           WHERE u.school_id = $1 AND r.code IN ('DIRECTOR', 'VICE_DIRECTOR') AND u.account_status = 'ACTIVE'`,
          [auth.schoolId]
        );
        for (const head of activeHeads.rows) {
          await sendNotification(db, {
            schoolId: auth.schoolId,
            recipientUserId: head.id,
            channel: 'IN_APP',
            subject: `Semester Grade Sheet Submitted (${d.semester} • ${d.examType})`,
            body: `${auth.fullName} submitted semester marks (${d.academicYear}) for School Head review.`,
            templateKey: `semester_marks_submitted_${sheetId}`,
          }).catch(() => undefined);
        }
      }

      res.json({ ok: true, sheetId, status: d.status });
    } catch (err) { next(err); }
  });

  // POST /academics/semester-marks/:sheetId/review – Head approves or returns
  router.post('/semester-marks/:sheetId/review', requirePermission('academics.grades.verify'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const auth = req.auth!;
      const { sheetId } = req.params;
      const bodySchema = z.object({
        action: z.enum(['APPROVE','RETURN']),
        reason: z.string().max(500).optional(),
      });
      const parsed = bodySchema.safeParse(req.body);
      if (!parsed.success) { res.status(400).json({ error: 'Invalid review data' }); return; }
      const { action, reason } = parsed.data;

      const result = await db.query(
        `UPDATE semester_grade_sheets
         SET status = $1, reviewed_by = $2, reviewed_at = NOW(), return_reason = $3, updated_at = NOW()
         WHERE id = $4 AND school_id = $5 AND status IN ('SUBMITTED','UNDER_REVIEW')
         RETURNING id`,
        [action === 'APPROVE' ? 'APPROVED' : 'RETURNED', auth.userId, reason ?? null, sheetId, auth.schoolId]
      );
      if (!result.rows[0]) { res.status(404).json({ error: 'Sheet not found or not in reviewable state' }); return; }
      await appendAuditLog(db, {
        schoolId: auth.schoolId,
        actorId: auth.userId,
        actorUsername: auth.username,
        actorRole: auth.roleCode,
        action: `SEMESTER_MARKS_${action}`,
        resourceType: 'semester_grade_sheets',
        resourceId: sheetId,
        outcome: 'SUCCESS',
        classification: 'INTERNAL',
        ipAddress: getClientMeta(req).ipAddress,
        userAgent: getClientMeta(req).userAgent,
        metadata: { reason: reason ?? null },
      });
      res.json({ ok: true, sheetId, status: action === 'APPROVE' ? 'APPROVED' : 'RETURNED' });
    } catch (err) { next(err); }
  });

  // GET /academics/semester-marks/student/:studentId – student/parent view
  router.get('/semester-marks/student/:studentId', async (req, res, next) => {
    try {
      const db = await dbProvider();
      const auth = req.auth!;
      const { studentId } = req.params;

      const ok = await canAccessStudentRecord(db, auth, studentId, req, 'semester marks');
      if (!ok) { res.status(403).json({ error: 'Not authorized' }); return; }

      const rows = await db.query(
        `SELECT sgs.semester, sgs.exam_type, sgs.academic_year, sgs.status,
                sub.name AS subject_name, sub.code AS subject_code,
                e.classwork, e.homework, e.quiz, e.test, e.midterm, e.total
         FROM semester_grade_entries e
         JOIN semester_grade_sheets sgs ON sgs.id = e.sheet_id
         JOIN subjects sub ON sub.id = sgs.subject_id
         WHERE e.student_id = $1 AND sgs.school_id = $2 AND sgs.status = 'APPROVED'
         ORDER BY sgs.academic_year, sgs.semester, sub.name`,
        [studentId, auth.schoolId]
      );
      res.json({ results: rows.rows });
    } catch (err) { next(err); }
  });

  // GET /academics/grade-management – Head Portal overview: KPIs + submissions + final results
  router.get('/grade-management', requirePermission('academics.grades.verify'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const auth = req.auth!;
      const {
        gradeLevel,
        academicYear,
        semester,
        section,
      } = req.query as Record<string, string>;

      const level = gradeLevel ? parseInt(gradeLevel, 10) : null;

      // ── KPI counts – separate queries to avoid PGlite subquery issues ───────
      const [studRes, approvedRes, pendingRes, submissionsRes] = await Promise.all([
        db.query<{ cnt: string }>(`SELECT COUNT(*) AS cnt FROM students WHERE school_id = $1 AND enrollment_status IN ('ENROLLED','NEW_ADMISSION','TRANSFERRED_IN')`, [auth.schoolId]),
        db.query<{ cnt: string }>(`SELECT COUNT(*) AS cnt FROM semester_grade_sheets WHERE school_id = $1 AND status = 'APPROVED'`, [auth.schoolId]),
        db.query<{ cnt: string }>(`SELECT COUNT(*) AS cnt FROM semester_grade_sheets WHERE school_id = $1 AND status IN ('SUBMITTED','UNDER_REVIEW')`, [auth.schoolId]),
        db.query<{ cnt: string }>(`SELECT COUNT(*) AS cnt FROM semester_grade_sheets WHERE school_id = $1 AND created_at >= date_trunc('year', CURRENT_TIMESTAMP)`, [auth.schoolId]),
      ]);

      const kpi = {
        total_students:    studRes.rows[0]?.cnt        ?? '0',
        complete_results:  approvedRes.rows[0]?.cnt    ?? '0',
        pending_review:    pendingRes.rows[0]?.cnt     ?? '0',
        published_results: approvedRes.rows[0]?.cnt    ?? '0',
        grade_submissions: submissionsRes.rows[0]?.cnt ?? '0',
      };

      // ── Submissions (teacher grade sheets for the selected grade) ───────────
      let subWhere = `sgs.school_id = $1`;
      const subParams: unknown[] = [auth.schoolId];

      if (level) {
        subParams.push(level);
        subWhere += ` AND g.level = $${subParams.length}`;
      }
      if (academicYear) {
        subParams.push(academicYear);
        subWhere += ` AND sgs.academic_year = $${subParams.length}`;
      }
      if (semester) {
        subParams.push(semester);
        subWhere += ` AND sgs.semester = $${subParams.length}`;
      }
      if (section) {
        subParams.push(section);
        subWhere += ` AND sec.name = $${subParams.length}`;
      }

      const sheetsRes = await db.query(
        `SELECT sgs.id, sgs.status, sgs.academic_year, sgs.semester, sgs.exam_type,
                sgs.submitted_at, sgs.reviewed_at, sgs.return_reason,
                sec.name AS section_name, g.name AS grade_name, g.level AS grade_level,
                sub.name AS subject_name,
                ts.full_name AS teacher_name,
                (SELECT COUNT(*) FROM semester_grade_entries e WHERE e.sheet_id = sgs.id) AS entry_count
         FROM semester_grade_sheets sgs
         JOIN sections sec ON sec.id = sgs.section_id
         JOIN grades g ON g.id = sec.grade_id
         JOIN subjects sub ON sub.id = sgs.subject_id
         JOIN teachers_staff ts ON ts.id = sgs.teacher_id
         WHERE ${subWhere}
         ORDER BY sgs.created_at DESC
         LIMIT 50`,
        subParams
      );

      // ── Final results: approved sheets, flat rows aggregated in JS ──────────
      let resWhere = `sgs.school_id = $1 AND sgs.status = 'APPROVED'`;
      const resParams: unknown[] = [auth.schoolId];

      if (level) {
        resParams.push(level);
        resWhere += ` AND g.level = $${resParams.length}`;
      }
      if (academicYear) {
        resParams.push(academicYear);
        resWhere += ` AND sgs.academic_year = $${resParams.length}`;
      }
      if (semester) {
        resParams.push(semester);
        resWhere += ` AND sgs.semester = $${resParams.length}`;
      }

      // Flat rows: one row per student × subject
      const rawRows = await db.query<{
        student_id: string; student_code: string; full_name: string;
        subject_name: string; total: string | null;
      }>(
        `SELECT
           st.id AS student_id,
           st.student_code,
           st.full_name,
           sub.name AS subject_name,
           e.total
         FROM semester_grade_entries e
         JOIN semester_grade_sheets sgs ON sgs.id = e.sheet_id
         JOIN students st ON st.id = e.student_id
         JOIN subjects sub ON sub.id = sgs.subject_id
         JOIN sections sec ON sec.id = sgs.section_id
         JOIN grades g ON g.id = sec.grade_id
         WHERE ${resWhere}
         ORDER BY st.full_name, sub.name
         LIMIT 2000`,
        resParams
      );

      // Aggregate in JS: group by student
      const studentMap = new Map<string, {
        studentId: string; studentCode: string; fullName: string;
        subjectScores: Record<string, number>; scores: number[];
      }>();
      for (const row of rawRows.rows) {
        if (!studentMap.has(row.student_id)) {
          studentMap.set(row.student_id, {
            studentId: row.student_id,
            studentCode: row.student_code,
            fullName: row.full_name,
            subjectScores: {},
            scores: [],
          });
        }
        const entry = studentMap.get(row.student_id)!;
        if (row.total != null) {
          const score = typeof row.total === 'number' ? row.total : parseFloat(String(row.total));
          if (!isNaN(score)) {
            entry.subjectScores[row.subject_name] = Math.round(score * 10) / 10;
            entry.scores.push(score);
          }
        }
      }

      // Sort by average descending, build ranked list
      const finalResults = Array.from(studentMap.values())
        .map((s) => {
          const avg = s.scores.length > 0
            ? Math.round((s.scores.reduce((a, b) => a + b, 0) / s.scores.length) * 10) / 10
            : null;
          const total = s.scores.length > 0
            ? Math.round(s.scores.reduce((a, b) => a + b, 0) * 10) / 10
            : null;
          return { ...s, total, average: avg, status: avg != null && avg >= 50 ? 'PASS' : 'FAIL' };
        })
        .sort((a, b) => (b.average ?? -1) - (a.average ?? -1))
        .slice(0, 50)
        .map((s, i) => ({ ...s, rank: i + 1 }));

      // Grade performance summary
      const passCount = finalResults.filter((r) => r.status === 'PASS').length;
      const totalCount = finalResults.length;
      const passRate = totalCount > 0 ? Math.round((passCount / totalCount) * 100) : 0;
      const avgScore = totalCount > 0
        ? Math.round(finalResults.reduce((s, r) => s + (r.average ?? 0), 0) / totalCount * 10) / 10
        : 0;

      res.json({
        kpis: {
          totalStudents:    parseInt(kpi.total_students,    10),
          completeResults:  parseInt(kpi.complete_results,  10),
          pendingReview:    parseInt(kpi.pending_review,    10),
          publishedResults: parseInt(kpi.published_results, 10),
          gradeSubmissions: parseInt(kpi.grade_submissions, 10),
        },
        sheets:       sheetsRes.rows,
        finalResults,
        performance: {
          passRate,
          failRate: 100 - passRate,
          avgScore,
          topStudents: finalResults.slice(0, 2).map((r) => ({ name: r.fullName, avg: r.average })),
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[grade-management] error:', msg);
      res.status(500).json({ error: msg, code: 'GRADE_MANAGEMENT_ERROR' });
    }
  });

  return router;
}
