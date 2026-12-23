import { Router } from 'express';
import { z } from 'zod';
import { type DbClient } from '../db/connection.js';
import { createAuthMiddleware, getClientMeta } from '../middleware/authMiddleware.js';
import { appendAuditLog } from '../services/auditService.js';
import { recordSecurityEvent } from '../services/socDetectionEngine.js';
import {
  canAccessStudentRecord,
  resolveParentChildren,
  resolveStudentProfile,
  resolveTeacherProfile,
} from '../security/portalAccess.js';
import type { UserAuthContext } from '../security/rbacAbac.js';
import type { Request } from 'express';
import { gregorianToEthiopian } from '../utils/ethiopianCalendar.js';
import { computeEarlyWarningSignals } from '../utils/schoolDomain.js';
import { getSubjectCurriculumMetadata } from '../utils/ethiopianCurriculum.js';

const addBookSchema = z.object({
  isbn: z.string().trim().min(5).max(40),
  title: z.string().trim().min(3).max(200),
  author: z.string().trim().min(2).max(160),
  category: z.string().trim().min(2).max(80),
  gradeLevel: z.number().int().min(9).max(12).optional(),
  totalCopies: z.number().int().min(1).max(1000),
  shelfCode: z.string().trim().min(2).max(40),
});

const issueLoanSchema = z.object({
  bookId: z.string().uuid(),
  studentId: z.string().uuid(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

const returnLoanSchema = z.object({
  fineEtb: z.number().min(0).max(5000).optional().default(0),
});

const sendMessageSchema = z.object({
  recipientUserId: z.string().uuid(),
  relatedStudentId: z.string().uuid().optional(),
  subject: z.string().trim().min(2).max(180),
  body: z.string().trim().min(2).max(2000),
});

interface DirectMessageRow {
  id: string;
  school_id: string;
  sender_user_id: string;
  recipient_user_id: string;
  related_student_id: string | null;
  subject: string;
  body: string;
  parent_message_id: string | null;
}

const STUDENT_FACING_ROLES = new Set([
  'DIRECTOR',
  'VICE_DIRECTOR',
  'ACADEMIC_AFFAIRS',
  'DEPARTMENT_HEAD',
  'GRADE_HEAD',
  'EXAM_COORDINATOR',
  'ATTENDANCE_OFFICER',
  'REGISTRAR',
  'COUNSELOR',
  'NURSE',
  'DISCIPLINE_OFFICER',
  'LIBRARIAN',
  'SPORTS_COORDINATOR',
  'TRANSPORT_COORDINATOR',
]);

async function resolveThreadRoot(
  db: DbClient,
  schoolId: string,
  startMessageId: string
): Promise<{ requested: DirectMessageRow; root: DirectMessageRow } | null> {
  const startRes = await db.query<DirectMessageRow>(
    `SELECT id, school_id, sender_user_id, recipient_user_id, related_student_id, subject, body, parent_message_id
     FROM direct_messages
     WHERE id = $1 AND school_id = $2`,
    [startMessageId, schoolId]
  );
  const requested = startRes.rows[0];
  if (!requested) return null;

  let root = requested;
  const visited = new Set<string>([root.id]);
  let hops = 0;
  while (root.parent_message_id && hops < 50) {
    if (visited.has(root.parent_message_id)) break;
    visited.add(root.parent_message_id);
    const parentRes = await db.query<DirectMessageRow>(
      `SELECT id, school_id, sender_user_id, recipient_user_id, related_student_id, subject, body, parent_message_id
       FROM direct_messages
       WHERE id = $1 AND school_id = $2`,
      [root.parent_message_id, schoolId]
    );
    if (!parentRes.rows[0]) break;
    root = parentRes.rows[0];
    hops += 1;
  }
  return { requested, root };
}

async function validateMessageBoundary(
  db: DbClient,
  auth: UserAuthContext,
  recipientUserId: string,
  recipientRole: string,
  relatedStudentId: string | null,
  req: Request,
  isReply: boolean
): Promise<{ ok: true } | { ok: false; status: number; code: string; error: string }> {
  if (relatedStudentId) {
    const allowedStudent = await canAccessStudentRecord(
      db,
      auth,
      relatedStudentId,
      req,
      isReply ? 'message reply student record' : 'student-linked message'
    );
    if (!allowedStudent) {
      return {
        ok: false,
        status: 403,
        code: 'STUDENT_SCOPE_FORBIDDEN',
        error: 'Not authorized to access messages regarding an unlinked or unassigned student.',
      };
    }
  }

  if (auth.roleCode === 'PARENT') {
    if (['PARENT', 'STUDENT'].includes(recipientRole)) {
      return {
        ok: false,
        status: 403,
        code: 'PARENT_RECIPIENT_FORBIDDEN',
        error: 'Parents may only message teachers or school administration.',
      };
    }
    if (!isReply && recipientRole === 'TEACHER' && !relatedStudentId) {
      const linkCheck = await db.query<{ ok: number }>(
        `SELECT 1 AS ok
         FROM guardian_student_links gl
         JOIN students st ON st.id = gl.student_id
         JOIN sections sec ON sec.id = st.section_id
         JOIN teachers_staff ts ON ts.school_id = sec.school_id AND ts.user_id = $3
         WHERE gl.school_id = $1
           AND gl.guardian_user_id = $2
           AND (
             sec.homeroom_teacher_id = ts.id
             OR EXISTS (
               SELECT 1 FROM teacher_subject_assignments tsa
               WHERE tsa.section_id = sec.id AND tsa.teacher_id = ts.id
             )
           )
         LIMIT 1`,
        [auth.schoolId, auth.userId, recipientUserId]
      );
      if (!linkCheck.rows[0]) {
        return {
          ok: false,
          status: 403,
          code: 'CLASS_SCOPE_FORBIDDEN',
          error: 'Parents may only message teachers assigned to their linked children.',
        };
      }
    }
  }

  if (auth.roleCode === 'STUDENT') {
    if (['STUDENT', 'PARENT'].includes(recipientRole)) {
      return {
        ok: false,
        status: 403,
        code: 'STUDENT_RECIPIENT_FORBIDDEN',
        error: 'Students may only message assigned teachers or authorized school support staff.',
      };
    }
    if (!isReply) {
      if (recipientRole === 'TEACHER') {
        const stu = await resolveStudentProfile(db, auth.schoolId, auth.userId);
        if (!stu) {
          return {
            ok: false,
            status: 403,
            code: 'STUDENT_SCOPE_FORBIDDEN',
            error: 'Student profile is not linked to an active class section.',
          };
        }
        const assignedTeacher = await db.query<{ ok: number }>(
          `SELECT 1 AS ok
           FROM sections sec
           JOIN teachers_staff ts ON ts.school_id = sec.school_id AND ts.user_id = $3
           WHERE sec.school_id = $1
             AND sec.id = $2
             AND (
               sec.homeroom_teacher_id = ts.id
               OR EXISTS (
                 SELECT 1 FROM teacher_subject_assignments tsa
                 WHERE tsa.section_id = sec.id AND tsa.teacher_id = ts.id
               )
             )
           LIMIT 1`,
          [auth.schoolId, stu.section_id, recipientUserId]
        );
        if (!assignedTeacher.rows[0]) {
          return {
            ok: false,
            status: 403,
            code: 'CLASS_SCOPE_FORBIDDEN',
            error: 'Students may only message teachers assigned to their own section.',
          };
        }
      } else if (!STUDENT_FACING_ROLES.has(recipientRole)) {
        return {
          ok: false,
          status: 403,
          code: 'STUDENT_RECIPIENT_FORBIDDEN',
          error: 'Students may only message assigned teachers or authorized school support staff.',
        };
      }
    }
  }

  if (auth.roleCode === 'TEACHER' && !isReply && !relatedStudentId) {
    if (recipientRole === 'STUDENT') {
      const tch = await resolveTeacherProfile(db, auth.schoolId, auth.userId);
      const stuOk = await db.query<{ ok: number }>(
        `SELECT 1 AS ok
         FROM students st
         JOIN sections sec ON sec.id = st.section_id
         LEFT JOIN teacher_subject_assignments tsa ON tsa.section_id = sec.id AND tsa.teacher_id = $3
         WHERE st.school_id = $1 AND st.user_id = $2 AND (tsa.id IS NOT NULL OR sec.homeroom_teacher_id = $3)
         LIMIT 1`,
        [auth.schoolId, recipientUserId, tch?.id ?? '00000000-0000-0000-0000-000000000000']
      );
      if (!stuOk.rows[0]) {
        return {
          ok: false,
          status: 403,
          code: 'CLASS_SCOPE_FORBIDDEN',
          error: 'Teachers may only message students enrolled in their assigned classes.',
        };
      }
    } else if (recipientRole === 'PARENT') {
      const tch = await resolveTeacherProfile(db, auth.schoolId, auth.userId);
      const parOk = await db.query<{ ok: number }>(
        `SELECT 1 AS ok
         FROM guardian_student_links gl
         JOIN students st ON st.id = gl.student_id
         JOIN sections sec ON sec.id = st.section_id
         LEFT JOIN teacher_subject_assignments tsa ON tsa.section_id = sec.id AND tsa.teacher_id = $3
         WHERE gl.school_id = $1 AND gl.guardian_user_id = $2 AND (tsa.id IS NOT NULL OR sec.homeroom_teacher_id = $3)
         LIMIT 1`,
        [auth.schoolId, recipientUserId, tch?.id ?? '00000000-0000-0000-0000-000000000000']
      );
      if (!parOk.rows[0]) {
        return {
          ok: false,
          status: 403,
          code: 'CLASS_SCOPE_FORBIDDEN',
          error: 'Teachers may only message parents of students in their assigned classes.',
        };
      }
    }
  }

  return { ok: true };
}

export function createPortalsRouter(dbProvider: () => Promise<DbClient>) {
  const router = Router();
  const { requireSession, requirePermission } = createAuthMiddleware(dbProvider);

  router.use(requireSession);

  // ----------------- TEACHER PORTAL -----------------
  router.get('/teacher', requirePermission('portal.teacher.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const auth = req.auth!;
      const teacher = await resolveTeacherProfile(db, auth.schoolId, auth.userId);
      if (!teacher) {
        res.json({
          teacherProfile: null,
          assignmentsList: [],
          timetable: [],
          assessments: [],
          homework: [],
          atRiskStudents: [],
          unreadMessagesCount: 0,
          announcements: [],
        });
        return;
      }

      const [assignedRes, timetableRes, assessRes, hwRes, atRiskRes, msgCountRes, annRes, structRes] = await Promise.all([
        db.query(
          `SELECT tsa.id, tsa.section_id, sec.name AS section_name, g.name AS grade_name, g.level AS grade_level, g.stream AS grade_stream,
                  tsa.subject_id, sub.name AS subject_name, sub.code AS subject_code,
                  tsa.is_homeroom, tsa.periods_per_week, sec.enrolled_count
           FROM teacher_subject_assignments tsa
           JOIN sections sec ON sec.id = tsa.section_id
           JOIN grades g ON g.id = sec.grade_id
           JOIN subjects sub ON sub.id = tsa.subject_id
           WHERE tsa.school_id = $1 AND tsa.teacher_id = $2
           ORDER BY sec.name, sub.name`,
          [auth.schoolId, teacher.id]
        ),
        db.query(
          `SELECT t.*, sec.name AS section_name, sub.name AS subject_name, sub.code AS subject_code
           FROM timetable_slots t
           JOIN sections sec ON sec.id = t.section_id
           JOIN subjects sub ON sub.id = t.subject_id
           WHERE t.school_id = $1 AND t.teacher_id = $2
           ORDER BY CASE t.day_of_week WHEN 'MON' THEN 1 WHEN 'TUE' THEN 2 WHEN 'WED' THEN 3 WHEN 'THU' THEN 4 ELSE 5 END, t.period_number`,
          [auth.schoolId, teacher.id]
        ),
        db.query(
          `SELECT ga.*, sec.name AS section_name, sub.name AS subject_name
           FROM gradebook_assessments ga
           JOIN sections sec ON sec.id = ga.section_id
           JOIN subjects sub ON sub.id = ga.subject_id
           WHERE ga.school_id = $1 AND ga.teacher_id = $2
           ORDER BY ga.created_at DESC LIMIT 20`,
          [auth.schoolId, teacher.id]
        ),
        db.query(
          `SELECT a.*, sec.name AS section_name, sub.name AS subject_name,
                  (SELECT COUNT(*) FROM assignment_submissions sm WHERE sm.assignment_id = a.id)::int AS submission_count
           FROM assignments a
           JOIN sections sec ON sec.id = a.section_id
           JOIN subjects sub ON sub.id = a.subject_id
           WHERE a.school_id = $1 AND a.teacher_id = $2
           ORDER BY a.due_date DESC LIMIT 15`,
          [auth.schoolId, teacher.id]
        ),
        db.query(
          `SELECT s.id, s.student_code, s.full_name, sec.name AS section_name, s.gpa_avg, s.attendance_rate
           FROM students s
           JOIN sections sec ON sec.id = s.section_id
           WHERE s.school_id = $1
             AND s.section_id IN (SELECT section_id FROM teacher_subject_assignments WHERE teacher_id = $2)
             AND (s.at_academic_risk = true OR s.gpa_avg < 65 OR s.attendance_rate < 85)
           ORDER BY s.gpa_avg ASC LIMIT 12`,
          [auth.schoolId, teacher.id]
        ),
        db.query<{ c: number }>(
          `SELECT COUNT(*)::int AS c FROM direct_messages WHERE recipient_user_id = $1 AND read_at IS NULL`,
          [auth.userId]
        ),
        db.query(
          `SELECT id, title, body, audience, priority, published_at
           FROM announcements
           WHERE school_id = $1 AND status = 'PUBLISHED' AND audience IN ('ALL_SCHOOL', 'STAFF', 'TEACHERS')
           ORDER BY published_at DESC NULLS LAST LIMIT 8`,
          [auth.schoolId]
        ),
        db.query<{ classes_count: string; subjects_count: string; assignments_count: string }>(
          `SELECT
             (SELECT COUNT(*)::text FROM sections WHERE school_id = $1) AS classes_count,
             (SELECT COUNT(*)::text FROM subjects WHERE school_id = $1) AS subjects_count,
             (SELECT COUNT(*)::text FROM teacher_subject_assignments WHERE school_id = $1) AS assignments_count`,
          [auth.schoolId]
        ),
      ]);

      const assignedClasses = assignedRes.rows.map((c) => ({
        ...c,
        subject_stream_label: getSubjectCurriculumMetadata(String(c.subject_code ?? '')).streamLabel,
      }));
      const struct = structRes.rows[0];

      res.json({
        teacherProfile: teacher,
        assignedClasses,
        schoolAcademicSummary: {
          totalClasses: Number(struct?.classes_count ?? 0),
          totalSubjects: Number(struct?.subjects_count ?? 0),
          totalAssignments: Number(struct?.assignments_count ?? 0),
        },
        timetable: timetableRes.rows,
        assessments: assessRes.rows,
        assignments: hwRes.rows,
        atRiskStudents: atRiskRes.rows.map((st) => ({
          ...st,
          signals: computeEarlyWarningSignals(Number(st.gpa_avg), Number(st.attendance_rate), 0),
        })),
        unreadMessagesCount: msgCountRes.rows[0]?.c ?? 0,
        announcements: annRes.rows,
      });
    } catch (err) {
      next(err);
    }
  });

  // ----------------- STUDENT PORTAL (STRICT SELF-ONLY ABAC) -----------------
  router.get('/student', requirePermission('portal.student.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const auth = req.auth!;

      // Reject explicit foreign studentId probe with 403 + SOC IDOR telemetry
      if (typeof req.query.studentId === 'string' && req.query.studentId.trim()) {
        const ok = await canAccessStudentRecord(db, auth, req.query.studentId.trim(), req, 'student portal query');
        if (!ok) {
          res.status(403).json({ error: 'Students may only access their own academic profile' });
          return;
        }
      }

      const student = await resolveStudentProfile(db, auth.schoolId, auth.userId);
      if (!student) {
        res.status(404).json({ error: 'Student profile is not linked to this account' });
        return;
      }

      const [timetableRes, attRes, asgRes, materialsRes, reportCardsRes, invoicesRes, loansRes, annRes] =
        await Promise.all([
          db.query(
            `SELECT t.*, sub.name AS subject_name, sub.code AS subject_code, ts.full_name AS teacher_name
             FROM timetable_slots t
             JOIN subjects sub ON sub.id = t.subject_id
             JOIN teachers_staff ts ON ts.id = t.teacher_id
             WHERE t.school_id = $1 AND t.section_id = $2
             ORDER BY CASE t.day_of_week WHEN 'MON' THEN 1 WHEN 'TUE' THEN 2 WHEN 'WED' THEN 3 WHEN 'THU' THEN 4 ELSE 5 END, t.period_number`,
            [auth.schoolId, student.section_id]
          ),
          db.query(
            `SELECT attendance_date, ethiopian_date, status, remarks
             FROM student_attendance_records
             WHERE student_id = $1 ORDER BY attendance_date DESC LIMIT 20`,
            [student.id]
          ),
          db.query(
            `SELECT a.*, sub.name AS subject_name, ts.full_name AS teacher_name,
                    subm.status AS my_submission_status, subm.score AS my_score, subm.feedback AS my_feedback,
                    subm.submitted_at AS my_submitted_at
             FROM assignments a
             JOIN subjects sub ON sub.id = a.subject_id
             JOIN teachers_staff ts ON ts.id = a.teacher_id
             LEFT JOIN assignment_submissions subm ON subm.assignment_id = a.id AND subm.student_id = $3
             WHERE a.school_id = $1 AND a.section_id = $2 AND a.status = 'PUBLISHED'
             ORDER BY a.due_date DESC`,
            [auth.schoolId, student.section_id, student.id]
          ),
          db.query(
            `SELECT lm.*, sub.name AS subject_name, ts.full_name AS teacher_name
             FROM learning_materials lm
             JOIN subjects sub ON sub.id = lm.subject_id
             JOIN teachers_staff ts ON ts.id = lm.teacher_id
             WHERE lm.school_id = $1 AND lm.grade_id = $2
             ORDER BY lm.created_at DESC LIMIT 20`,
            [auth.schoolId, student.grade_id]
          ),
          db.query(
            `SELECT * FROM report_cards WHERE student_id = $1 AND status = 'PUBLISHED' ORDER BY published_at DESC`,
            [student.id]
          ),
          db.query(
            `SELECT inv.*, fs.title AS fee_title,
                    (SELECT fp.id FROM fee_payments fp WHERE fp.invoice_id = inv.id AND fp.status = 'CONFIRMED' ORDER BY fp.paid_at DESC LIMIT 1) AS latest_receipt_payment_id
             FROM student_fee_invoices inv
             LEFT JOIN fee_structures fs ON fs.id = inv.fee_structure_id
             WHERE inv.student_id = $1 ORDER BY inv.created_at DESC`,
            [student.id]
          ),
          db.query(
            `SELECT ll.*, lb.title AS book_title, lb.author, lb.isbn
             FROM library_loans ll
             JOIN library_books lb ON lb.id = ll.book_id
             WHERE ll.student_id = $1 ORDER BY ll.borrowed_at DESC`,
            [student.id]
          ),
          db.query(
            `SELECT a.id, a.title, a.body, a.audience, a.priority, a.published_at,
                    (ar.id IS NOT NULL) AS confirmed_read
             FROM announcements a
             LEFT JOIN announcement_reads ar ON ar.announcement_id = a.id AND ar.user_id = $2
             WHERE a.school_id = $1 AND a.status = 'PUBLISHED' AND a.audience IN ('ALL_SCHOOL', 'STUDENTS')
             ORDER BY a.published_at DESC NULLS LAST LIMIT 10`,
            [auth.schoolId, auth.userId]
          ),
        ]);

      res.json({
        student,
        timetable: timetableRes.rows,
        attendance: attRes.rows,
        assignments: asgRes.rows,
        materials: materialsRes.rows,
        reportCards: reportCardsRes.rows,
        invoices: invoicesRes.rows,
        libraryLoans: loansRes.rows,
        announcements: annRes.rows,
      });
    } catch (err) {
      next(err);
    }
  });

  // ----------------- PARENT / GUARDIAN MULTI-CHILD PORTAL -----------------
  router.get('/parent', requirePermission('portal.parent.view'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const auth = req.auth!;
      const children = await resolveParentChildren(db, auth.schoolId, auth.userId);
      if (children.length === 0) {
        res.json({ children: [], selectedChild: null });
        return;
      }

      const requestedStudentId =
        typeof req.query.studentId === 'string' && req.query.studentId.trim()
          ? req.query.studentId.trim()
          : children[0]!.id;

      const allowed = await canAccessStudentRecord(db, auth, requestedStudentId, req, 'parent child portal');
      if (!allowed) {
        res.status(403).json({ error: 'Not authorized to inspect records for an unlinked child' });
        return;
      }

      const selectedChild = children.find((c) => c.id === requestedStudentId) ?? children[0]!;

      const [timetableRes, attRes, asgRes, reportCardsRes, invoicesRes, paymentsRes, annRes, teachersRes] =
        await Promise.all([
          db.query(
            `SELECT t.*, sub.name AS subject_name, ts.full_name AS teacher_name
             FROM timetable_slots t
             JOIN subjects sub ON sub.id = t.subject_id
             JOIN teachers_staff ts ON ts.id = t.teacher_id
             WHERE t.school_id = $1 AND t.section_id = $2
             ORDER BY CASE t.day_of_week WHEN 'MON' THEN 1 WHEN 'TUE' THEN 2 WHEN 'WED' THEN 3 WHEN 'THU' THEN 4 ELSE 5 END, t.period_number`,
            [auth.schoolId, selectedChild.section_id]
          ),
          db.query(
            `SELECT attendance_date, ethiopian_date, status, remarks
             FROM student_attendance_records WHERE student_id = $1 ORDER BY attendance_date DESC LIMIT 20`,
            [selectedChild.id]
          ),
          db.query(
            `SELECT a.id, a.title, a.due_date, a.max_points, sub.name AS subject_name,
                    subm.status AS submission_status, subm.score
             FROM assignments a
             JOIN subjects sub ON sub.id = a.subject_id
             LEFT JOIN assignment_submissions subm ON subm.assignment_id = a.id AND subm.student_id = $3
             WHERE a.school_id = $1 AND a.section_id = $2 AND a.status = 'PUBLISHED'
             ORDER BY a.due_date DESC`,
            [auth.schoolId, selectedChild.section_id, selectedChild.id]
          ),
          db.query(
            `SELECT * FROM report_cards WHERE student_id = $1 AND status = 'PUBLISHED' ORDER BY published_at DESC`,
            [selectedChild.id]
          ),
          db.query(
            `SELECT inv.*, fs.title AS fee_title
             FROM student_fee_invoices inv
             LEFT JOIN fee_structures fs ON fs.id = inv.fee_structure_id
             WHERE inv.student_id = $1 ORDER BY inv.created_at DESC`,
            [selectedChild.id]
          ),
          db.query(
            `SELECT fp.*, inv.invoice_number
             FROM fee_payments fp
             JOIN student_fee_invoices inv ON inv.id = fp.invoice_id
             WHERE fp.student_id = $1 ORDER BY fp.paid_at DESC`,
            [selectedChild.id]
          ),
          db.query(
            `SELECT a.id, a.title, a.body, a.audience, a.priority, a.published_at,
                    (ar.id IS NOT NULL) AS confirmed_read
             FROM announcements a
             LEFT JOIN announcement_reads ar ON ar.announcement_id = a.id AND ar.user_id = $2
             WHERE a.school_id = $1 AND a.status = 'PUBLISHED' AND a.audience IN ('ALL_SCHOOL', 'PARENTS')
             ORDER BY a.published_at DESC NULLS LAST LIMIT 10`,
            [auth.schoolId, auth.userId]
          ),
          db.query(
            `SELECT DISTINCT u.id AS user_id, ts.full_name, sub.name AS subject_name
             FROM teacher_subject_assignments tsa
             JOIN teachers_staff ts ON ts.id = tsa.teacher_id
             JOIN users u ON u.id = ts.user_id
             JOIN subjects sub ON sub.id = tsa.subject_id
             WHERE tsa.section_id = $1`,
            [selectedChild.section_id]
          ),
        ]);

      res.json({
        children,
        selectedChild,
        timetable: timetableRes.rows,
        attendance: attRes.rows,
        assignments: asgRes.rows,
        reportCards: reportCardsRes.rows,
        invoices: invoicesRes.rows,
        payments: paymentsRes.rows,
        announcements: annRes.rows,
        childTeachers: teachersRes.rows,
      });
    } catch (err) {
      next(err);
    }
  });

  // ----------------- ANNOUNCEMENT READ RECEIPTS -----------------
  router.post('/announcements/:id/confirm-read', async (req, res, next) => {
    try {
      const db = await dbProvider();
      await db.query(
        `INSERT INTO announcement_reads (announcement_id, user_id) VALUES ($1, $2)
         ON CONFLICT (announcement_id, user_id) DO NOTHING`,
        [req.params.id, req.auth!.userId]
      );
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // ----------------- SCOPED TEACHER <-> PARENT / STAFF MESSAGING -----------------
  router.get('/messages', requirePermission('messaging.use'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const auth = req.auth!;
      const rows = await db.query(
        `SELECT dm.*,
                su.full_name AS sender_name, sr.code AS sender_role,
                ru.full_name AS recipient_name, rr.code AS recipient_role,
                st.full_name AS student_name, st.student_code
         FROM direct_messages dm
         JOIN users su ON su.id = dm.sender_user_id
         JOIN roles sr ON sr.id = su.role_id
         JOIN users ru ON ru.id = dm.recipient_user_id
         JOIN roles rr ON rr.id = ru.role_id
         LEFT JOIN students st ON st.id = dm.related_student_id
         WHERE dm.school_id = $1 AND (dm.sender_user_id = $2 OR dm.recipient_user_id = $2)
         ORDER BY dm.created_at DESC LIMIT 80`,
        [auth.schoolId, auth.userId]
      );

      // Build safe allowed contact list based on role responsibilities
      let contacts: Array<{ user_id: string; full_name: string; role_code: string; context: string }> = [];
      if (auth.roleCode === 'PARENT') {
        const resC = await db.query<{ user_id: string; full_name: string; role_code: string; context: string }>(
          `SELECT DISTINCT u.id AS user_id, u.full_name, r.code AS role_code, 'Child Subject Teacher' AS context
           FROM guardian_student_links gl
           JOIN students st ON st.id = gl.student_id
           JOIN sections sec ON sec.id = st.section_id
           JOIN teachers_staff ts ON ts.school_id = sec.school_id
             AND (
               sec.homeroom_teacher_id = ts.id
               OR EXISTS (
                 SELECT 1 FROM teacher_subject_assignments tsa
                 WHERE tsa.section_id = sec.id AND tsa.teacher_id = ts.id
               )
             )
           JOIN users u ON u.id = ts.user_id
           JOIN roles r ON r.id = u.role_id
           WHERE gl.guardian_user_id = $1 AND u.school_id = $2 AND u.account_status = 'ACTIVE'
           UNION
           SELECT u.id AS user_id, u.full_name, r.code AS role_code, r.name AS context
           FROM users u JOIN roles r ON r.id = u.role_id
           WHERE u.school_id = $2 AND u.account_status = 'ACTIVE'
             AND r.code IN ('DIRECTOR', 'VICE_DIRECTOR', 'REGISTRAR', 'FINANCE_OFFICER', 'COUNSELOR', 'ATTENDANCE_OFFICER')`,
          [auth.userId, auth.schoolId]
        );
        contacts = resC.rows;
      } else if (auth.roleCode === 'STUDENT') {
        const stu = await resolveStudentProfile(db, auth.schoolId, auth.userId);
        const resC = await db.query<{ user_id: string; full_name: string; role_code: string; context: string }>(
          `SELECT DISTINCT u.id AS user_id, u.full_name, r.code AS role_code, 'Section Teacher' AS context
           FROM sections sec
           JOIN teachers_staff ts ON ts.school_id = sec.school_id
             AND (
               sec.homeroom_teacher_id = ts.id
               OR EXISTS (
                 SELECT 1 FROM teacher_subject_assignments tsa
                 WHERE tsa.section_id = sec.id AND tsa.teacher_id = ts.id
               )
             )
           JOIN users u ON u.id = ts.user_id
           JOIN roles r ON r.id = u.role_id
           WHERE sec.school_id = $1 AND sec.id = $2 AND u.account_status = 'ACTIVE'
           UNION
           SELECT u.id AS user_id, u.full_name, r.code AS role_code, r.name AS context
           FROM users u JOIN roles r ON r.id = u.role_id
           WHERE u.school_id = $1 AND u.id <> $3 AND u.account_status = 'ACTIVE'
             AND r.code IN ('DIRECTOR', 'VICE_DIRECTOR', 'ACADEMIC_AFFAIRS', 'REGISTRAR', 'COUNSELOR', 'NURSE', 'DISCIPLINE_OFFICER', 'LIBRARIAN')`,
          [auth.schoolId, stu?.section_id ?? '00000000-0000-0000-0000-000000000000', auth.userId]
        );
        contacts = resC.rows;
      } else if (auth.roleCode === 'TEACHER') {
        const tch = await resolveTeacherProfile(db, auth.schoolId, auth.userId);
        const tchId = tch?.id ?? '00000000-0000-0000-0000-000000000000';
        const resC = await db.query<{ user_id: string; full_name: string; role_code: string; context: string }>(
          `SELECT DISTINCT u.id AS user_id, u.full_name, r.code AS role_code, 'Guardian of ' || st.full_name AS context
           FROM sections sec
           LEFT JOIN teacher_subject_assignments tsa ON tsa.section_id = sec.id AND tsa.teacher_id = $1
           JOIN students st ON st.section_id = sec.id
           JOIN guardian_student_links gl ON gl.student_id = st.id
           JOIN users u ON u.id = gl.guardian_user_id
           JOIN roles r ON r.id = u.role_id
           WHERE sec.school_id = $2 AND u.account_status = 'ACTIVE' AND (tsa.id IS NOT NULL OR sec.homeroom_teacher_id = $1)
           UNION
           SELECT DISTINCT u.id AS user_id, u.full_name, r.code AS role_code, 'Student (' || sec.name || ')' AS context
           FROM sections sec
           LEFT JOIN teacher_subject_assignments tsa ON tsa.section_id = sec.id AND tsa.teacher_id = $1
           JOIN students st ON st.section_id = sec.id
           JOIN users u ON u.id = st.user_id
           JOIN roles r ON r.id = u.role_id
           WHERE sec.school_id = $2 AND u.account_status = 'ACTIVE' AND (tsa.id IS NOT NULL OR sec.homeroom_teacher_id = $1)
           UNION
           SELECT u.id AS user_id, u.full_name, r.code AS role_code, r.name AS context
           FROM users u JOIN roles r ON r.id = u.role_id
           WHERE u.school_id = $2 AND u.id <> $3 AND u.account_status = 'ACTIVE'
             AND r.code IN ('DIRECTOR', 'VICE_DIRECTOR', 'ACADEMIC_AFFAIRS', 'DEPARTMENT_HEAD', 'GRADE_HEAD', 'REGISTRAR', 'HR_MANAGER', 'COUNSELOR', 'DISCIPLINE_OFFICER', 'ATTENDANCE_OFFICER', 'EXAM_COORDINATOR', 'ICT_COORDINATOR', 'LIBRARIAN')`,
          [tchId, auth.schoolId, auth.userId]
        );
        contacts = resC.rows;
      } else if (auth.roleCode === 'DIRECTOR' || auth.roleCode === 'VICE_DIRECTOR') {
        const resC = await db.query<{ user_id: string; full_name: string; role_code: string; context: string }>(
          `SELECT u.id AS user_id, u.full_name, r.code AS role_code, r.name AS context
           FROM users u JOIN roles r ON r.id = u.role_id
           WHERE u.school_id = $1 AND u.id <> $2 AND u.account_status = 'ACTIVE'
             AND r.code <> 'AUDITOR'
           ORDER BY r.code, u.full_name
           LIMIT 100`,
          [auth.schoolId, auth.userId]
        );
        contacts = resC.rows;
      } else {
        const allowedTargets = STUDENT_FACING_ROLES.has(auth.roleCode)
          ? `r.code IN ('DIRECTOR', 'VICE_DIRECTOR', 'ACADEMIC_AFFAIRS', 'DEPARTMENT_HEAD', 'GRADE_HEAD', 'REGISTRAR', 'TEACHER', 'COUNSELOR', 'NURSE', 'DISCIPLINE_OFFICER', 'ATTENDANCE_OFFICER', 'EXAM_COORDINATOR', 'FINANCE_OFFICER', 'HR_MANAGER', 'PARENT', 'STUDENT')`
          : `r.code IN ('DIRECTOR', 'VICE_DIRECTOR', 'ACADEMIC_AFFAIRS', 'DEPARTMENT_HEAD', 'REGISTRAR', 'HR_MANAGER', 'FINANCE_OFFICER', 'ICT_COORDINATOR', 'PROCUREMENT_OFFICER', 'FACILITY_SECURITY_OFFICER', 'SECURITY_OFFICER', 'SYSTEM_ADMIN', 'TEACHER')`;
        const resC = await db.query<{ user_id: string; full_name: string; role_code: string; context: string }>(
          `SELECT u.id AS user_id, u.full_name, r.code AS role_code, r.name AS context
           FROM users u JOIN roles r ON r.id = u.role_id
           WHERE u.school_id = $1 AND u.id <> $2 AND u.account_status = 'ACTIVE' AND ${allowedTargets}
           ORDER BY r.code, u.full_name
           LIMIT 80`,
          [auth.schoolId, auth.userId]
        );
        contacts = resC.rows;
      }

      res.json({ messages: rows.rows, contacts });
    } catch (err) {
      next(err);
    }
  });

  router.post('/messages', requirePermission('messaging.use'), async (req, res, next) => {
    try {
      const parsed = sendMessageSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid message payload', code: 'VALIDATION_ERROR' });
        return;
      }
      const db = await dbProvider();
      const auth = req.auth!;
      const d = parsed.data;
      const meta = getClientMeta(req);

      const recCheck = await db.query<{ id: string; role_code: string; account_status: string }>(
        `SELECT u.id, r.code AS role_code, u.account_status FROM users u JOIN roles r ON r.id = u.role_id
         WHERE u.id = $1 AND u.school_id = $2`,
        [d.recipientUserId, auth.schoolId]
      );
      const rec = recCheck.rows[0];
      if (!rec) {
        res.status(404).json({ error: 'Recipient user not found in school', code: 'NOT_FOUND' });
        return;
      }
      if (rec.account_status !== 'ACTIVE') {
        res.status(403).json({ error: 'Recipient account is inactive', code: 'ACCOUNT_INACTIVE' });
        return;
      }

      const boundary = await validateMessageBoundary(
        db,
        auth,
        d.recipientUserId,
        rec.role_code,
        d.relatedStudentId ?? null,
        req,
        false
      );
      if (!boundary.ok) {
        await appendAuditLog(db, {
          schoolId: auth.schoolId,
          actorId: auth.userId,
          actorUsername: auth.username,
          actorRole: auth.roleCode,
          action: 'DIRECT_MESSAGE_DENIED',
          resourceType: 'direct_messages',
          outcome: 'DENIED',
          classification: 'INTERNAL',
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          metadata: { reason: boundary.error, recipientUserId: d.recipientUserId, relatedStudentId: d.relatedStudentId ?? null },
        });
        await recordSecurityEvent(db, {
          schoolId: auth.schoolId,
          eventCode: 'MESSAGE_BOUNDARY_DENIED',
          category: 'AUTHZ',
          severity: 'MEDIUM',
          detectionSource: 'MESSAGING_ABAC_GUARD',
          actorUserId: auth.userId,
          actorUsername: auth.username,
          actorRole: auth.roleCode,
          targetResource: `user:${d.recipientUserId}`,
          sourceIp: meta.ipAddress,
          httpMethod: req.method,
          requestPath: req.originalUrl,
          httpStatus: boundary.status,
          userAgent: meta.userAgent,
          summary: boundary.error,
        });
        res.status(boundary.status).json({ error: boundary.error, code: boundary.code });
        return;
      }

      const ins = await db.query<{ id: string }>(
        `INSERT INTO direct_messages (
           school_id, sender_user_id, recipient_user_id, related_student_id, subject, body
         ) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [auth.schoolId, auth.userId, d.recipientUserId, d.relatedStudentId ?? null, d.subject, d.body]
      );
      await appendAuditLog(db, {
        schoolId: auth.schoolId,
        actorId: auth.userId,
        actorUsername: auth.username,
        actorRole: auth.roleCode,
        action: 'DIRECT_MESSAGE_SENT',
        resourceType: 'direct_messages',
        resourceId: ins.rows[0]!.id,
        outcome: 'SUCCESS',
        classification: 'INTERNAL',
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        metadata: { recipientUserId: d.recipientUserId, relatedStudentId: d.relatedStudentId ?? null },
      });
      res.status(201).json({ ok: true, id: ins.rows[0]!.id });
    } catch (err) {
      next(err);
    }
  });

  // ----------------- LIBRARY CATALOG & CIRCULATION -----------------
  router.get('/library/books', async (req, res, next) => {
    try {
      const db = await dbProvider();
      const rows = await db.query(
        `SELECT * FROM library_books WHERE school_id = $1 ORDER BY grade_level DESC NULLS LAST, title ASC`,
        [req.auth!.schoolId]
      );
      res.json({ books: rows.rows });
    } catch (err) {
      next(err);
    }
  });

  router.post('/library/books', requirePermission('library.manage'), async (req, res, next) => {
    try {
      const parsed = addBookSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid library book payload' });
        return;
      }
      const db = await dbProvider();
      const d = parsed.data;
      const ins = await db.query<{ id: string }>(
        `INSERT INTO library_books (
           school_id, isbn, title, author, category, grade_level, total_copies, available_copies, shelf_code
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $7, $8)
         ON CONFLICT (school_id, isbn)
         DO UPDATE SET total_copies = library_books.total_copies + EXCLUDED.total_copies,
                       available_copies = library_books.available_copies + EXCLUDED.available_copies
         RETURNING id`,
        [req.auth!.schoolId, d.isbn, d.title, d.author, d.category, d.gradeLevel ?? null, d.totalCopies, d.shelfCode]
      );
      res.status(201).json({ ok: true, id: ins.rows[0]!.id });
    } catch (err) {
      next(err);
    }
  });

  router.get('/library/loans', async (req, res, next) => {
    try {
      const db = await dbProvider();
      const auth = req.auth!;
      const params: unknown[] = [auth.schoolId];
      let filter = '';
      if (auth.roleCode === 'STUDENT') {
        const stu = await resolveStudentProfile(db, auth.schoolId, auth.userId);
        if (!stu) {
          res.json({ loans: [] });
          return;
        }
        params.push(stu.id);
        filter = ` AND ll.student_id = $2`;
      } else if (!auth.permissions.has('library.manage')) {
        res.status(403).json({ error: 'Not authorized to list all library loans' });
        return;
      }

      const rows = await db.query(
        `SELECT ll.*, lb.title AS book_title, lb.isbn, s.student_code, s.full_name AS student_name
         FROM library_loans ll
         JOIN library_books lb ON lb.id = ll.book_id
         JOIN students s ON s.id = ll.student_id
         WHERE ll.school_id = $1${filter}
         ORDER BY ll.borrowed_at DESC LIMIT 80`,
        params
      );
      res.json({ loans: rows.rows });
    } catch (err) {
      next(err);
    }
  });

  router.post('/library/loans/issue', requirePermission('library.manage'), async (req, res, next) => {
    try {
      const parsed = issueLoanSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid library issue request' });
        return;
      }
      const db = await dbProvider();
      const auth = req.auth!;
      const meta = getClientMeta(req);
      const { bookId, studentId, dueDate } = parsed.data;

      const bookRes = await db.query<{ id: string; title: string; available_copies: number }>(
        `SELECT id, title, available_copies FROM library_books WHERE id = $1 AND school_id = $2`,
        [bookId, auth.schoolId]
      );
      const book = bookRes.rows[0];
      if (!book) {
        res.status(404).json({ error: 'Book not found' });
        return;
      }
      if (book.available_copies <= 0) {
        res.status(409).json({ error: 'No copies currently available for circulation' });
        return;
      }

      const loanId = await db.withTransaction(async (tx) => {
        const upd = await tx.query(
          `UPDATE library_books SET available_copies = available_copies - 1
           WHERE id = $1 AND available_copies > 0 RETURNING id`,
          [book.id]
        );
        if (!upd.rows[0]) throw new Error('Book copy conflict');
        const ins = await tx.query<{ id: string }>(
          `INSERT INTO library_loans (school_id, book_id, student_id, due_date, status, issued_by)
           VALUES ($1, $2, $3, $4, 'BORROWED', $5) RETURNING id`,
          [auth.schoolId, book.id, studentId, dueDate, auth.userId]
        );
        return ins.rows[0]!.id;
      });

      await appendAuditLog(db, {
        schoolId: auth.schoolId,
        actorId: auth.userId,
        actorUsername: auth.username,
        actorRole: auth.roleCode,
        action: 'LIBRARY_BOOK_ISSUED',
        resourceType: 'library_loans',
        resourceId: loanId,
        outcome: 'SUCCESS',
        classification: 'INTERNAL',
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        metadata: { bookTitle: book.title, studentId, dueDate },
      });

      res.status(201).json({ ok: true, id: loanId });
    } catch (err) {
      next(err);
    }
  });

  router.post('/library/loans/:id/return', requirePermission('library.manage'), async (req, res, next) => {
    try {
      const parsed = returnLoanSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid return payload' });
        return;
      }
      const db = await dbProvider();
      const auth = req.auth!;
      const loanRes = await db.query<{
        id: string;
        book_id: string;
        student_id: string;
        status: string;
        book_title: string;
      }>(
        `SELECT ll.id, ll.book_id, ll.student_id, ll.status, lb.title AS book_title
         FROM library_loans ll JOIN library_books lb ON lb.id = ll.book_id
         WHERE ll.id = $1 AND ll.school_id = $2`,
        [req.params.id, auth.schoolId]
      );
      const loan = loanRes.rows[0];
      if (!loan) {
        res.status(404).json({ error: 'Library loan not found' });
        return;
      }
      if (loan.status === 'RETURNED') {
        res.status(409).json({ error: 'Book has already been returned' });
        return;
      }

      const fine = parsed.data.fineEtb;
      await db.withTransaction(async (tx) => {
        await tx.query(
          `UPDATE library_loans SET status = 'RETURNED', returned_at = CURRENT_DATE, fine_etb = $1 WHERE id = $2`,
          [fine, loan.id]
        );
        await tx.query(
          `UPDATE library_books SET available_copies = LEAST(total_copies, available_copies + 1) WHERE id = $1`,
          [loan.book_id]
        );
        // Auto-sync late/damage fine to Student Fee Invoice (MyEdu benchmark)
        if (fine > 0) {
          const fineStruct = await tx.query<{ id: string }>(
            `SELECT id FROM fee_structures WHERE school_id = $1 AND fee_category = 'LIBRARY_FINE' LIMIT 1`,
            [auth.schoolId]
          );
          const due = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
          await tx.query(
            `INSERT INTO student_fee_invoices (
               school_id, invoice_number, student_id, fee_structure_id, academic_year,
               term_label, gross_amount_etb, discount_etb, paid_amount_etb,
               due_date, ethiopian_due_date, status, created_by
             ) VALUES ($1, $2, $3, $4, '2018 E.C.', 'Library Fine', $5, 0, 0, $6, $7, 'UNPAID', $8)`,
            [
              auth.schoolId,
              `INV-LIB-${Date.now().toString().slice(-6)}`,
              loan.student_id,
              fineStruct.rows[0]?.id ?? null,
              fine,
              due,
              gregorianToEthiopian(due).formatted,
              auth.userId,
            ]
          );
        }
      });

      res.json({ ok: true, fineInvoicedEtb: fine });
    } catch (err) {
      next(err);
    }
  });

  /**
   * POST /portals/messages/reply
   * Reply to an existing message thread. Resolves the root thread, validates school,
   * participant ownership, student/class/portal boundaries, and audits both allowed
   * replies and denied access probes.
   */
  router.post('/messages/reply', requirePermission('messaging.use'), async (req, res, next) => {
    try {
      const replySchema = z.object({
        parentMessageId: z.string().uuid(),
        body: z.string().trim().min(2).max(2000),
      });
      const parsed = replySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Provide parentMessageId (UUID) and body.', code: 'VALIDATION_ERROR' });
        return;
      }
      const db = await dbProvider();
      const auth = req.auth!;
      const meta = getClientMeta(req);

      const resolved = await resolveThreadRoot(db, auth.schoolId, parsed.data.parentMessageId);
      if (!resolved) {
        res.status(404).json({ error: 'Parent message not found.', code: 'NOT_FOUND' });
        return;
      }
      const { requested: parent, root } = resolved;

      const isParticipantOnTarget =
        parent.sender_user_id === auth.userId || parent.recipient_user_id === auth.userId;
      const isParticipantOnRoot =
        root.sender_user_id === auth.userId || root.recipient_user_id === auth.userId;

      if (!isParticipantOnTarget || !isParticipantOnRoot) {
        await appendAuditLog(db, {
          schoolId: auth.schoolId,
          actorId: auth.userId,
          actorUsername: auth.username,
          actorRole: auth.roleCode,
          action: 'MESSAGE_REPLY_DENIED',
          resourceType: 'direct_messages',
          resourceId: root.id,
          outcome: 'DENIED',
          classification: 'INTERNAL',
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          metadata: { parentMessageId: parent.id, rootId: root.id, reason: 'Non-participant thread reply attempt' },
        });
        await recordSecurityEvent(db, {
          schoolId: auth.schoolId,
          eventCode: 'IDOR_MESSAGE_THREAD_PROBE',
          category: 'AUTHZ',
          severity: 'HIGH',
          detectionSource: 'MESSAGING_THREAD_GUARD',
          actorUserId: auth.userId,
          actorUsername: auth.username,
          actorRole: auth.roleCode,
          targetResource: `direct_messages:${root.id}`,
          sourceIp: meta.ipAddress,
          httpMethod: req.method,
          requestPath: req.originalUrl,
          httpStatus: 403,
          userAgent: meta.userAgent,
          summary: `Non-participant ${auth.username} (${auth.roleCode}) attempted to reply to thread ${root.id}.`,
        });
        res.status(403).json({
          error: 'You are not a participant in this conversation thread.',
          code: 'THREAD_ACCESS_FORBIDDEN',
        });
        return;
      }

      // The reply's recipient is whichever participant is not the sender
      const replyRecipientId =
        parent.sender_user_id === auth.userId
          ? parent.recipient_user_id
          : parent.sender_user_id;

      const recRes = await db.query<{ id: string; role_code: string; account_status: string }>(
        `SELECT u.id, r.code AS role_code, u.account_status
         FROM users u JOIN roles r ON r.id = u.role_id
         WHERE u.id = $1 AND u.school_id = $2`,
        [replyRecipientId, auth.schoolId]
      );
      const rec = recRes.rows[0];
      if (!rec || rec.account_status !== 'ACTIVE') {
        res.status(404).json({ error: 'Conversation recipient is no longer active in this school.', code: 'NOT_FOUND' });
        return;
      }

      const boundary = await validateMessageBoundary(
        db,
        auth,
        replyRecipientId,
        rec.role_code,
        root.related_student_id ?? parent.related_student_id,
        req,
        true
      );
      if (!boundary.ok) {
        res.status(boundary.status).json({ error: boundary.error, code: boundary.code });
        return;
      }

      const normalizedSubject = root.subject.startsWith('Re: ') ? root.subject : `Re: ${root.subject}`;

      const ins = await db.query<{ id: string }>(
        `INSERT INTO direct_messages
           (school_id, sender_user_id, recipient_user_id, related_student_id,
            subject, body, parent_message_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [
          auth.schoolId,
          auth.userId,
          replyRecipientId,
          root.related_student_id ?? parent.related_student_id,
          normalizedSubject,
          parsed.data.body,
          root.id,
        ]
      );

      await db.query(
        `WITH RECURSIVE thread_tree AS (
           SELECT id, 0 AS depth FROM direct_messages WHERE id = $2 AND school_id = $1
           UNION ALL
           SELECT child.id, tt.depth + 1
           FROM direct_messages child
           JOIN thread_tree tt ON child.parent_message_id = tt.id
           WHERE child.school_id = $1 AND tt.depth < 50
         )
         UPDATE direct_messages SET read_at = NOW()
         WHERE id IN (SELECT id FROM thread_tree)
           AND school_id = $1 AND recipient_user_id = $3 AND read_at IS NULL`,
        [auth.schoolId, root.id, auth.userId]
      );

      await appendAuditLog(db, {
        schoolId: auth.schoolId,
        actorId: auth.userId,
        actorUsername: auth.username,
        actorRole: auth.roleCode,
        action: 'MESSAGE_REPLY_SENT',
        resourceType: 'direct_messages',
        resourceId: ins.rows[0]!.id,
        outcome: 'SUCCESS',
        classification: 'INTERNAL',
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        metadata: { rootId: root.id, replyRecipientId },
      });

      res.status(201).json({ ok: true, id: ins.rows[0]!.id, rootId: root.id });
    } catch (err) {
      next(err);
    }
  });

  /**
   * GET /portals/messages/:id/thread
   * Returns all messages in a thread (the root message + nested replies),
   * ordered oldest-first. Enforces school, participant, student/class boundaries
   * and logs both authorized reads and denied IDOR probes.
   */
  router.get('/messages/:id/thread', requirePermission('messaging.use'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const auth = req.auth!;
      const meta = getClientMeta(req);
      const messageId = String(req.params.id ?? '');
      if (!z.string().uuid().safeParse(messageId).success) {
        res.status(400).json({ error: 'Valid message ID required.', code: 'VALIDATION_ERROR' });
        return;
      }

      const resolved = await resolveThreadRoot(db, auth.schoolId, messageId);
      if (!resolved) {
        res.status(404).json({ error: 'Message not found.', code: 'NOT_FOUND' });
        return;
      }
      const { requested: msg, root } = resolved;

      const isParticipantOnRoot =
        root.sender_user_id === auth.userId || root.recipient_user_id === auth.userId;
      const isParticipantOnRequested =
        msg.sender_user_id === auth.userId || msg.recipient_user_id === auth.userId;

      if (!isParticipantOnRoot || !isParticipantOnRequested) {
        await appendAuditLog(db, {
          schoolId: auth.schoolId,
          actorId: auth.userId,
          actorUsername: auth.username,
          actorRole: auth.roleCode,
          action: 'MESSAGE_THREAD_ACCESS_DENIED',
          resourceType: 'direct_messages',
          resourceId: root.id,
          outcome: 'DENIED',
          classification: 'INTERNAL',
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          metadata: { requestedId: messageId, rootId: root.id, reason: 'Non-participant thread view attempt' },
        });
        await recordSecurityEvent(db, {
          schoolId: auth.schoolId,
          eventCode: 'IDOR_MESSAGE_THREAD_PROBE',
          category: 'AUTHZ',
          severity: 'HIGH',
          detectionSource: 'MESSAGING_THREAD_GUARD',
          actorUserId: auth.userId,
          actorUsername: auth.username,
          actorRole: auth.roleCode,
          targetResource: `direct_messages:${root.id}`,
          sourceIp: meta.ipAddress,
          httpMethod: req.method,
          requestPath: req.originalUrl,
          httpStatus: 403,
          userAgent: meta.userAgent,
          summary: `Non-participant ${auth.username} (${auth.roleCode}) attempted to open message thread ${root.id}.`,
        });
        res.status(403).json({
          error: 'You are not a participant in this conversation thread.',
          code: 'THREAD_ACCESS_FORBIDDEN',
        });
        return;
      }

      const linkedStudentId = root.related_student_id ?? msg.related_student_id;
      if (linkedStudentId) {
        const studentAllowed = await canAccessStudentRecord(db, auth, linkedStudentId, req, 'message thread');
        if (!studentAllowed) {
          res.status(403).json({
            error: 'Not authorized to access messages linked to this student record.',
            code: 'STUDENT_SCOPE_FORBIDDEN',
          });
          return;
        }
      }

      const threadRes = await db.query(
        `WITH RECURSIVE thread_tree AS (
           SELECT id, 0 AS depth FROM direct_messages WHERE id = $2 AND school_id = $1
           UNION ALL
           SELECT child.id, tt.depth + 1
           FROM direct_messages child
           JOIN thread_tree tt ON child.parent_message_id = tt.id
           WHERE child.school_id = $1 AND tt.depth < 50
         )
         SELECT dm.id, dm.subject, dm.body, dm.created_at, dm.read_at, dm.parent_message_id,
                su.id AS sender_id, su.full_name AS sender_name, sr.code AS sender_role
         FROM direct_messages dm
         JOIN thread_tree tt ON tt.id = dm.id
         JOIN users su ON su.id = dm.sender_user_id
         JOIN roles sr ON sr.id = su.role_id
         WHERE dm.school_id = $1
         ORDER BY dm.created_at ASC`,
        [auth.schoolId, root.id]
      );

      // Mark unread messages in thread tree addressed to current user as read
      await db.query(
        `WITH RECURSIVE thread_tree AS (
           SELECT id, 0 AS depth FROM direct_messages WHERE id = $2 AND school_id = $1
           UNION ALL
           SELECT child.id, tt.depth + 1
           FROM direct_messages child
           JOIN thread_tree tt ON child.parent_message_id = tt.id
           WHERE child.school_id = $1 AND tt.depth < 50
         )
         UPDATE direct_messages SET read_at = NOW()
         WHERE id IN (SELECT id FROM thread_tree)
           AND school_id = $1 AND recipient_user_id = $3 AND read_at IS NULL`,
        [auth.schoolId, root.id, auth.userId]
      );

      await appendAuditLog(db, {
        schoolId: auth.schoolId,
        actorId: auth.userId,
        actorUsername: auth.username,
        actorRole: auth.roleCode,
        action: 'MESSAGE_THREAD_OPENED',
        resourceType: 'direct_messages',
        resourceId: root.id,
        outcome: 'SUCCESS',
        classification: 'INTERNAL',
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        metadata: { requestedId: messageId, messageCount: threadRes.rows.length },
      });

      res.json({ thread: threadRes.rows, rootId: root.id });
    } catch (err) {
      next(err);
    }
  });

  /**
   * POST /portals/messages/:id/read
   * Mark a single message as read within school & participant scope.
   */
  router.post('/messages/:id/read', requirePermission('messaging.use'), async (req, res, next) => {
    try {
      const db = await dbProvider();
      const auth = req.auth!;
      const messageId = String(req.params.id ?? '');
      if (!z.string().uuid().safeParse(messageId).success) {
        res.status(400).json({ error: 'Valid message ID required.', code: 'VALIDATION_ERROR' });
        return;
      }
      const msgRes = await db.query<{ id: string; sender_user_id: string; recipient_user_id: string }>(
        `SELECT id, sender_user_id, recipient_user_id FROM direct_messages WHERE id = $1 AND school_id = $2`,
        [messageId, auth.schoolId]
      );
      const msg = msgRes.rows[0];
      if (!msg) {
        res.status(404).json({ error: 'Message not found.', code: 'NOT_FOUND' });
        return;
      }
      if (msg.recipient_user_id !== auth.userId && msg.sender_user_id !== auth.userId) {
        res.status(403).json({
          error: 'You are not a participant in this conversation thread.',
          code: 'THREAD_ACCESS_FORBIDDEN',
        });
        return;
      }
      await db.query(
        `UPDATE direct_messages SET read_at = NOW()
         WHERE id = $1 AND school_id = $2 AND recipient_user_id = $3 AND read_at IS NULL`,
        [messageId, auth.schoolId, auth.userId]
      );
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // ─────────────────────────────────────────────────────────────────────────
  // Security & Facilities Officer Portal
  // Required permission: portal.security_officer.view  OR  portal.facilities.view
  // ─────────────────────────────────────────────────────────────────────────
  router.get('/security', async (req, res, next) => {
    try {
      const auth = req.auth!;
      if (
        !auth.permissions.has('portal.security_officer.view') &&
        !auth.permissions.has('portal.facilities.view') &&
        !auth.permissions.has('system.settings.manage')
      ) {
        res.status(403).json({ error: 'Access denied' });
        return;
      }

      const db = await dbProvider();
      const { schoolId } = auth;

      // KPIs
      const today = new Date().toISOString().slice(0, 10);

      const [visitorsRes, incidentsRes, maintenanceRes, alertsRes, maintenanceData, eventsData] = await Promise.all([
        db.query<{ c: string }>(
          `SELECT COUNT(*)::text AS c FROM facility_visitor_logs
           WHERE school_id = $1 AND DATE(checked_in_at) = $2`,
          [schoolId, today]
        ),
        db.query<{ c: string }>(
          `SELECT COUNT(*)::text AS c FROM discipline_incidents
           WHERE school_id = $1`,
          [schoolId]
        ),
        db.query<{ c: string }>(
          `SELECT COUNT(*)::text AS c FROM facility_maintenance_tickets
           WHERE school_id = $1 AND status NOT IN ('RESOLVED')`,
          [schoolId]
        ),
        db.query<{ c: string }>(
          `SELECT COUNT(*)::text AS c FROM security_events
           WHERE school_id = $1 AND DATE(created_at) = $2`,
          [schoolId, today]
        ),
        db.query<{
          id: string;
          ticket_code: string;
          building_area: string;
          issue_summary: string;
          priority: string;
          status: string;
          created_at: string;
        }>(
          `SELECT id, ticket_code, building_area, issue_summary, priority, status, created_at
           FROM facility_maintenance_tickets
           WHERE school_id = $1
           ORDER BY created_at DESC
           LIMIT 15`,
          [schoolId]
        ),
        db.query<{
          id: string;
          event_code: string;
          category: string;
          severity: string;
          summary: string;
          created_at: string;
        }>(
          `SELECT id, event_code, category, severity, summary, created_at
           FROM security_events
           WHERE school_id = $1
           ORDER BY created_at DESC
           LIMIT 20`,
          [schoolId]
        ),
      ]);

      // Recent visitors (last 20 today)
      const visitorsData = await db.query<{
        id: string;
        visitor_name: string;
        purpose: string;
        checked_in_at: string;
        checked_out_at: string | null;
        host_staff_name: string;
      }>(
        `SELECT id, visitor_name, purpose, checked_in_at, checked_out_at,
                host_name AS host_staff_name
         FROM facility_visitor_logs
         WHERE school_id = $1 AND DATE(checked_in_at) = $2
         ORDER BY checked_in_at DESC
         LIMIT 20`,
        [schoolId, today]
      );

      // Open incidents
      const incidentsData = await db.query<{
        id: string;
        incident_type: string;
        description: string;
        reported_at: string;
        status: string;
        location: string;
      }>(
        `SELECT id, category AS incident_type, description, incident_date AS reported_at,
                'ACTIVE' AS status, 'Campus' AS location
         FROM discipline_incidents
         WHERE school_id = $1
         ORDER BY incident_date DESC
         LIMIT 10`,
        [schoolId]
      );

      // School info
      const schoolRes = await db.query<{
        name: string; current_academic_year: string; current_term: string;
      }>(
        `SELECT name, current_academic_year, current_term
         FROM schools WHERE id = $1`,
        [schoolId]
      );

      // Workflows
      const workflowsRes = await db.query(
        `SELECT id, title, status, created_at FROM inter_portal_workflows
         WHERE school_id = $1 AND recipient_user_id = $2 AND status = 'SUBMITTED'
         ORDER BY created_at DESC LIMIT 10`,
        [schoolId, auth.userId]
      );

      const { formatAddisAbabaTimestamp } = await import('../utils/ethiopianCalendar.js');
      const serverEth = formatAddisAbabaTimestamp(new Date()).ethiopian;

      res.json({
        school: schoolRes.rows[0] ?? { name: '', current_academic_year: '', current_term: '' },
        serverTime: { ethiopian: serverEth },
        kpis: {
          visitorLogsToday: Number(visitorsRes.rows[0]?.c ?? 0),
          openIncidents: Number(incidentsRes.rows[0]?.c ?? 0),
          pendingMaintenanceTickets: Number(maintenanceRes.rows[0]?.c ?? 0),
          securityAlertsToday: Number(alertsRes.rows[0]?.c ?? 0),
        },
        recentVisitors: visitorsData.rows,
        openIncidents: incidentsData.rows,
        maintenanceTickets: maintenanceData.rows,
        securityEvents: eventsData.rows,
        workflows: workflowsRes.rows,
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
