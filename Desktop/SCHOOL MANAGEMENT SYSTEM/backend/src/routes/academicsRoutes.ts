import { Router } from 'express';
import { z } from 'zod';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { type DbClient } from '../db/connection.js';
import { createAuthMiddleware, getClientMeta } from '../middleware/authMiddleware.js';
import { appendAuditLog } from '../services/auditService.js';
import {
  canAccessStudentRecord,
  canTeacherManageClass,
  resolveStudentProfile,
  resolveTeacherProfile,
} from '../security/portalAccess.js';
import { gregorianToEthiopian, formatAddisAbabaTimestamp } from '../utils/ethiopianCalendar.js';
import { resolveRequestLang } from '../utils/errorLocalization.js';
import { configureEthiopicPdfDocument, getPdfLabels } from '../utils/pdfLocalization.js';
import {
  computeEarlyWarningSignals,
  computeMoeLetterGrade,
  ETHIOPIAN_PERIOD_TIMES,
  generateVerificationCode,
} from '../utils/schoolDomain.js';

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
      const [sectionsRes, subjectsRes, teachersRes] = await Promise.all([
        db.query(
          `SELECT sec.id, sec.name, sec.grade_id, g.name AS grade_name, g.level
           FROM sections sec JOIN grades g ON g.id = sec.grade_id
           WHERE sec.school_id = $1 ORDER BY g.level, sec.name`,
          [auth.schoolId]
        ),
        db.query(
          `SELECT id, code, name, grade_level FROM subjects WHERE school_id = $1 ORDER BY grade_level, name`,
          [auth.schoolId]
        ),
        db.query(
          `SELECT id, employee_code, full_name FROM teachers_staff
           WHERE school_id = $1 AND staff_category = 'TEACHER' ORDER BY full_name`,
          [auth.schoolId]
        ),
      ]);
      res.json({
        sections: sectionsRes.rows,
        subjects: subjectsRes.rows,
        teachers: teachersRes.rows,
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
  router.get('/attendance', requirePermission('academics.attendance.mark'), async (req, res, next) => {
    try {
      const sectionId = typeof req.query.sectionId === 'string' ? req.query.sectionId : '';
      const dateStr =
        typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
          ? req.query.date
          : new Date().toISOString().slice(0, 10);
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

      const roster = await db.query(
        `SELECT s.id AS student_id, s.student_code, s.full_name, s.gender, s.attendance_rate,
                ar.status AS marked_status, ar.remarks, ar.parent_alert_sent, ar.conflict_flagged
         FROM students s
         LEFT JOIN student_attendance_records ar
           ON ar.student_id = s.id AND ar.attendance_date = $3
         WHERE s.school_id = $1 AND s.section_id = $2
           AND s.enrollment_status IN ('ENROLLED', 'NEW_ADMISSION', 'TRANSFERRED_IN')
         ORDER BY s.full_name ASC`,
        [req.auth!.schoolId, sectionId, dateStr]
      );

      res.json({
        sectionId,
        attendanceDate: dateStr,
        ethiopianDate: gregorianToEthiopian(dateStr).formatted,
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
      const { sectionId, attendanceDate, entries, clientSyncId } = parsed.data;

      const allowed = await canTeacherManageClass(db, auth, sectionId, null, req);
      if (!allowed) {
        res.status(403).json({ error: 'Not authorized to submit attendance for this section' });
        return;
      }

      const ethDate = gregorianToEthiopian(attendanceDate).formatted;
      let absentNotifications = 0;
      let conflictsDetected = 0;

      await db.withTransaction(async (tx) => {
        for (const item of entries) {
          const validStudent = await tx.query<{ id: string; full_name: string }>(
            `SELECT id, full_name FROM students WHERE id = $1 AND section_id = $2 AND school_id = $3`,
            [item.studentId, sectionId, auth.schoolId]
          );
          if (!validStudent.rows[0]) continue;

          const existingRec = await tx.query<{ status: string; client_sync_id: string | null; parent_alert_sent: boolean }>(
            `SELECT status, client_sync_id, parent_alert_sent FROM student_attendance_records
             WHERE student_id = $1 AND attendance_date = $2`,
            [item.studentId, attendanceDate]
          );
          const conflictFlag = Boolean(
            existingRec.rows[0] &&
              clientSyncId &&
              existingRec.rows[0].client_sync_id &&
              existingRec.rows[0].client_sync_id !== clientSyncId &&
              existingRec.rows[0].status !== item.status
          );
          if (conflictFlag) conflictsDetected++;

          await tx.query(
            `INSERT INTO student_attendance_records (
               school_id, student_id, section_id, attendance_date, ethiopian_date,
               status, remarks, recorded_by, client_sync_id, conflict_flagged, parent_alert_sent
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
             ON CONFLICT (student_id, attendance_date)
             DO UPDATE SET status = EXCLUDED.status,
                           remarks = COALESCE(EXCLUDED.remarks, student_attendance_records.remarks),
                           recorded_by = EXCLUDED.recorded_by,
                           client_sync_id = COALESCE(EXCLUDED.client_sync_id, student_attendance_records.client_sync_id),
                           conflict_flagged = student_attendance_records.conflict_flagged OR EXCLUDED.conflict_flagged,
                           recorded_at = NOW()`,
            [
              auth.schoolId,
              item.studentId,
              sectionId,
              attendanceDate,
              ethDate,
              item.status,
              item.remarks ?? null,
              auth.userId,
              clientSyncId ?? null,
              conflictFlag,
              item.status === 'ABSENT',
            ]
          );

          // Notify linked guardians via direct_messages on new ABSENT mark
          if (item.status === 'ABSENT' && !existingRec.rows[0]?.parent_alert_sent) {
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
                  `${validStudent.rows[0].full_name} was marked ABSENT on ${ethDate} (${attendanceDate}). ${item.remarks ?? ''}`.trim(),
                ]
              );
              absentNotifications++;
            }
          }

          // Recompute cumulative student attendance rate from recorded days
          await tx.query(
            `UPDATE students s
             SET attendance_rate = COALESCE((
               SELECT ROUND(
                 (COUNT(*) FILTER (WHERE ar.status IN ('PRESENT', 'LATE', 'EXCUSED'))::numeric / NULLIF(COUNT(*), 0)) * 100,
                 2
               )
               FROM student_attendance_records ar WHERE ar.student_id = s.id
             ), s.attendance_rate)
             WHERE s.id = $1`,
            [item.studentId]
          );
        }

        // Update daily aggregate snapshot for Executive Dashboard telemetry
        const agg = await tx.query<{ present: number; total: number }>(
          `SELECT
             COUNT(*) FILTER (WHERE status IN ('PRESENT', 'LATE'))::int AS present,
             COUNT(*)::int AS total
           FROM student_attendance_records
           WHERE school_id = $1 AND attendance_date = $2`,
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
      });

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
        metadata: { attendanceDate, count: entries.length, absentNotifications, conflictsDetected },
      });

      res.json({ ok: true, recorded: entries.length, absentNotifications, conflictsDetected });
    } catch (err) {
      next(err);
    }
  });

  // ----------------- 3. GRADEBOOK, CA MARKS & OFFICIAL REPORT CARDS -----------------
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
        res.status(400).json({ error: 'Invalid assessment schema', issues: parsed.error.issues });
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
        res.status(400).json({
          error: `Total continuous assessment weight exceeds 100% (currently ${currentTotal}%, requested +${d.weightPct}%)`,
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
        res.status(400).json({ error: 'Invalid marks submission payload' });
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
          res.status(400).json({ error: `Score ${e.score} exceeds maximum possible score (${maxScore})` });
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

  return router;
}
