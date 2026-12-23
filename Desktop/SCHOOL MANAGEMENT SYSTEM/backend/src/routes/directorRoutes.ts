import { Router } from 'express';
import { z } from 'zod';
import { type DbClient } from '../db/connection.js';
import { createAuthMiddleware, getClientMeta } from '../middleware/authMiddleware.js';
import { appendAuditLog } from '../services/auditService.js';
import {
  buildSchoolHeadAttendanceDashboard,
  normalizeHeadSessionFilter,
} from '../services/attendanceDashboardService.js';
import { formatAddisAbabaTimestamp } from '../utils/ethiopianCalendar.js';
import { getSubjectCurriculumMetadata } from '../utils/ethiopianCurriculum.js';

const DOMAIN_PERMISSION_MAP: Record<string, string> = {
  GOVERNANCE: 'governance.view',
  STRATEGIC_PLAN: 'strategic_planning.view',
  LIBRARY: 'library.view',
  LABORATORY: 'laboratory.view',
  INVENTORY_ASSET: 'inventory.view',
  ICT: 'ict.view',
  TRANSPORT: 'transport.view',
  FACILITY_SECURITY: 'facilities.view',
  QUALITY_ASSURANCE: 'quality_assurance.view',
  COMPLIANCE: 'compliance.view',
  MEETING_ACTION: 'meetings.view',
  WELFARE_SUMMARY: 'welfare_summary.view',
  DISCIPLINE_SUMMARY: 'discipline_summary.view',
  PARENT_ENGAGEMENT: 'parent_relations.view',
};

const announcementSchema = z.object({
  title: z.string().min(4).max(200),
  body: z.string().min(10).max(4000),
  audience: z.enum(['ALL_SCHOOL', 'STAFF', 'TEACHERS', 'PARENTS', 'STUDENTS', 'LEADERSHIP']),
  priority: z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']).default('NORMAL'),
  publishNow: z.boolean().default(true),
});

const schoolProfileUpdateSchema = z.object({
  motto: z.string().min(5).max(300).optional(),
  mission: z.string().min(10).max(1000).optional(),
  vision: z.string().min(10).max(1000).optional(),
  phone: z.string().min(6).max(40).optional(),
  email: z.string().email().max(160).optional(),
  currentTerm: z.string().min(3).max(60).optional(),
  calendarMode: z.enum(['ETHIOPIAN', 'GREGORIAN']).optional(),
});

