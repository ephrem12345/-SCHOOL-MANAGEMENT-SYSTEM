import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { type DbClient } from '../db/connection.js';
import { createAuthMiddleware, getClientMeta } from '../middleware/authMiddleware.js';
import { appendAuditLog } from '../services/auditService.js';
import { createInterPortalWorkflow } from '../services/workflowService.js';
import { gregorianToEthiopian } from '../utils/ethiopianCalendar.js';
import { buildPaginationMeta, parseListQuery } from '../utils/pagination.js';

const meetingSchema = z.object({
  title: z.string().trim().min(5).max(180),
  meetingType: z.enum(['PTSA_BOARD', 'EXECUTIVE_CABINET', 'ACADEMIC_SENATE', 'DISCIPLINE_COMMITTEE']),
  scheduledDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  quorumPresent: z.number().int().min(0).max(200),
  resolutionSummary: z.string().trim().min(10).max(2000),
  status: z.enum(['SCHEDULED', 'HELD', 'RATIFIED', 'ESCALATED']).optional().default('SCHEDULED'),
});

const lessonPlanDecisionSchema = z.object({
  decision: z.enum(['APPROVED', 'RETURNED']),
  comment: z.string().trim().min(3).max(800),
});

const substitutionSchema = z.object({
  absentTeacherId: z.string().uuid(),
  substituteTeacherId: z.string().uuid(),
  sectionId: z.string().uuid(),
  subjectId: z.string().uuid(),
  dutyDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  periodNumber: z.number().int().min(1).max(8),
  notes: z.string().trim().max(400).optional().default(''),
});

const examRoomSchema = z.object({
  examinationId: z.string().uuid(),
  sectionId: z.string().uuid(),
  roomCode: z.string().trim().min(2).max(40),
  examDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  sessionSlot: z.enum(['MORNING_0830', 'AFTERNOON_1330']),
  invigilatorTeacherId: z.string().uuid(),
  seatCapacity: z.number().int().min(10).max(120),
});

const staffAttendanceSchema = z.object({
  attendanceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  entries: z
    .array(
      z.object({
        staffId: z.string().uuid(),
        status: z.enum(['PRESENT', 'ABSENT', 'LATE', 'ON_LEAVE']),
        remarks: z.string().trim().max(240).optional().default(''),
      })
    )
    .min(1)
    .max(250),
});

