import type { Request } from 'express';
import { type DbClient } from '../db/connection.js';
import { getClientMeta } from '../middleware/authMiddleware.js';
import { type UserAuthContext } from './rbacAbac.js';
import { recordSecurityEvent } from '../services/socDetectionEngine.js';

export interface TeacherProfile {
  id: string;
  employee_code: string;
  full_name: string;
  department_id: string;
}

export interface StudentProfile {
  id: string;
  student_code: string;
  full_name: string;
  gender: string;
  grade_id: string;
  grade_name: string;
  section_id: string;
  section_name: string;
  enrollment_status: string;
  academic_year: string;
  attendance_rate: string;
  gpa_avg: string;
  sibling_discount_pct: string;
}

export async function resolveTeacherProfile(
  db: DbClient,
  schoolId: string,
  userId: string
): Promise<TeacherProfile | null> {
  const res = await db.query<TeacherProfile>(
    `SELECT id, employee_code, full_name, department_id
     FROM teachers_staff
     WHERE school_id = $1 AND user_id = $2
     LIMIT 1`,
    [schoolId, userId]
  );
  return res.rows[0] ?? null;
}

export async function resolveStudentProfile(
  db: DbClient,
  schoolId: string,
  userId: string
): Promise<StudentProfile | null> {
  const res = await db.query<StudentProfile>(
    `SELECT s.id, s.student_code, s.full_name, s.gender, s.grade_id, g.name AS grade_name,
            s.section_id, sec.name AS section_name, s.enrollment_status, s.academic_year,
            s.attendance_rate, s.gpa_avg, COALESCE(s.sibling_discount_pct, 0)::text AS sibling_discount_pct
     FROM students s
     JOIN grades g ON g.id = s.grade_id
     JOIN sections sec ON sec.id = s.section_id
     WHERE s.school_id = $1 AND s.user_id = $2
     LIMIT 1`,
    [schoolId, userId]
  );
  return res.rows[0] ?? null;
}

export async function resolveParentChildren(
  db: DbClient,
  schoolId: string,
  userId: string
): Promise<Array<StudentProfile & { relationship: string; can_pay_fees: boolean; can_view_grades: boolean }>> {
  const res = await db.query<
    StudentProfile & { relationship: string; can_pay_fees: boolean; can_view_grades: boolean }
  >(
    `SELECT s.id, s.student_code, s.full_name, s.gender, s.grade_id, g.name AS grade_name,
            s.section_id, sec.name AS section_name, s.enrollment_status, s.academic_year,
            s.attendance_rate, s.gpa_avg, COALESCE(s.sibling_discount_pct, 0)::text AS sibling_discount_pct,
            gl.relationship, gl.can_pay_fees, gl.can_view_grades
     FROM guardian_student_links gl
     JOIN students s ON s.id = gl.student_id
     JOIN grades g ON g.id = s.grade_id
     JOIN sections sec ON sec.id = s.section_id
     WHERE gl.school_id = $1 AND gl.guardian_user_id = $2
     ORDER BY g.level DESC, s.full_name ASC`,
    [schoolId, userId]
  );
  return res.rows;
}

async function emitIdorSocEvent(
  db: DbClient,
  req: Request,
  auth: UserAuthContext,
  eventCode: string,
  targetResource: string,
  summary: string
): Promise<void> {
  const meta = getClientMeta(req);
  await recordSecurityEvent(db, {
    schoolId: auth.schoolId,
    eventCode,
    category: 'AUTHZ',
    severity: 'HIGH',
    detectionSource: 'PORTAL_ABAC_GUARD',
    actorUserId: auth.userId,
    actorUsername: auth.username,
    actorRole: auth.roleCode,
    targetResource,
    sourceIp: meta.ipAddress,
    httpMethod: req.method,
    requestPath: req.originalUrl,
    httpStatus: 403,
    userAgent: meta.userAgent,
    correlationKey: `idor:${auth.userId}`,
    summary,
    ruleCodeHint: 'AUTHZ_IDOR',
  }).catch(() => undefined);
}

/**
 * Enforces object-level ABAC when accessing a single student's operational records.
 */