export function createDirectorRouter(dbProvider: () => Promise<DbClient>) {
  const router = Router();
  const { requireSession, requirePermission, verifyPermission } = createAuthMiddleware(dbProvider);

  router.use(requireSession);

  router.get('/overview', requirePermission('dashboard.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const schoolId = req.auth!.schoolId;

      const [
        schoolRes,
        stuStats,
        staffStats,
        gradeSectionStats,
        attLatest,
        attTrend,
        gradePerf,
        pendingApprovals,
        announcements,
        recentAudit,
        examSummary,
        financeSummary,
        unreadNotifs,
        deptPerformance,
        admissionsSummary,
        criticalAlerts,
      ] = await Promise.all([
        db.query(`SELECT * FROM schools WHERE id = $1`, [schoolId]),
        db.query<{
          total_enrolled: string;
          male_count: string;
          female_count: string;
          avg_gpa: string;
          at_risk_count: string;
          support_count: string;
        }>(
          `SELECT
             COUNT(*) FILTER (WHERE enrollment_status IN ('ENROLLED', 'NEW_ADMISSION', 'TRANSFERRED_IN')) AS total_enrolled,
             COUNT(*) FILTER (WHERE enrollment_status IN ('ENROLLED', 'NEW_ADMISSION', 'TRANSFERRED_IN') AND gender = 'M') AS male_count,
             COUNT(*) FILTER (WHERE enrollment_status IN ('ENROLLED', 'NEW_ADMISSION', 'TRANSFERRED_IN') AND gender = 'F') AS female_count,
             ROUND(AVG(gpa_avg), 2) AS avg_gpa,
             COUNT(*) FILTER (WHERE at_academic_risk = true) AS at_risk_count,
             COUNT(*) FILTER (WHERE support_required = true) AS support_count
           FROM students WHERE school_id = $1`,
          [schoolId]
        ),
        db.query<{
          active_teachers: string;
          total_teachers: string;
          admin_staff: string;
          avg_teacher_attendance: string;
        }>(
          `SELECT
             COUNT(*) FILTER (WHERE staff_category = 'TEACHER' AND status = 'ACTIVE') AS active_teachers,
             COUNT(*) FILTER (WHERE staff_category = 'TEACHER') AS total_teachers,
             COUNT(*) FILTER (WHERE staff_category = 'ADMIN_STAFF' AND status = 'ACTIVE') AS admin_staff,
             ROUND(AVG(attendance_rate) FILTER (WHERE staff_category = 'TEACHER'), 2) AS avg_teacher_attendance
           FROM teachers_staff WHERE school_id = $1`,
          [schoolId]
        ),
        db.query<{ grades_count: string; sections_count: string }>(
          `SELECT
             (SELECT COUNT(DISTINCT level) FROM grades WHERE school_id = $1) AS grades_count,
             (SELECT COUNT(*) FROM sections WHERE school_id = $1) AS sections_count`,
          [schoolId]
        ),
        db.query<{
          student_rate: string;
          teacher_rate: string;
          admin_rate: string;
          stat_date: string;
          ethiopian_date: string;
        }>(
          `SELECT
             ROUND((student_present::numeric / NULLIF(student_total, 0)) * 100, 1) AS student_rate,
             ROUND((teacher_present::numeric / NULLIF(teacher_total, 0)) * 100, 1) AS teacher_rate,
             ROUND((admin_present::numeric / NULLIF(admin_total, 0)) * 100, 1) AS admin_rate,
             stat_date::text,
             ethiopian_date
           FROM attendance_daily_stats
           WHERE school_id = $1
           ORDER BY stat_date DESC
           LIMIT 1`,
          [schoolId]
        ),
        db.query<{
          stat_date: string;
          ethiopian_date: string;
          student_pct: string;
          teacher_pct: string;
        }>(
          `SELECT
             stat_date::text,
             ethiopian_date,
             ROUND((student_present::numeric / NULLIF(student_total, 0)) * 100, 1) AS student_pct,
             ROUND((teacher_present::numeric / NULLIF(teacher_total, 0)) * 100, 1) AS teacher_pct
           FROM attendance_daily_stats
           WHERE school_id = $1
           ORDER BY stat_date ASC
           LIMIT 14`,
          [schoolId]
        ),
        db.query<{
          name: string;
          level: number;
          stream: string;
          avg_score: string;
          target_pass_rate: string;
          student_count: string;
        }>(
          `SELECT g.name, g.level, g.stream, g.avg_score, g.target_pass_rate,
                  COUNT(s.id) AS student_count
           FROM grades g
           LEFT JOIN students s ON s.grade_id = g.id AND s.enrollment_status IN ('ENROLLED', 'NEW_ADMISSION', 'TRANSFERRED_IN')
           WHERE g.school_id = $1
           GROUP BY g.id
           ORDER BY g.level ASC, g.stream ASC`,
          [schoolId]
        ),
        db.query(
          `SELECT id, request_code, request_type, title, requester_name, amount_etb, status, submitted_at
           FROM approval_requests
           WHERE school_id = $1 AND status IN ('PENDING', 'UNDER_REVIEW')
           ORDER BY submitted_at DESC
           LIMIT 6`,
          [schoolId]
        ),
        db.query(
          `SELECT id, title, body, audience, priority, published_at
           FROM announcements
           WHERE school_id = $1 AND status = 'PUBLISHED'
           ORDER BY published_at DESC
           LIMIT 4`,
          [schoolId]
        ),
        db.query(
          `SELECT id, seq_num, actor_username, actor_role, action, resource_type, outcome, created_at
           FROM audit_logs
           WHERE school_id = $1
           ORDER BY seq_num DESC
           LIMIT 8`,
          [schoolId]
        ),
        db.query<{
          total_exams: string;
          pending_approval: string;
          published_count: string;
        }>(
          `SELECT
             COUNT(*) AS total_exams,
             COUNT(*) FILTER (WHERE status IN ('MARKS_SUBMITTED', 'VERIFIED')) AS pending_approval,
             COUNT(*) FILTER (WHERE status = 'PUBLISHED') AS published_count
           FROM examinations WHERE school_id = $1`,
          [schoolId]
        ),
        db.query<{
          total_budget: string;
          total_utilized: string;
          total_income: string;
        }>(
          `SELECT
             COALESCE(SUM(allocated_etb) FILTER (WHERE category = 'EXPENDITURE'), 0) AS total_budget,
             COALESCE(SUM(utilized_etb) FILTER (WHERE category = 'EXPENDITURE'), 0) AS total_utilized,
             COALESCE(SUM(utilized_etb) FILTER (WHERE category = 'INCOME'), 0) AS total_income
           FROM financial_accounts WHERE school_id = $1`,
          [schoolId]
        ),
        db.query<{ unread_count: string }>(
          `SELECT COUNT(*) AS unread_count FROM notifications WHERE user_id = $1 AND read_at IS NULL`,
          [req.auth!.userId]
        ),
        db.query(
          `SELECT id, code, name, head_name, staff_count, performance_score, budget_allocated_etb, budget_utilized_etb, status
           FROM departments WHERE school_id = $1 ORDER BY performance_score DESC LIMIT 13`,
          [schoolId]
        ),
        db.query<{ status: string; count: number }>(
          `SELECT status, COUNT(*)::int AS count FROM admission_applications WHERE school_id = $1 GROUP BY status`,
          [schoolId]
        ),
        db.query(
          `SELECT id, severity, alert_type, title, created_at
           FROM security_alerts WHERE school_id = $1 AND acknowledged_at IS NULL ORDER BY created_at DESC LIMIT 6`,
          [schoolId]
        ),
      ]);

      const stu = stuStats.rows[0];
      const stf = staffStats.rows[0];
      const gs = gradeSectionStats.rows[0];
      const att = attLatest.rows[0];
      const ex = examSummary.rows[0];
      const fin = financeSummary.rows[0];

      const totalBudget = Number(fin?.total_budget ?? 0);
      const totalUtilized = Number(fin?.total_utilized ?? 0);

      res.json({
        serverTime: formatAddisAbabaTimestamp(new Date()),
        school: schoolRes.rows[0],
        kpis: {
          totalStudents: Number(stu?.total_enrolled ?? 0),
          maleStudents: Number(stu?.male_count ?? 0),
          femaleStudents: Number(stu?.female_count ?? 0),
          activeTeachers: Number(stf?.active_teachers ?? 0),
          totalTeachers: Number(stf?.total_teachers ?? 0),
          adminStaff: Number(stf?.admin_staff ?? 0),
          gradesCount: Number(gs?.grades_count ?? 0),
          sectionsCount: Number(gs?.sections_count ?? 0),
          studentAttendanceRate: Number(att?.student_rate ?? 0),
          teacherAttendanceRate: Number(att?.teacher_rate ?? stf?.avg_teacher_attendance ?? 0),
          staffAttendanceRate: Number(att?.admin_rate ?? 0),
          academicAverageGpa: Number(stu?.avg_gpa ?? 0),
          studentsAtRisk: Number(stu?.at_risk_count ?? 0),
          studentsNeedingSupport: Number(stu?.support_count ?? 0),
          pendingApprovalsCount: pendingApprovals.rows.length,
          examsPendingApproval: Number(ex?.pending_approval ?? 0),
          examsPublished: Number(ex?.published_count ?? 0),
          budgetAllocatedEtb: totalBudget,
          budgetUtilizedEtb: totalUtilized,
          budgetUtilizationPct:
            totalBudget > 0 ? Number(((totalUtilized / totalBudget) * 100).toFixed(1)) : 0,
          totalIncomeEtb: Number(fin?.total_income ?? 0),
          unreadNotifications: Number(unreadNotifs.rows[0]?.unread_count ?? 0),
          criticalSecurityAlertsCount: criticalAlerts.rows.length,
        },
        attendanceTrend: attTrend.rows.map((r) => ({
          date: r.stat_date,
          ethiopianDate: r.ethiopian_date,
          studentRate: Number(r.student_pct),
          teacherRate: Number(r.teacher_pct),
        })),
        historicalComparison: {
          earliestAttendanceRate: attTrend.rows[0] ? Number(attTrend.rows[0].student_pct) : Number(att?.student_rate ?? 0),
          latestAttendanceRate: Number(att?.student_rate ?? 0),
          attendanceDeltaPct:
            attTrend.rows[0] && att?.student_rate
              ? Number((Number(att.student_rate) - Number(attTrend.rows[0].student_pct)).toFixed(1))
              : 0,
        },
        departmentPerformance: deptPerformance.rows,
        admissionsSummary: admissionsSummary.rows,
        criticalAlerts: criticalAlerts.rows,
        gradePerformance: gradePerf.rows.map((g) => ({
          name: g.name,
          level: g.level,
          stream: g.stream,
          avgScore: Number(g.avg_score),
          targetPassRate: Number(g.target_pass_rate),
          studentCount: Number(g.student_count),
        })),
        pendingApprovals: pendingApprovals.rows,
        announcements: announcements.rows,
        recentActivities: recentAudit.rows,
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/academics', requirePermission('academic_reports.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const schoolId = req.auth!.schoolId;

      const [grades, subjects, sections, departments, teachers, riskStudents, teacherWorkload, deptPerf, assignCountRes] = await Promise.all([
        db.query(`SELECT * FROM grades WHERE school_id = $1 ORDER BY level ASC, stream ASC`, [schoolId]),
        db.query<{ id: string; code: string; name: string; department_id: string; department_name: string; grade_level: number; pass_rate: string; avg_score: string; continuous_assessment_progress: string }>(
          `SELECT s.*, d.name AS department_name
           FROM subjects s
           JOIN departments d ON d.id = s.department_id
           WHERE s.school_id = $1
           ORDER BY s.grade_level ASC, s.name ASC`,
          [schoolId]
        ),
        db.query(
          `SELECT sec.id, sec.name, sec.capacity, sec.enrolled_count, g.level, g.name AS grade_name, g.stream,
                  ts.full_name AS homeroom_teacher_name,
                  (SELECT COUNT(*)::int FROM teacher_subject_assignments tsa WHERE tsa.section_id = sec.id) AS assigned_subjects_count
           FROM sections sec
           JOIN grades g ON g.id = sec.grade_id
           LEFT JOIN teachers_staff ts ON ts.id = sec.homeroom_teacher_id
           WHERE sec.school_id = $1
           ORDER BY g.level ASC, sec.name ASC`,
          [schoolId]
        ),
        db.query(`SELECT id, code, name FROM departments WHERE school_id = $1 ORDER BY name ASC`, [schoolId]),
        db.query(
          `SELECT id, employee_code, full_name FROM teachers_staff
           WHERE school_id = $1 AND staff_category = 'TEACHER' AND status = 'ACTIVE'
           ORDER BY full_name ASC`,
          [schoolId]
        ),
        db.query(
          `SELECT st.id, st.student_code, st.full_name, st.gpa_avg, st.attendance_rate,
                  st.at_academic_risk, st.support_required, g.name AS grade_name, sec.name AS section_name
           FROM students st
           JOIN grades g ON g.id = st.grade_id
           JOIN sections sec ON sec.id = st.section_id
           WHERE st.school_id = $1 AND (st.at_academic_risk = true OR st.support_required = true)
           ORDER BY st.gpa_avg ASC
           LIMIT 25`,
          [schoolId]
        ),
        db.query(
          `SELECT t.id, t.employee_code, t.full_name, d.name AS department_name,
                  t.weekly_periods, t.max_weekly_periods, t.performance_rating, t.attendance_rate
           FROM teachers_staff t
           JOIN departments d ON d.id = t.department_id
           WHERE t.school_id = $1 AND t.staff_category = 'TEACHER'
           ORDER BY t.weekly_periods DESC`,
          [schoolId]
        ),
        db.query(
          `SELECT id, code, name, head_name, performance_score, staff_count
           FROM departments
           WHERE school_id = $1
           ORDER BY performance_score DESC`,
          [schoolId]
        ),
        db.query<{ c: string }>(
          `SELECT COUNT(*)::text AS c FROM teacher_subject_assignments WHERE school_id = $1`,
          [schoolId]
        ),
      ]);

      const enrichedSubjects = subjects.rows.map((s) => {
        const meta = getSubjectCurriculumMetadata(s.code);
        return {
          ...s,
          streamCategory: meta.streamCategory,
          streamLabel: meta.streamLabel,
          periodsPerWeek: meta.periodsPerWeek,
        };
      });

      res.json({
        grades: grades.rows,
        subjects: enrichedSubjects,
        sections: sections.rows,
        departments: departments.rows,
        teachers: teachers.rows,
        summary: {
          totalClasses: sections.rows.length,
          totalSubjects: enrichedSubjects.length,
          totalAssignments: Number(assignCountRes.rows[0]?.c ?? 0),
        },
        atRiskStudents: riskStudents.rows,
        teacherWorkload: teacherWorkload.rows,
        departmentPerformance: deptPerf.rows,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/subjects', requirePermission('academics.curriculum.manage'), async (req, res, next) => {
    try {
      const schema = z.object({
        code: z.string().trim().min(2).max(20).transform((v) => v.toUpperCase()),
        name: z.string().trim().min(2).max(90),
        departmentId: z.string().uuid(),
        gradeLevel: z.number().int().min(9).max(12),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        const msg = parsed.error.issues.map((i) => `${i.path.join('.') || 'subject'}: ${i.message}`).join('; ');
        res.status(400).json({ error: msg, code: 'VALIDATION_ERROR', detail: msg });
        return;
      }

      const db = await dbProvider();
      const auth = req.auth!;
      const d = parsed.data;
      const meta = getClientMeta(req);

      const deptCheck = await db.query(
        `SELECT id FROM departments WHERE id = $1 AND school_id = $2`,
        [d.departmentId, auth.schoolId]
      );
      if (!deptCheck.rows[0]) {
        res.status(400).json({ error: 'Invalid department selected.', code: 'VALIDATION_ERROR', detail: 'Invalid department selected.' });
        return;
      }

      const displayName = d.name.includes(`(G${d.gradeLevel})`) ? d.name : `${d.name} (G${d.gradeLevel})`;
      const ins = await db.query<{ id: string }>(
        `INSERT INTO subjects (school_id, code, name, department_id, grade_level, pass_rate, avg_score, continuous_assessment_progress)
         VALUES ($1, $2, $3, $4, $5, 85.00, 76.00, 90.00)
         ON CONFLICT (school_id, code, grade_level)
         DO UPDATE SET name = EXCLUDED.name, department_id = EXCLUDED.department_id
         RETURNING id`,
        [auth.schoolId, d.code, displayName, d.departmentId, d.gradeLevel]
      );

      await appendAuditLog(db, {
        schoolId: auth.schoolId,
        actorId: auth.userId,
        actorUsername: auth.username,
        actorRole: auth.roleCode,
        action: 'SUBJECT_UPSERTED',
        resourceType: 'subjects',
        resourceId: ins.rows[0]!.id,
        outcome: 'SUCCESS',
        classification: 'INTERNAL',
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        metadata: d,
      });

      res.status(201).json({ ok: true, id: ins.rows[0]!.id, name: displayName, code: d.code, gradeLevel: d.gradeLevel });
    } catch (err) {
      next(err);
    }
  });

  router.post('/sections/assign', requirePermission('academics.curriculum.manage'), async (req, res, next) => {
    try {
      const schema = z.object({
        sectionId: z.string().uuid(),
        subjectId: z.string().uuid(),
        teacherId: z.string().uuid(),
        periodsPerWeek: z.number().int().min(1).max(12).default(4),
        isHomeroom: z.boolean().default(false),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        const msg = parsed.error.issues.map((i) => `${i.path.join('.') || 'assignment'}: ${i.message}`).join('; ');
        res.status(400).json({ error: msg, code: 'VALIDATION_ERROR', detail: msg });
        return;
      }

      const db = await dbProvider();
      const auth = req.auth!;
      const d = parsed.data;
      const meta = getClientMeta(req);

      const [secCheck, subjCheck, tchCheck] = await Promise.all([
        db.query<{ id: string }>(`SELECT id FROM sections WHERE id = $1 AND school_id = $2`, [d.sectionId, auth.schoolId]),
        db.query<{ id: string }>(`SELECT id FROM subjects WHERE id = $1 AND school_id = $2`, [d.subjectId, auth.schoolId]),
        db.query<{ id: string }>(`SELECT id FROM teachers_staff WHERE id = $1 AND school_id = $2 AND staff_category = 'TEACHER'`, [d.teacherId, auth.schoolId]),
      ]);
      if (!secCheck.rows[0] || !subjCheck.rows[0] || !tchCheck.rows[0]) {
        res.status(400).json({ error: 'Selected class, subject, or teacher does not belong to this school.', code: 'VALIDATION_ERROR', detail: 'Selected class, subject, or teacher does not belong to this school.' });
        return;
      }

      const ins = await db.query<{ id: string }>(
        `INSERT INTO teacher_subject_assignments (school_id, academic_year, teacher_id, section_id, subject_id, is_homeroom, periods_per_week)
         VALUES ($1, '2018 E.C.', $2, $3, $4, $5, $6)
         ON CONFLICT (academic_year, section_id, subject_id, teacher_id)
         DO UPDATE SET is_homeroom = EXCLUDED.is_homeroom, periods_per_week = EXCLUDED.periods_per_week
         RETURNING id`,
        [auth.schoolId, d.teacherId, d.sectionId, d.subjectId, d.isHomeroom, d.periodsPerWeek]
      );

      if (d.isHomeroom) {
        await db.query(
          `UPDATE sections SET homeroom_teacher_id = $1 WHERE id = $2 AND school_id = $3`,
          [d.teacherId, d.sectionId, auth.schoolId]
        );
      }

      await appendAuditLog(db, {
        schoolId: auth.schoolId,
        actorId: auth.userId,
        actorUsername: auth.username,
        actorRole: auth.roleCode,
        action: 'CLASS_SUBJECT_ASSIGNED',
        resourceType: 'teacher_subject_assignments',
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

  router.get('/students', requirePermission('student_records.view_authorized'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const schoolId = req.auth!.schoolId;
      const statusFilter = typeof req.query.status === 'string' ? req.query.status : '';
      const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
      const page = Math.max(1, Number(req.query.page ?? 1));
      const limit = Math.min(50, Math.max(5, Number(req.query.limit ?? 20)));
      const offset = (page - 1) * limit;

      const conditions = ['st.school_id = $1'];
      const params: unknown[] = [schoolId];

      if (statusFilter) {
        params.push(statusFilter);
        conditions.push(`st.enrollment_status = $${params.length}`);
      }
      if (search) {
        params.push(`%${search}%`);
        conditions.push(`(st.full_name ILIKE $${params.length} OR st.student_code ILIKE $${params.length})`);
      }

      const whereSql = conditions.join(' AND ');

      const [summaryRes, listRes, countRes, welfareRes] = await Promise.all([
        db.query<{
          enrolled: string;
          new_admissions: string;
          transferred_in: string;
          transferred_out: string;
          withdrawn: string;
          graduated: string;
          avg_attendance: string;
        }>(
          `SELECT
             COUNT(*) FILTER (WHERE enrollment_status = 'ENROLLED') AS enrolled,
             COUNT(*) FILTER (WHERE enrollment_status = 'NEW_ADMISSION') AS new_admissions,
             COUNT(*) FILTER (WHERE enrollment_status = 'TRANSFERRED_IN') AS transferred_in,
             COUNT(*) FILTER (WHERE enrollment_status = 'TRANSFERRED_OUT') AS transferred_out,
             COUNT(*) FILTER (WHERE enrollment_status = 'WITHDRAWN') AS withdrawn,
             COUNT(*) FILTER (WHERE enrollment_status = 'GRADUATED') AS graduated,
             ROUND(AVG(attendance_rate), 2) AS avg_attendance
           FROM students WHERE school_id = $1`,
          [schoolId]
        ),
        db.query(
          `SELECT st.id, st.student_code, st.full_name, st.gender, st.enrollment_status,
                  st.attendance_rate, st.gpa_avg, st.at_academic_risk, st.conduct_status,
                  g.name AS grade_name, sec.name AS section_name
           FROM students st
           JOIN grades g ON g.id = st.grade_id
           JOIN sections sec ON sec.id = st.section_id
           WHERE ${whereSql}
           ORDER BY st.student_code ASC
           LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
          [...params, limit, offset]
        ),
        db.query<{ total: string }>(
          `SELECT COUNT(*) AS total FROM students st WHERE ${whereSql}`,
          params
        ),
        db.query(
          `SELECT domain, code, title, status, metric_label, metric_value, details
           FROM governance_items
           WHERE school_id = $1 AND domain IN ('WELFARE_SUMMARY', 'DISCIPLINE_SUMMARY')`,
          [schoolId]
        ),
      ]);

      res.json({
        summary: summaryRes.rows[0],
        students: listRes.rows,
        pagination: {
          page,
          limit,
          total: Number(countRes.rows[0]?.total ?? 0),
        },
        welfareAndDisciplineSummaries: welfareRes.rows,
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/staff', requirePermission('teacher_records.view_authorized'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const schoolId = req.auth!.schoolId;
      const category = typeof req.query.category === 'string' ? req.query.category : '';

      const [staffRes, leaveRes, deptDist] = await Promise.all([
        db.query(
          `SELECT t.*, d.name AS department_name
           FROM teachers_staff t
           JOIN departments d ON d.id = t.department_id
           WHERE t.school_id = $1 ${category ? 'AND t.staff_category = $2' : ''}
           ORDER BY t.staff_category ASC, t.full_name ASC`,
          category ? [schoolId, category] : [schoolId]
        ),
        db.query(
          `SELECT l.*, t.full_name AS staff_name, t.employee_code, d.name AS department_name
           FROM staff_leave_requests l
           JOIN teachers_staff t ON t.id = l.staff_id
           JOIN departments d ON d.id = t.department_id
           WHERE l.school_id = $1
           ORDER BY l.created_at DESC`,
          [schoolId]
        ),
        db.query(
          `SELECT d.name AS department_name, COUNT(t.id)::int AS count
           FROM departments d
           LEFT JOIN teachers_staff t ON t.department_id = d.id
           WHERE d.school_id = $1
           GROUP BY d.id, d.name
           ORDER BY count DESC`,
          [schoolId]
        ),
      ]);

      res.json({
        staff: staffRes.rows,
        leaveRequests: leaveRes.rows,
        departmentDistribution: deptDist.rows,
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/exams', requirePermission('examination_reports.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const schoolId = req.auth!.schoolId;
      const exams = await db.query(
        `SELECT e.*, g.name AS grade_name, sub.name AS subject_name
         FROM examinations e
         JOIN grades g ON g.id = e.grade_id
         JOIN subjects sub ON sub.id = e.subject_id
         WHERE e.school_id = $1
         ORDER BY e.scheduled_date ASC`,
        [schoolId]
      );
      res.json({ examinations: exams.rows });
    } catch (err) {
      next(err);
    }
  });

  router.get('/finance', requirePermission('finance_reports.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const schoolId = req.auth!.schoolId;
      const [accounts, transactions, procurements] = await Promise.all([
        db.query(
          `SELECT fa.*, d.name AS department_name
           FROM financial_accounts fa
           JOIN departments d ON d.id = fa.department_id
           WHERE fa.school_id = $1
           ORDER BY fa.category ASC, fa.budget_code ASC`,
          [schoolId]
        ),
        db.query(
          `SELECT ft.*, fa.budget_code, fa.subcategory
           FROM financial_transactions ft
           JOIN financial_accounts fa ON fa.id = ft.account_id
           WHERE ft.school_id = $1
           ORDER BY ft.tx_date DESC`,
          [schoolId]
        ),
        db.query(
          `SELECT pr.*, d.name AS department_name
           FROM procurement_requests pr
           JOIN departments d ON d.id = pr.department_id
           WHERE pr.school_id = $1
           ORDER BY pr.created_at DESC`,
          [schoolId]
        ),
      ]);

      res.json({
        accounts: accounts.rows,
        transactions: transactions.rows,
        procurementRequests: procurements.rows,
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/departments', requirePermission('departments.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const resRows = await db.query(
        `SELECT * FROM departments WHERE school_id = $1 ORDER BY name ASC`,
        [req.auth!.schoolId]
      );
      res.json({ departments: resRows.rows });
    } catch (err) {
      next(err);
    }
  });

  router.get('/grades-sections', requirePermission('grades_sections.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const schoolId = req.auth!.schoolId;
      const [grades, sections] = await Promise.all([
        db.query(`SELECT * FROM grades WHERE school_id = $1 ORDER BY level ASC, stream ASC`, [schoolId]),
        db.query(
          `SELECT sec.*, g.name AS grade_name, g.level, t.full_name AS homeroom_teacher_name
           FROM sections sec
           JOIN grades g ON g.id = sec.grade_id
           LEFT JOIN teachers_staff t ON t.id = sec.homeroom_teacher_id
           WHERE sec.school_id = $1
           ORDER BY g.level ASC, sec.name ASC`,
          [schoolId]
        ),
      ]);
      res.json({ grades: grades.rows, sections: sections.rows });
    } catch (err) {
      next(err);
    }
  });

  router.get('/attendance', requirePermission('attendance_reports.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const dateStr =
        typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
          ? req.query.date
          : new Date().toISOString().slice(0, 10);
      const sessionFilter = normalizeHeadSessionFilter(req.query.session);
      const [rows, headDashboard] = await Promise.all([
        db.query(
          `SELECT stat_date::text, ethiopian_date, student_present, student_total,
                  teacher_present, teacher_total, admin_present, admin_total
           FROM attendance_daily_stats
           WHERE school_id = $1
           ORDER BY stat_date DESC`,
          [req.auth!.schoolId]
        ),
        buildSchoolHeadAttendanceDashboard(db, req.auth!.schoolId, dateStr, sessionFilter),
      ]);
      res.json({ attendanceStats: rows.rows, headDashboard });
    } catch (err) {
      next(err);
    }
  });

  router.get('/attendance-dashboard', requirePermission('attendance_reports.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const dateStr =
        typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
          ? req.query.date
          : new Date().toISOString().slice(0, 10);
      const sessionFilter = normalizeHeadSessionFilter(req.query.session);
      const headDashboard = await buildSchoolHeadAttendanceDashboard(
        db,
        req.auth!.schoolId,
        dateStr,
        sessionFilter
      );
      res.json(headDashboard);
    } catch (err) {
      next(err);
    }
  });

  router.get('/school-profile', requirePermission('school_profile.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const school = await db.query(`SELECT * FROM schools WHERE id = $1`, [req.auth!.schoolId]);
      res.json({ school: school.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/school-profile', requirePermission('school_profile.update'), async (req, res, next) => {
    try {
      const parsed = schoolProfileUpdateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid school profile update', details: parsed.error.flatten() });
        return;
      }
      const db = await dbProvider();
      const d = parsed.data;
      const updated = await db.query(
        `UPDATE schools
         SET motto = COALESCE($1, motto),
             mission = COALESCE($2, mission),
             vision = COALESCE($3, vision),
             phone = COALESCE($4, phone),
             email = COALESCE($5, email),
             current_term = COALESCE($6, current_term),
             calendar_mode = COALESCE($7, calendar_mode),
             updated_at = NOW()
         WHERE id = $8
         RETURNING *`,
        [
          d.motto ?? null,
          d.mission ?? null,
          d.vision ?? null,
          d.phone ?? null,
          d.email ?? null,
          d.currentTerm ?? null,
          d.calendarMode ?? null,
          req.auth!.schoolId,
        ]
      );

      await appendAuditLog(db, {
        schoolId: req.auth!.schoolId,
        actorId: req.auth!.userId,
        actorUsername: req.auth!.username,
        actorRole: req.auth!.roleCode,
        action: 'SCHOOL_PROFILE_UPDATED',
        resourceType: 'schools',
        resourceId: req.auth!.schoolId,
        outcome: 'SUCCESS',
        ipAddress: getClientMeta(req).ipAddress,
        userAgent: getClientMeta(req).userAgent,
        metadata: d,
      });

      res.json({ school: updated.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.get('/modules/:domain', async (req, res, next) => {
    try {
      const domain = String(req.params.domain ?? '').toUpperCase();
      const perm = DOMAIN_PERMISSION_MAP[domain];
      if (!perm) {
        res.status(404).json({ error: 'Unknown operational module domain' });
        return;
      }

      const allowed = await verifyPermission(req, res, perm);
      if (!allowed) return;

      const db = await dbProvider();
      const items = await db.query(
        `SELECT * FROM governance_items WHERE school_id = $1 AND domain = $2 ORDER BY code ASC`,
        [req.auth!.schoolId, domain]
      );
      res.json({ domain, items: items.rows });
    } catch (err) {
      next(err);
    }
  });

  router.get('/announcements', requirePermission('dashboard.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const rows = await db.query(
        `SELECT * FROM announcements WHERE school_id = $1 ORDER BY created_at DESC`,
        [req.auth!.schoolId]
      );
      res.json({ announcements: rows.rows });
    } catch (err) {
      next(err);
    }
  });

  router.post('/announcements', requirePermission('announcements.create'), async (req, res, next) => {
    try {
      const parsed = announcementSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid announcement data', details: parsed.error.flatten() });
        return;
      }

      if (parsed.data.publishNow && !req.auth!.permissions.has('announcements.publish')) {
        res.status(403).json({ error: 'Not authorized to publish announcements directly' });
        return;
      }

      const db = await dbProvider();
      const status = parsed.data.publishNow ? 'PUBLISHED' : 'DRAFT';
      const created = await db.query(
        `INSERT INTO announcements (
           school_id, title, body, audience, priority, status, created_by, published_by, published_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING *`,
        [
          req.auth!.schoolId,
          parsed.data.title,
          parsed.data.body,
          parsed.data.audience,
          parsed.data.priority,
          status,
          req.auth!.userId,
          parsed.data.publishNow ? req.auth!.userId : null,
          parsed.data.publishNow ? new Date().toISOString() : null,
        ]
      );

      await appendAuditLog(db, {
        schoolId: req.auth!.schoolId,
        actorId: req.auth!.userId,
        actorUsername: req.auth!.username,
        actorRole: req.auth!.roleCode,
        action: parsed.data.publishNow ? 'ANNOUNCEMENT_PUBLISHED' : 'ANNOUNCEMENT_DRAFTED',
        resourceType: 'announcements',
        resourceId: String(created.rows[0]?.id ?? ''),
        outcome: 'SUCCESS',
        ipAddress: getClientMeta(req).ipAddress,
        userAgent: getClientMeta(req).userAgent,
      });

      res.status(201).json({ announcement: created.rows[0] });
    } catch (err) {
      next(err);
    }
  });

  router.get('/notifications', requirePermission('dashboard.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const rows = await db.query(
        `SELECT * FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 30`,
        [req.auth!.userId]
      );
      res.json({ notifications: rows.rows });
    } catch (err) {
      next(err);
    }
  });

  router.post('/notifications/:id/read', requirePermission('dashboard.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      await db.query(
        `UPDATE notifications SET read_at = NOW() WHERE id = $1 AND user_id = $2`,
        [req.params.id, req.auth!.userId]
      );
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.get('/search', requirePermission('dashboard.view'), async (req, res, next) => {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
      if (q.length < 2) {
        res.json({ results: [] });
        return;
      }
      const db = await dbProvider();
      const pattern = `%${q}%`;
      const schoolId = req.auth!.schoolId;

      const [students, staff, approvals, depts] = await Promise.all([
        db.query(
          `SELECT id, student_code AS code, full_name AS title, 'STUDENT' AS kind FROM students WHERE school_id = $1 AND (full_name ILIKE $2 OR student_code ILIKE $2) LIMIT 5`,
          [schoolId, pattern]
        ),
        db.query(
          `SELECT id, employee_code AS code, full_name AS title, 'STAFF' AS kind FROM teachers_staff WHERE school_id = $1 AND (full_name ILIKE $2 OR employee_code ILIKE $2) LIMIT 5`,
          [schoolId, pattern]
        ),
        db.query(
          `SELECT id, request_code AS code, title, 'APPROVAL' AS kind FROM approval_requests WHERE school_id = $1 AND (title ILIKE $2 OR request_code ILIKE $2) LIMIT 5`,
          [schoolId, pattern]
        ),
        db.query(
          `SELECT id, code, name AS title, 'DEPARTMENT' AS kind FROM departments WHERE school_id = $1 AND (name ILIKE $2 OR head_name ILIKE $2) LIMIT 5`,
          [schoolId, pattern]
        ),
      ]);

      res.json({
        results: [...approvals.rows, ...depts.rows, ...staff.rows, ...students.rows],
      });
    } catch (err) {
      next(err);
    }
  });

  // ---- DIRECTOR PORTAL OVERVIEW (portal.director.view) ----
  router.get('/overview-portal', requirePermission('portal.director.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const auth = req.auth!;
      const sid = auth.schoolId;

      const [school, kpis, announcements, approvals, depts, alerts, gradesSummaryRes] = await Promise.all([
        db.query<{ name: string; current_academic_year: string; current_term: string }>(
          `SELECT name, current_academic_year, current_term FROM schools WHERE id = $1`,
          [sid]
        ),
        db.query<{
          total_students: string; total_staff: string; attendance_today: string;
          pass_rate: string; pending_approvals: string; open_alerts: string;
          budget_util: string; active_ann: string;
          classes_count: string; subjects_count: string; assignments_count: string;
        }>(
          `SELECT
            (SELECT COUNT(*)::text FROM students WHERE school_id = $1 AND enrollment_status = 'ENROLLED') AS total_students,
            (SELECT COUNT(*)::text FROM teachers_staff WHERE school_id = $1 AND status = 'ACTIVE') AS total_staff,
            COALESCE((SELECT ROUND(100.0 * COUNT(*) FILTER (WHERE status = 'PRESENT') / NULLIF(COUNT(*), 0), 1)::text
              FROM student_attendance_records WHERE school_id = $1 AND attendance_date = CURRENT_DATE AND submission_status = 'SUBMITTED'), '0') AS attendance_today,
            COALESCE((SELECT ROUND(AVG(avg_score), 1)::text FROM grades WHERE school_id = $1), '0') AS pass_rate,
            (SELECT COUNT(*)::text FROM approval_requests WHERE school_id = $1 AND status = 'PENDING') AS pending_approvals,
            (SELECT COUNT(*)::text FROM security_alerts WHERE school_id = $1 AND acknowledged_at IS NULL) AS open_alerts,
            COALESCE((SELECT ROUND(100.0 * SUM(budget_utilized_etb) / NULLIF(SUM(budget_allocated_etb), 0), 1)::text
              FROM departments WHERE school_id = $1), '0') AS budget_util,
            (SELECT COUNT(*)::text FROM announcements WHERE school_id = $1 AND status = 'PUBLISHED') AS active_ann,
            (SELECT COUNT(*)::text FROM sections WHERE school_id = $1) AS classes_count,
            (SELECT COUNT(*)::text FROM subjects WHERE school_id = $1) AS subjects_count,
            (SELECT COUNT(*)::text FROM teacher_subject_assignments WHERE school_id = $1) AS assignments_count`,
          [sid]
        ),
        db.query<{ id: string; title: string; priority: string; created_at: string }>(
          `SELECT id, title, priority, created_at FROM announcements WHERE school_id = $1 AND status = 'PUBLISHED' ORDER BY created_at DESC LIMIT 5`,
          [sid]
        ),
        db.query<{ id: string; request_code: string; request_type: string; title: string; status: string }>(
          `SELECT id, request_code, request_type, title, status FROM approval_requests WHERE school_id = $1 AND status = 'PENDING' ORDER BY submitted_at DESC LIMIT 6`,
          [sid]
        ),
        db.query<{ code: string; name: string; staff_count: number; performance_score: string }>(
          `SELECT code, name, staff_count, performance_score::text FROM departments WHERE school_id = $1 ORDER BY performance_score DESC LIMIT 6`,
          [sid]
        ),
        db.query<{ id: string; alert_type: string; severity: string; created_at: string; summary: string }>(
          `SELECT id, alert_type, severity, created_at, title AS summary
           FROM security_alerts WHERE school_id = $1 AND acknowledged_at IS NULL
           ORDER BY created_at DESC LIMIT 5`,
          [sid]
        ),
        db.query<{ level: number; name: string; stream: string; sections_count: number }>(
          `SELECT level, name, stream, sections_count FROM grades WHERE school_id = $1 ORDER BY level ASC, stream ASC`,
          [sid]
        ),
      ]);

      const todayStr = new Date().toISOString().slice(0, 10);
      const attendanceDashboard = await buildSchoolHeadAttendanceDashboard(db, sid, todayStr, 'ALL');

      const k = kpis.rows[0];
      const { ethiopian, timeAddis } = formatAddisAbabaTimestamp(new Date());

      res.json({
        serverTime: { ethiopian, timeAddis, gregorian: new Date().toISOString() },
        school: {
          name: school.rows[0]?.name ?? '',
          currentAcademicYear: school.rows[0]?.current_academic_year ?? '',
          currentTerm: school.rows[0]?.current_term ?? '',
        },
        kpis: {
          totalStudents: Number(k?.total_students ?? 0),
          totalStaff: Number(k?.total_staff ?? 0),
          attendanceRateToday: k?.attendance_today ?? '0',
          passRateLastTerm: k?.pass_rate ?? '0',
          pendingApprovals: Number(k?.pending_approvals ?? 0),
          openSecurityAlerts: Number(k?.open_alerts ?? 0),
          budgetUtilizationPct: k?.budget_util ?? '0',
          activeAnnouncements: Number(k?.active_ann ?? 0),
        },
        academicStructure: {
          totalClasses: Number(k?.classes_count ?? 0),
          totalSubjects: Number(k?.subjects_count ?? 0),
          totalAssignments: Number(k?.assignments_count ?? 0),
          grades: gradesSummaryRes.rows,
        },
        attendanceDashboard,
        recentAnnouncements: announcements.rows,
        pendingApprovals: approvals.rows,
        departmentSummary: depts.rows,
        securityAlerts: alerts.rows,
      });
    } catch (err) {
      next(err);
    }
  });

  // ---- VICE DIRECTOR PORTAL OVERVIEW (portal.vice_director.view) ----
  router.get('/vice-overview', requirePermission('portal.vice_director.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const auth = req.auth!;
      const sid = auth.schoolId;

      const [school, studentCount, staffAtt, studentAtt, pendApprovals, examCount, disciplineCount,
             staffAttRows, examRows, approvalRows, incidentRows, gradeRows, structRes] = await Promise.all([
        db.query<{ name: string; current_academic_year: string; current_term: string }>(
          `SELECT name, current_academic_year, current_term FROM schools WHERE id = $1`,
          [sid]
        ),
        db.query<{ c: string }>(
          `SELECT COUNT(*)::text AS c FROM students WHERE school_id = $1 AND enrollment_status = 'ENROLLED'`,
          [sid]
        ),
        db.query<{ rate: string }>(
          `SELECT COALESCE(ROUND(100.0 * COUNT(*) FILTER (WHERE status = 'PRESENT') / NULLIF(COUNT(*), 0), 1), 0)::text AS rate
           FROM staff_attendance_records WHERE school_id = $1 AND attendance_date = CURRENT_DATE`,
          [sid]
        ),
        db.query<{ rate: string }>(
          `SELECT COALESCE(ROUND(100.0 * COUNT(*) FILTER (WHERE status = 'PRESENT') / NULLIF(COUNT(*), 0), 1), 0)::text AS rate
           FROM student_attendance_records WHERE school_id = $1 AND attendance_date = CURRENT_DATE`,
          [sid]
        ),
        db.query<{ c: string }>(
          `SELECT COUNT(*)::text AS c FROM approval_requests WHERE school_id = $1 AND status = 'PENDING'`,
          [sid]
        ),
        db.query<{ c: string }>(
          `SELECT COUNT(*)::text AS c FROM examinations WHERE school_id = $1 AND scheduled_date >= CURRENT_DATE`,
          [sid]
        ),
        db.query<{ c: string }>(
          `SELECT COUNT(*)::text AS c FROM discipline_incidents WHERE school_id = $1`,
          [sid]
        ),
        db.query<{ id: string; full_name: string; date: string; status: string; department_name: string }>(
          `SELECT sa.id, ts.full_name, sa.attendance_date::text AS date, sa.status,
                  COALESCE(d.name, 'General') AS department_name
           FROM staff_attendance_records sa
           JOIN teachers_staff ts ON ts.id = sa.staff_id
           LEFT JOIN departments d ON d.id = ts.department_id
           WHERE sa.school_id = $1 AND sa.attendance_date = CURRENT_DATE
           ORDER BY sa.status, ts.full_name LIMIT 10`,
          [sid]
        ),
        db.query<{ id: string; title: string; exam_date: string; grade_name: string; subject_name: string; room_code: string }>(
          `SELECT e.id, e.title, e.scheduled_date::text AS exam_date, g.name AS grade_name,
                  COALESCE(s.name, '') AS subject_name, COALESCE(era.room_code, 'TBD') AS room_code
           FROM examinations e
           JOIN grades g ON g.id = e.grade_id
           LEFT JOIN subjects s ON s.id = e.subject_id
           LEFT JOIN exam_room_allocations era ON era.examination_id = e.id
           WHERE e.school_id = $1 AND e.scheduled_date >= CURRENT_DATE
           ORDER BY e.scheduled_date LIMIT 6`,
          [sid]
        ),
        db.query<{ id: string; request_code: string; title: string; request_type: string; status: string }>(
          `SELECT id, request_code, title, request_type, status FROM approval_requests
           WHERE school_id = $1 AND status = 'PENDING' ORDER BY submitted_at DESC LIMIT 5`,
          [sid]
        ),
        db.query<{ id: string; incident_code: string; category: string; severity: string; created_at: string }>(
          `SELECT id, incident_code, category, severity, created_at FROM discipline_incidents
           WHERE school_id = $1 ORDER BY created_at DESC LIMIT 5`,
          [sid]
        ),
        db.query<{ level: number; stream: string; name: string; avg_score: string; target_pass_rate: string; sections_count: number }>(
          `SELECT level, stream, name, avg_score::text, target_pass_rate::text, sections_count
           FROM grades WHERE school_id = $1 ORDER BY level ASC, stream ASC`,
          [sid]
        ),
        db.query<{ classes_count: string; subjects_count: string; assignments_count: string }>(
          `SELECT
             (SELECT COUNT(*)::text FROM sections WHERE school_id = $1) AS classes_count,
             (SELECT COUNT(*)::text FROM subjects WHERE school_id = $1) AS subjects_count,
             (SELECT COUNT(*)::text FROM teacher_subject_assignments WHERE school_id = $1) AS assignments_count`,
          [sid]
        ),
      ]);

      const { ethiopian } = formatAddisAbabaTimestamp(new Date());
      const struct = structRes.rows[0];

      res.json({
        serverTime: { ethiopian },
        school: {
          name: school.rows[0]?.name ?? '',
          currentAcademicYear: school.rows[0]?.current_academic_year ?? '',
          currentTerm: school.rows[0]?.current_term ?? '',
        },
        kpis: {
          totalStudents: Number(studentCount.rows[0]?.c ?? 0),
          staffAttendanceToday: staffAtt.rows[0]?.rate ?? '0',
          studentAttendanceToday: studentAtt.rows[0]?.rate ?? '0',
          pendingApprovals: Number(pendApprovals.rows[0]?.c ?? 0),
          upcomingExams: Number(examCount.rows[0]?.c ?? 0),
          openDisciplineIncidents: Number(disciplineCount.rows[0]?.c ?? 0),
        },
        staffAttendanceSummary: staffAttRows.rows,
        upcomingExams: examRows.rows,
        pendingApprovals: approvalRows.rows,
        disciplineIncidents: incidentRows.rows,
        gradePerformance: gradeRows.rows,
        academicStructure: {
          totalClasses: Number(struct?.classes_count ?? 0),
          totalSubjects: Number(struct?.subjects_count ?? 0),
          totalAssignments: Number(struct?.assignments_count ?? 0),
        },
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