const qaInspectionSchema = z.object({
  moeDomain: z.string().trim().min(4).max(120),
  departmentId: z.string().uuid().optional().nullable(),
  scoreLevel: z.number().int().min(1).max(4),
  findings: z.string().trim().min(10).max(2000),
  inspectedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

const qaCapSchema = z.object({
  inspectionId: z.string().uuid(),
  actionTitle: z.string().trim().min(5).max(200),
  ownerDepartmentId: z.string().uuid().optional().nullable(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  evidenceNote: z.string().trim().max(500).optional().default(''),
});

export function createGovernanceAcademicRouter(dbProvider: () => Promise<DbClient>) {
  const router = Router();
  const { requireSession, requirePermission, verifyPermission } = createAuthMiddleware(dbProvider);

  router.use(
    [
      '/governance',
      '/academic-affairs',
      '/departments/portal',
      '/grades-sections',
      '/exams',
      '/attendance',
      '/qa',
    ],
    requireSession
  );

  // ================= 1. GOVERNANCE PORTAL =================
  router.get('/governance/overview', requirePermission('portal.governance.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const [meetings, strategic, compliance, pendingApprovals] = await Promise.all([
        db.query(
          `SELECT gm.*, u.full_name AS created_by_name
           FROM governance_meetings gm
           LEFT JOIN users u ON u.id = gm.created_by
           WHERE gm.school_id = $1
           ORDER BY gm.scheduled_date DESC`,
          [req.auth!.schoolId]
        ),
        db.query(
          `SELECT * FROM governance_items
           WHERE school_id = $1 AND domain IN ('GOVERNANCE', 'STRATEGIC_PLAN', 'MEETING_ACTION')
           ORDER BY code ASC`,
          [req.auth!.schoolId]
        ),
        db.query(
          `SELECT * FROM governance_items WHERE school_id = $1 AND domain = 'COMPLIANCE' ORDER BY code ASC`,
          [req.auth!.schoolId]
        ),
        db.query(
          `SELECT id, request_code, request_type, title, status, data_classification, submitted_at
           FROM approval_requests WHERE school_id = $1 ORDER BY submitted_at DESC LIMIT 12`,
          [req.auth!.schoolId]
        ),
      ]);
      res.json({
        meetings: meetings.rows,
        strategicItems: strategic.rows,
        complianceItems: compliance.rows,
        approvalsSnapshot: pendingApprovals.rows,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/governance/meetings', requirePermission('governance.manage'), async (req, res, next) => {
    try {
      const parsed = meetingSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid governance meeting details', details: parsed.error.flatten() });
        return;
      }
      const db = await dbProvider();
      const d = parsed.data;
      const code = `GOV-MTG-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const ethDate = gregorianToEthiopian(d.scheduledDate).formatted;
      const created = await db.query(
        `INSERT INTO governance_meetings (
           school_id, meeting_code, title, meeting_type, scheduled_date, ethiopian_date,
           quorum_present, resolution_summary, status, created_by
         ) VALUES ($1, $2, $3, $4, $5::date, $6, $7, $8, $9, $10) RETURNING *`,
        [
          req.auth!.schoolId,
          code,
          d.title,
          d.meetingType,
          d.scheduledDate,
          ethDate,
          d.quorumPresent,
          d.resolutionSummary,
          d.status,
          req.auth!.userId,
        ]
      );
      await appendAuditLog(db, {
        schoolId: req.auth!.schoolId,
        actorId: req.auth!.userId,
        actorUsername: req.auth!.username,
        actorRole: req.auth!.roleCode,
        action: 'GOVERNANCE_MEETING_RECORDED',
        resourceType: 'governance_meetings',
        resourceId: String(created.rows[0]!.id),
        outcome: 'SUCCESS',
        ipAddress: getClientMeta(req).ipAddress,
        userAgent: getClientMeta(req).userAgent,
        metadata: { code, status: d.status },
      });
      res.status(201).json({ meeting: created.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  // ================= 2. ACADEMIC AFFAIRS PORTAL =================
  router.get('/academic-affairs/overview', requirePermission('portal.academic_affairs.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const schoolId = req.auth!.schoolId;
      const [lessonPlans, substitutions, subjects, teachers, sections, grades, wfInbox] = await Promise.all([
        db.query(
          `SELECT lp.*, ts.full_name AS teacher_name, ts.department_id, sec.name AS section_name, sub.name AS subject_name
           FROM lesson_plans lp
           JOIN teachers_staff ts ON ts.id = lp.teacher_id
           JOIN sections sec ON sec.id = lp.section_id
           JOIN subjects sub ON sub.id = lp.subject_id
           WHERE lp.school_id = $1
           ORDER BY lp.created_at DESC`,
          [schoolId]
        ),
        db.query(
          `SELECT ss.*, abt.full_name AS absent_teacher_name, sbt.full_name AS substitute_teacher_name,
                  sec.name AS section_name, sub.name AS subject_name
           FROM staff_substitutions ss
           JOIN teachers_staff abt ON abt.id = ss.absent_teacher_id
           JOIN teachers_staff sbt ON sbt.id = ss.substitute_teacher_id
           JOIN sections sec ON sec.id = ss.section_id
           JOIN subjects sub ON sub.id = ss.subject_id
           WHERE ss.school_id = $1
           ORDER BY ss.duty_date DESC, ss.period_number ASC LIMIT 30`,
          [schoolId]
        ),
        db.query(
          `SELECT s.*, d.name AS department_name FROM subjects s JOIN departments d ON d.id = s.department_id WHERE s.school_id = $1 ORDER BY s.grade_level, s.name`,
          [schoolId]
        ),
        db.query(
          `SELECT id, full_name, employee_code, department_id FROM teachers_staff WHERE school_id = $1 AND staff_category = 'TEACHER' AND status = 'ACTIVE' ORDER BY full_name`,
          [schoolId]
        ),
        db.query(
          `SELECT sec.id, sec.name, g.name AS grade_name FROM sections sec JOIN grades g ON g.id = sec.grade_id WHERE sec.school_id = $1 ORDER BY sec.name`,
          [schoolId]
        ),
        db.query(`SELECT name, stream, avg_score, target_pass_rate FROM grades WHERE school_id = $1 ORDER BY level`, [schoolId]),
        db.query(
          `SELECT * FROM inter_portal_workflows WHERE school_id = $1 AND recipient_role = 'ACADEMIC_AFFAIRS' ORDER BY created_at DESC LIMIT 20`,
          [schoolId]
        ),
      ]);

      res.json({
        lessonPlans: lessonPlans.rows,
        substitutions: substitutions.rows,
        subjects: subjects.rows,
        teachers: teachers.rows,
        sections: sections.rows,
        grades: grades.rows,
        incomingWorkflows: wfInbox.rows,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/academic-affairs/lesson-plans/:id/decision', requirePermission('academics.curriculum.manage'), async (req, res, next) => {
    try {
      const parsed = lessonPlanDecisionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Decision and review comment (>= 3 chars) required' });
        return;
      }
      const db = await dbProvider();
      const lpRes = await db.query<{ id: string; department_id: string | null }>(
        `SELECT lp.id, ts.department_id
         FROM lesson_plans lp
         JOIN teachers_staff ts ON ts.id = lp.teacher_id
         WHERE lp.id = $1 AND lp.school_id = $2`,
        [req.params.id, req.auth!.schoolId]
      );
      if (!lpRes.rows[0]) {
        res.status(404).json({ error: 'Lesson plan not found' });
        return;
      }
      // Department Head may only review lesson plans inside their assigned department
      if (
        req.auth!.roleCode === 'DEPARTMENT_HEAD' &&
        req.auth!.departmentId &&
        lpRes.rows[0].department_id !== req.auth!.departmentId
      ) {
        res.status(403).json({ error: 'Department scope restriction: cannot review lesson plan from another department' });
        return;
      }

      const updated = await db.query(
        `UPDATE lesson_plans
         SET status = $1, reviewed_by = $2, review_comment = $3, reviewed_at = NOW()
         WHERE id = $4 AND school_id = $5 RETURNING *`,
        [parsed.data.decision, req.auth!.userId, parsed.data.comment, req.params.id, req.auth!.schoolId]
      );

      await appendAuditLog(db, {
        schoolId: req.auth!.schoolId,
        actorId: req.auth!.userId,
        actorUsername: req.auth!.username,
        actorRole: req.auth!.roleCode,
        action: `LESSON_PLAN_${parsed.data.decision}`,
        resourceType: 'lesson_plans',
        resourceId: String(req.params.id),
        outcome: 'SUCCESS',
        ipAddress: getClientMeta(req).ipAddress,
        userAgent: getClientMeta(req).userAgent,
      });

      res.json({ lessonPlan: updated.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.post('/academic-affairs/substitutions', requirePermission('academics.curriculum.manage'), async (req, res, next) => {
    try {
      const parsed = substitutionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid substitution assignment payload', details: parsed.error.flatten() });
        return;
      }
      const d = parsed.data;
      if (d.absentTeacherId === d.substituteTeacherId) {
        res.status(400).json({ error: 'Substitute teacher must differ from absent teacher' });
        return;
      }
      const db = await dbProvider();
      const ethDate = gregorianToEthiopian(d.dutyDate).formatted;

      // Check timetable or existing substitution conflict
      const conflict = await db.query(
        `SELECT id FROM staff_substitutions
         WHERE school_id = $1 AND substitute_teacher_id = $2 AND duty_date = $3::date AND period_number = $4 AND status <> 'CANCELLED'`,
        [req.auth!.schoolId, d.substituteTeacherId, d.dutyDate, d.periodNumber]
      );
      if (conflict.rows[0]) {
        res.status(409).json({ error: 'Substitute teacher is already assigned during this period.' });
        return;
      }

      const created = await db.query(
        `INSERT INTO staff_substitutions (
           school_id, absent_teacher_id, substitute_teacher_id, section_id, subject_id,
           duty_date, ethiopian_date, period_number, notes, assigned_by
         ) VALUES ($1, $2, $3, $4, $5, $6::date, $7, $8, $9, $10) RETURNING *`,
        [
          req.auth!.schoolId,
          d.absentTeacherId,
          d.substituteTeacherId,
          d.sectionId,
          d.subjectId,
          d.dutyDate,
          ethDate,
          d.periodNumber,
          d.notes,
          req.auth!.userId,
        ]
      );
      res.status(201).json({ substitution: created.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  // ================= 3. SUBJECT DEPARTMENT HEAD PORTAL =================
  router.get('/departments/portal', requirePermission('portal.department.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const requestedDept = typeof req.query.departmentId === 'string' ? req.query.departmentId : '';
      const targetDeptId =
        req.auth!.roleCode === 'DIRECTOR' || req.auth!.roleCode === 'VICE_DIRECTOR'
          ? requestedDept || req.auth!.departmentId
          : req.auth!.departmentId;

      if (!targetDeptId) {
        res.status(400).json({ error: 'No department assigned to account' });
        return;
      }
      if (
        requestedDept &&
        requestedDept !== targetDeptId &&
        req.auth!.roleCode === 'DEPARTMENT_HEAD'
      ) {
        res.status(403).json({ error: 'Department Head cannot inspect another department (ABAC restriction)' });
        return;
      }

      const [deptRes, staffRes, subjRes, lessonRes] = await Promise.all([
        db.query(`SELECT * FROM departments WHERE id = $1 AND school_id = $2`, [targetDeptId, req.auth!.schoolId]),
        db.query(
          `SELECT id, employee_code, full_name, qualification, weekly_periods, max_weekly_periods, attendance_rate, performance_rating, training_hours, status
           FROM teachers_staff WHERE school_id = $1 AND department_id = $2 ORDER BY full_name`,
          [req.auth!.schoolId, targetDeptId]
        ),
        db.query(
          `SELECT * FROM subjects WHERE school_id = $1 AND department_id = $2 ORDER BY grade_level, name`,
          [req.auth!.schoolId, targetDeptId]
        ),
        db.query(
          `SELECT lp.*, ts.full_name AS teacher_name, sec.name AS section_name, sub.name AS subject_name
           FROM lesson_plans lp
           JOIN teachers_staff ts ON ts.id = lp.teacher_id
           JOIN sections sec ON sec.id = lp.section_id
           JOIN subjects sub ON sub.id = lp.subject_id
           WHERE lp.school_id = $1 AND ts.department_id = $2
           ORDER BY lp.created_at DESC`,
          [req.auth!.schoolId, targetDeptId]
        ),
      ]);

      res.json({
        department: deptRes.rows[0] ?? null,
        staff: staffRes.rows,
        subjects: subjRes.rows,
        lessonPlans: lessonRes.rows,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/departments/portal/report', requirePermission('portal.department.view'), async (req, res, next) => {
    try {
      const schema = z.object({ title: z.string().trim().min(5).max(180), summary: z.string().trim().min(10).max(2000) });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Report title and summary required' });
        return;
      }
      const db = await dbProvider();
      const wf = await createInterPortalWorkflow(db, {
        schoolId: req.auth!.schoolId,
        workflowType: 'DEPT_HEAD_TO_DIRECTOR',
        senderUserId: req.auth!.userId,
        senderUsername: req.auth!.username,
        senderRole: req.auth!.roleCode,
        relatedDepartmentId: req.auth!.departmentId,
        title: parsed.data.title,
        summary: parsed.data.summary,
        ipAddress: getClientMeta(req).ipAddress,
        userAgent: getClientMeta(req).userAgent,
      });
      res.status(201).json({ workflow: wf });
    } catch (err) {
      next(err);
    }
  });

  // ================= 4. GRADE & SECTION COORDINATOR PORTAL =================
  router.get('/grades-sections/overview', requirePermission('portal.grade_section.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const raw = req.query as Record<string, unknown>;
      const q = parseListQuery(
        { limit: raw.limit ?? '100', ...raw },
        {
          grade: 'g.level',
          name: 'sec.name',
          enrolled: 'sec.enrolled_count',
        },
        'grade',
        'ASC'
      );
      const gradeFilter = typeof req.query.gradeLevel === 'string' && req.query.gradeLevel ? Number(req.query.gradeLevel) : null;
      const streamFilter = typeof req.query.stream === 'string' && req.query.stream.trim() ? req.query.stream.trim() : null;
      const conds = ['sec.school_id = $1'];
      const params: unknown[] = [req.auth!.schoolId];
      if (gradeFilter && Number.isFinite(gradeFilter)) {
        params.push(gradeFilter);
        conds.push(`g.level = $${params.length}`);
      }
      if (streamFilter) {
        params.push(streamFilter);
        conds.push(`g.stream = $${params.length}`);
      }
      if (q.searchPattern) {
        params.push(q.searchPattern);
        conds.push(`(sec.name ILIKE $${params.length} OR g.name ILIKE $${params.length} OR COALESCE(ts.full_name, '') ILIKE $${params.length})`);
      }
      const whereClause = conds.join(' AND ');
      const [sectionsRes, countRes, gradesRes, atRiskRes] = await Promise.all([
        db.query(
          `SELECT sec.*, g.name AS grade_name, g.level AS grade_level, g.stream,
                  ts.full_name AS homeroom_teacher_name,
                  (SELECT COUNT(*)::int FROM teacher_subject_assignments tsa WHERE tsa.section_id = sec.id) AS assigned_subjects_count
           FROM sections sec
           JOIN grades g ON g.id = sec.grade_id
           LEFT JOIN teachers_staff ts ON ts.id = sec.homeroom_teacher_id
           WHERE ${whereClause}
           ORDER BY ${q.sortColumn} ${q.sortDir}, sec.name ASC
           LIMIT ${q.limit} OFFSET ${q.offset}`,
          params
        ),
        db.query<{ c: string }>(
          `SELECT COUNT(*)::text AS c
           FROM sections sec
           JOIN grades g ON g.id = sec.grade_id
           LEFT JOIN teachers_staff ts ON ts.id = sec.homeroom_teacher_id
           WHERE ${whereClause}`,
          params
        ),
        db.query(
          `SELECT id, level, name, stream, sections_count
           FROM grades WHERE school_id = $1 ORDER BY level ASC, stream ASC`,
          [req.auth!.schoolId]
        ),
        db.query(
          `SELECT s.id, s.student_code, s.full_name, sec.name AS section_name, g.level AS grade_level,
                  s.attendance_rate, s.gpa_avg, s.conduct_status
           FROM students s
           JOIN sections sec ON sec.id = s.section_id
           JOIN grades g ON g.id = s.grade_id
           WHERE s.school_id = $1 AND (s.at_academic_risk = true OR s.attendance_rate < 85)
           ORDER BY s.gpa_avg ASC LIMIT 25`,
          [req.auth!.schoolId]
        ),
      ]);
      const total = Number(countRes.rows[0]?.c ?? sectionsRes.rows.length);
      res.json({
        grades: gradesRes.rows,
        sections: sectionsRes.rows,
        atRiskStudents: atRiskRes.rows,
        pagination: buildPaginationMeta(q.page, q.limit, total),
      });
    } catch (err) {
      next(err);
    }
  });

  // ================= 5. EXAMINATION PORTAL =================
  router.get('/exams/portal', requirePermission('portal.exam.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const schoolId = req.auth!.schoolId;
      const [exams, rooms, reportCards, sections, teachers] = await Promise.all([
        db.query(
          `SELECT e.*, g.name AS grade_name, sub.name AS subject_name
           FROM examinations e
           JOIN grades g ON g.id = e.grade_id
           JOIN subjects sub ON sub.id = e.subject_id
           WHERE e.school_id = $1 ORDER BY e.scheduled_date ASC`,
          [schoolId]
        ),
        db.query(
          `SELECT era.*, e.title AS exam_title, sec.name AS section_name, ts.full_name AS invigilator_name
           FROM exam_room_allocations era
           JOIN examinations e ON e.id = era.examination_id
           JOIN sections sec ON sec.id = era.section_id
           JOIN teachers_staff ts ON ts.id = era.invigilator_teacher_id
           WHERE era.school_id = $1 ORDER BY era.exam_date ASC, era.session_slot ASC`,
          [schoolId]
        ),
        db.query(
          `SELECT rc.*, st.student_code, st.full_name AS student_name, sec.name AS section_name
           FROM report_cards rc
           JOIN students st ON st.id = rc.student_id
           JOIN sections sec ON sec.id = st.section_id
           WHERE rc.school_id = $1 ORDER BY rc.created_at DESC LIMIT 40`,
          [schoolId]
        ),
        db.query(`SELECT id, name FROM sections WHERE school_id = $1 ORDER BY name`, [schoolId]),
        db.query(`SELECT id, full_name FROM teachers_staff WHERE school_id = $1 AND staff_category = 'TEACHER' ORDER BY full_name`, [schoolId]),
      ]);
      res.json({
        examinations: exams.rows,
        roomAllocations: rooms.rows,
        reportCards: reportCards.rows,
        sections: sections.rows,
        teachers: teachers.rows,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/exams/rooms', requirePermission('exams.rooms.manage'), async (req, res, next) => {
    try {
      const parsed = examRoomSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid exam room allocation payload', details: parsed.error.flatten() });
        return;
      }
      const d = parsed.data;
      const db = await dbProvider();

      const conflict = await db.query(
        `SELECT id FROM exam_room_allocations
         WHERE school_id = $1 AND exam_date = $2::date AND session_slot = $3
           AND (room_code = $4 OR invigilator_teacher_id = $5)`,
        [req.auth!.schoolId, d.examDate, d.sessionSlot, d.roomCode, d.invigilatorTeacherId]
      );
      if (conflict.rows[0]) {
        res.status(409).json({ error: 'Exam room or invigilator conflict detected for this session slot.' });
        return;
      }

      const created = await db.query(
        `INSERT INTO exam_room_allocations (
           school_id, examination_id, section_id, room_code, exam_date, session_slot, invigilator_teacher_id, seat_capacity
         ) VALUES ($1, $2, $3, $4, $5::date, $6, $7, $8) RETURNING *`,
        [
          req.auth!.schoolId,
          d.examinationId,
          d.sectionId,
          d.roomCode,
          d.examDate,
          d.sessionSlot,
          d.invigilatorTeacherId,
          d.seatCapacity,
        ]
      );
      res.status(201).json({ allocation: created.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  // ================= 6. ATTENDANCE COMMAND PORTAL =================
  router.get('/attendance/command', requirePermission('portal.attendance.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const targetDate =
        typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
          ? req.query.date
          : new Date().toISOString().slice(0, 10);
      const schoolId = req.auth!.schoolId;

      const [statsRes, staffAttRes, staffListRes, reasonsRes, chronicRes, unmarkedRes] = await Promise.all([
        db.query(
          `SELECT * FROM attendance_daily_stats WHERE school_id = $1 ORDER BY stat_date DESC LIMIT 10`,
          [schoolId]
        ),
        db.query(
          `SELECT sar.*, ts.employee_code, ts.full_name, ts.staff_category
           FROM staff_attendance_records sar
           JOIN teachers_staff ts ON ts.id = sar.staff_id
           WHERE sar.school_id = $1 AND sar.attendance_date = $2::date
           ORDER BY ts.full_name`,
          [schoolId, targetDate]
        ),
        db.query(
          `SELECT id, employee_code, full_name, staff_category FROM teachers_staff WHERE school_id = $1 AND status = 'ACTIVE' ORDER BY full_name`,
          [schoolId]
        ),
        db.query(`SELECT * FROM absent_reasons WHERE school_id = $1 ORDER BY code`, [schoolId]),
        db.query(
          `SELECT s.id, s.student_code, s.full_name, sec.name AS section_name, s.attendance_rate
           FROM students s JOIN sections sec ON sec.id = s.section_id
           WHERE s.school_id = $1 AND s.attendance_rate < 85
           ORDER BY s.attendance_rate ASC LIMIT 25`,
          [schoolId]
        ),
        db.query(
          `SELECT sec.id, sec.name, g.name AS grade_name, sec.enrolled_count
           FROM sections sec
           JOIN grades g ON g.id = sec.grade_id
           WHERE sec.school_id = $1
             AND NOT EXISTS (
               SELECT 1 FROM student_attendance_records r
               WHERE r.section_id = sec.id AND r.attendance_date = $2::date
             )
           ORDER BY sec.name`,
          [schoolId, targetDate]
        ),
      ]);

      res.json({
        date: targetDate,
        ethiopianDate: gregorianToEthiopian(targetDate).formatted,
        dailyStats: statsRes.rows,
        staffAttendance: staffAttRes.rows,
        staffDirectory: staffListRes.rows,
        absentReasons: reasonsRes.rows,
        chronicAbsenceStudents: chronicRes.rows,
        unmarkedSections: unmarkedRes.rows,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/attendance/staff', requirePermission('attendance.staff.manage'), async (req, res, next) => {
    try {
      const parsed = staffAttendanceSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid staff attendance entries' });
        return;
      }
      const db = await dbProvider();
      const ethDate = gregorianToEthiopian(parsed.data.attendanceDate).formatted;

      await db.withTransaction(async (tx) => {
        for (const item of parsed.data.entries) {
          await tx.query(
            `INSERT INTO staff_attendance_records (school_id, staff_id, attendance_date, ethiopian_date, status, remarks, marked_by)
             VALUES ($1, $2, $3::date, $4, $5, $6, $7)
             ON CONFLICT (staff_id, attendance_date)
             DO UPDATE SET status = EXCLUDED.status, remarks = EXCLUDED.remarks, marked_by = EXCLUDED.marked_by`,
            [
              req.auth!.schoolId,
              item.staffId,
              parsed.data.attendanceDate,
              ethDate,
              item.status,
              item.remarks,
              req.auth!.userId,
            ]
          );
        }
      });

      await appendAuditLog(db, {
        schoolId: req.auth!.schoolId,
        actorId: req.auth!.userId,
        actorUsername: req.auth!.username,
        actorRole: req.auth!.roleCode,
        action: 'STAFF_ATTENDANCE_RECORDED',
        resourceType: 'staff_attendance_records',
        outcome: 'SUCCESS',
        ipAddress: getClientMeta(req).ipAddress,
        userAgent: getClientMeta(req).userAgent,
        metadata: { date: parsed.data.attendanceDate, count: parsed.data.entries.length },
      });

      res.json({ ok: true, count: parsed.data.entries.length });
    } catch (err) {
      next(err);
    }
  });

  // ================= 7. QUALITY ASSURANCE PORTAL =================
  router.get('/qa/overview', requirePermission('portal.qa.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const schoolId = req.auth!.schoolId;
      const [inspections, caps, depts] = await Promise.all([
        db.query(
          `SELECT qi.*, d.name AS department_name, u.full_name AS inspector_name
           FROM qa_inspections qi
           LEFT JOIN departments d ON d.id = qi.department_id
           JOIN users u ON u.id = qi.inspector_user_id
           WHERE qi.school_id = $1 ORDER BY qi.inspected_date DESC`,
          [schoolId]
        ),
        db.query(
          `SELECT qca.*, d.name AS department_name, qi.inspection_code
           FROM qa_corrective_actions qca
           JOIN qa_inspections qi ON qi.id = qca.inspection_id
           LEFT JOIN departments d ON d.id = qca.owner_department_id
           WHERE qca.school_id = $1 ORDER BY qca.due_date ASC`,
          [schoolId]
        ),
        db.query(`SELECT id, name, performance_score FROM departments WHERE school_id = $1 ORDER BY name`, [schoolId]),
      ]);
      res.json({
        inspections: inspections.rows,
        correctiveActions: caps.rows,
        departments: depts.rows,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/qa/inspections', requirePermission('qa.evaluations.manage'), async (req, res, next) => {
    try {
      const parsed = qaInspectionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid QA inspection payload', details: parsed.error.flatten() });
        return;
      }
      const db = await dbProvider();
      const d = parsed.data;
      const code = `QA-SIP-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const created = await db.query(
        `INSERT INTO qa_inspections (
           school_id, inspection_code, moe_domain, department_id, score_level, findings, inspector_user_id, inspected_date
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::date) RETURNING *`,
        [
          req.auth!.schoolId,
          code,
          d.moeDomain,
          d.departmentId ?? null,
          d.scoreLevel,
          d.findings,
          req.auth!.userId,
          d.inspectedDate,
        ]
      );
      await appendAuditLog(db, {
        schoolId: req.auth!.schoolId,
        actorId: req.auth!.userId,
        actorUsername: req.auth!.username,
        actorRole: req.auth!.roleCode,
        action: 'QA_INSPECTION_RECORDED',
        resourceType: 'qa_inspections',
        resourceId: String(created.rows[0]!.id),
        outcome: 'SUCCESS',
        ipAddress: getClientMeta(req).ipAddress,
        userAgent: getClientMeta(req).userAgent,
      });
      res.status(201).json({ inspection: created.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.post('/qa/corrective-actions', requirePermission('qa.evaluations.manage'), async (req, res, next) => {
    try {
      const parsed = qaCapSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid corrective action payload' });
        return;
      }
      const db = await dbProvider();
      const d = parsed.data;
      const created = await db.query(
        `INSERT INTO qa_corrective_actions (
           school_id, inspection_id, action_title, owner_department_id, due_date, evidence_note
         ) VALUES ($1, $2, $3, $4, $5::date, $6) RETURNING *`,
        [req.auth!.schoolId, d.inspectionId, d.actionTitle, d.ownerDepartmentId ?? null, d.dueDate, d.evidenceNote]
      );
      res.status(201).json({ correctiveAction: created.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/qa/corrective-actions/:id', requirePermission('qa.evaluations.manage'), async (req, res, next) => {
    try {
      const schema = z.object({
        status: z.enum(['OPEN', 'IN_PROGRESS', 'VERIFIED_CLOSED']),
        evidenceNote: z.string().trim().max(500).optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid status update' });
        return;
      }
      const db = await dbProvider();
      const updated = await db.query(
        `UPDATE qa_corrective_actions
         SET status = $1, evidence_note = COALESCE($2, evidence_note)
         WHERE id = $3 AND school_id = $4 RETURNING *`,
        [parsed.data.status, parsed.data.evidenceNote ?? null, req.params.id, req.auth!.schoolId]
      );
      if (!updated.rows[0]) {
        res.status(404).json({ error: 'Corrective action not found' });
        return;
      }
      res.json({ correctiveAction: updated.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  // Expose permission check helper for read routes where shared roles participate
  void verifyPermission;

  return router;
}