export async function canAccessStudentRecord(
  db: DbClient,
  auth: UserAuthContext,
  studentId: string,
  req: Request,
  actionLabel = 'student record'
): Promise<boolean> {
  const stuCheck = await db.query<{ id: string; user_id: string | null; section_id: string }>(
    `SELECT id, user_id, section_id FROM students WHERE id = $1 AND school_id = $2`,
    [studentId, auth.schoolId]
  );
  const stu = stuCheck.rows[0];
  if (!stu) return false;

  if (auth.roleCode === 'STUDENT') {
    if (stu.user_id === auth.userId) return true;
    await emitIdorSocEvent(
      db,
      req,
      auth,
      'IDOR_STUDENT_CROSS_ACCESS',
      `student:${studentId}`,
      `Student ${auth.username} attempted unauthorized access to ${actionLabel} of student ${studentId}`
    );
    return false;
  }

  if (auth.roleCode === 'PARENT') {
    const link = await db.query<{ id: string }>(
      `SELECT id FROM guardian_student_links
       WHERE school_id = $1 AND guardian_user_id = $2 AND student_id = $3`,
      [auth.schoolId, auth.userId, studentId]
    );
    if (link.rows[0]) return true;
    await emitIdorSocEvent(
      db,
      req,
      auth,
      'IDOR_PARENT_UNLINKED_CHILD',
      `student:${studentId}`,
      `Parent ${auth.username} attempted unauthorized access to ${actionLabel} of unlinked student ${studentId}`
    );
    return false;
  }

  if (auth.roleCode === 'TEACHER') {
    const teacher = await resolveTeacherProfile(db, auth.schoolId, auth.userId);
    if (!teacher) return false;
    const assigned = await db.query<{ ok: number }>(
      `SELECT 1 AS ok FROM teacher_subject_assignments
       WHERE school_id = $1 AND teacher_id = $2 AND section_id = $3
       UNION
       SELECT 1 AS ok FROM sections
       WHERE school_id = $1 AND id = $3 AND homeroom_teacher_id = $2
       LIMIT 1`,
      [auth.schoolId, teacher.id, stu.section_id]
    );
    if (assigned.rows[0]) return true;
    await emitIdorSocEvent(
      db,
      req,
      auth,
      'IDOR_TEACHER_UNASSIGNED_STUDENT',
      `student:${studentId}`,
      `Teacher ${auth.username} attempted unauthorized access to unassigned student ${studentId}`
    );
    return false;
  }

  // School-wide roles authorized to view non-confidential student operational records
  return [
    'DIRECTOR',
    'VICE_DIRECTOR',
    'REGISTRAR',
    'FINANCE_OFFICER',
    'CASHIER',
    'EXAM_COORDINATOR',
    'ATTENDANCE_OFFICER',
    'DISCIPLINE_OFFICER',
    'NURSE',
    'COUNSELOR',
    'GRADE_HEAD',
    'ACADEMIC_AFFAIRS',
  ].includes(auth.roleCode);
}

/**
 * Enforces ABAC scope when a teacher submits attendance, assignments, or gradebook marks
 * for a section (and optionally subject).
 */
export async function canTeacherManageClass(
  db: DbClient,
  auth: UserAuthContext,
  sectionId: string,
  subjectId: string | null,
  req: Request
): Promise<boolean> {
  if (['DIRECTOR', 'VICE_DIRECTOR', 'EXAM_COORDINATOR', 'REGISTRAR'].includes(auth.roleCode)) {
    return true;
  }
  if (auth.roleCode !== 'TEACHER') return false;

  const teacher = await resolveTeacherProfile(db, auth.schoolId, auth.userId);
  if (!teacher) return false;

  if (subjectId) {
    const check = await db.query<{ id: string }>(
      `SELECT id FROM teacher_subject_assignments
       WHERE school_id = $1 AND teacher_id = $2 AND section_id = $3 AND subject_id = $4
       LIMIT 1`,
      [auth.schoolId, teacher.id, sectionId, subjectId]
    );
    if (check.rows[0]) return true;
  } else {
    const check = await db.query<{ ok: number }>(
      `SELECT 1 AS ok FROM teacher_subject_assignments
       WHERE school_id = $1 AND teacher_id = $2 AND section_id = $3
       UNION
       SELECT 1 AS ok FROM sections
       WHERE school_id = $1 AND id = $3 AND homeroom_teacher_id = $2
       LIMIT 1`,
      [auth.schoolId, teacher.id, sectionId]
    );
    if (check.rows[0]) return true;
  }

  await emitIdorSocEvent(
    db,
    req,
    auth,
    'AUTHZ_TEACHER_UNASSIGNED_CLASS',
    `section:${sectionId}`,
    `Teacher ${auth.username} attempted to modify unassigned class section ${sectionId}`
  );
  return false;
}
