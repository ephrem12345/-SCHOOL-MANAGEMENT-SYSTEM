import { type DbClient } from './connection.js';
import { runSchoolModulesMigrations } from './schoolModulesSchema.js';
import { hashPassword } from '../security/passwordPolicy.js';
import { gregorianToEthiopian } from '../utils/ethiopianCalendar.js';
import {
  calculateEthiopianPayrollLine,
  computeMoeLetterGrade,
  ETHIOPIAN_PERIOD_TIMES,
  generateVerificationCode,
} from '../utils/schoolDomain.js';

const EXTRA_ROLES = [
  {
    code: 'STUDENT',
    name: 'Student',
    desc: 'Student portal for personal timetable, grades, attendance, assignments, fees, and library records',
    priv: false,
    limit: 0,
  },
  {
    code: 'PARENT',
    name: 'Parent / Guardian',
    desc: 'Family portal for multi-child academic progress, attendance alerts, fee payments, and teacher communication',
    priv: false,
    limit: 0,
  },
  {
    code: 'LIBRARIAN',
    name: 'Librarian',
    desc: 'Manages textbook catalog, book circulation, and overdue returns',
    priv: false,
    limit: 0,
  },
];

const EXTRA_PERMISSIONS = [
  { code: 'portal.registrar.view', cat: 'Portal', desc: 'Access Registrar Operations Portal', stepUp: false },
  { code: 'portal.teacher.view', cat: 'Portal', desc: 'Access Teacher Academic Portal', stepUp: false },
  { code: 'portal.finance.view', cat: 'Portal', desc: 'Access Finance & Payroll Portal', stepUp: false },
  { code: 'portal.student.view', cat: 'Portal', desc: 'Access Student Self-Service Portal', stepUp: false },
  { code: 'portal.parent.view', cat: 'Portal', desc: 'Access Parent & Guardian Family Portal', stepUp: false },

  { code: 'registrar.admissions.manage', cat: 'Registrar', desc: 'Review, admit, waitlist, or reject student applications', stepUp: false },
  { code: 'registrar.students.manage', cat: 'Registrar', desc: 'Create/edit student profiles, section placements, IDs, and certificates', stepUp: false },
  { code: 'registrar.promote', cat: 'Registrar', desc: 'Promote or graduate student cohorts across academic years', stepUp: false },

  { code: 'academics.timetable.view', cat: 'Academics', desc: 'View class and teacher timetables', stepUp: false },
  { code: 'academics.timetable.manage', cat: 'Academics', desc: 'Manage conflict-free section timetables and shifts', stepUp: false },
  { code: 'academics.attendance.mark', cat: 'Academics', desc: 'Mark and sync daily student attendance registers', stepUp: false },
  { code: 'academics.attendance.view_own', cat: 'Academics', desc: 'View own or linked child attendance history', stepUp: false },
  { code: 'academics.grades.manage', cat: 'Academics', desc: 'Create assessments and record student marks for assigned classes', stepUp: false },
  { code: 'academics.grades.verify', cat: 'Academics', desc: 'Verify gradebooks and publish official report cards', stepUp: false },
  { code: 'academics.report_cards.view', cat: 'Academics', desc: 'View published official report cards within ABAC scope', stepUp: false },
  { code: 'academics.assignments.manage', cat: 'Academics', desc: 'Create assignments, upload materials, and grade submissions', stepUp: false },
  { code: 'academics.assignments.submit', cat: 'Academics', desc: 'Submit homework/assignments as an enrolled student', stepUp: false },
  { code: 'academics.early_warning.manage', cat: 'Academics', desc: 'Track at-risk students and log intervention plans', stepUp: false },

  { code: 'finance.fees.manage', cat: 'Finance', desc: 'Manage ETB fee structures and generate student invoices', stepUp: false },
  { code: 'finance.payments.collect', cat: 'Finance', desc: 'Record payments, verify parent payment proofs, and issue receipts', stepUp: false },
  { code: 'finance.invoices.view_own', cat: 'Finance', desc: 'View own or linked child fee invoices and receipts', stepUp: false },
  { code: 'finance.payments.submit_proof', cat: 'Finance', desc: 'Submit payment proof or checkout reference for linked child invoices', stepUp: false },
  { code: 'finance.payroll.manage', cat: 'Finance', desc: 'Prepare Ethiopian staff payroll runs (Proclamation 1395/2025 + pension)', stepUp: false },

  { code: 'staff.leave.manage', cat: 'HR', desc: 'Manage and review staff leave requests', stepUp: false },
  { code: 'library.manage', cat: 'Campus', desc: 'Manage library book inventory, loans, returns, and overdue fines', stepUp: false },
  { code: 'library.borrow_view', cat: 'Campus', desc: 'View library catalog and personal borrowed books', stepUp: false },
  { code: 'messaging.use', cat: 'Communication', desc: 'Send and read scoped school-parent-teacher messages', stepUp: false },
];

const EXTRA_ROLE_GRANTS: Record<string, string[]> = {
  DIRECTOR: [
    'portal.registrar.view',
    'portal.finance.view',
    'registrar.admissions.manage',
    'registrar.students.manage',
    'registrar.promote',
    'academics.timetable.view',
    'academics.timetable.manage',
    'academics.attendance.mark',
    'academics.grades.verify',
    'academics.report_cards.view',
    'academics.early_warning.manage',
    'finance.fees.manage',
    'finance.payments.collect',
    'finance.payroll.manage',
    'staff.leave.manage',
    'library.manage',
    'library.borrow_view',
    'messaging.use',
  ],
  VICE_DIRECTOR: [
    'portal.registrar.view',
    'academics.timetable.view',
    'academics.timetable.manage',
    'academics.attendance.mark',
    'academics.grades.verify',
    'academics.report_cards.view',
    'academics.early_warning.manage',
    'staff.leave.manage',
    'library.manage',
    'library.borrow_view',
    'messaging.use',
    'announcements.publish',
  ],
  REGISTRAR: [
    'portal.registrar.view',
    'student_records.view_authorized',
    'grades_sections.view',
    'attendance_reports.view',
    'registrar.admissions.manage',
    'registrar.students.manage',
    'registrar.promote',
    'academics.timetable.view',
    'academics.timetable.manage',
    'academics.attendance.mark',
    'academics.report_cards.view',
    'library.manage',
    'library.borrow_view',
    'messaging.use',
    'school_profile.view',
  ],
  TEACHER: [
    'portal.teacher.view',
    'academics.timetable.view',
    'academics.attendance.mark',
    'academics.grades.manage',
    'academics.assignments.manage',
    'academics.early_warning.manage',
    'academics.report_cards.view',
    'library.borrow_view',
    'messaging.use',
    'school_profile.view',
  ],
  FINANCE_OFFICER: [
    'portal.finance.view',
    'finance_reports.view',
    'student_records.view_authorized',
    'staff_records.view_authorized',
    'teacher_records.view_authorized',
    'finance.fees.manage',
    'finance.payments.collect',
    'finance.payroll.manage',
    'messaging.use',
    'school_profile.view',
  ],
  EXAM_COORDINATOR: [
    'academic_reports.view',
    'examination_reports.view',
    'academics.timetable.view',
    'academics.grades.verify',
    'academics.report_cards.view',
    'academics.assignments.manage',
    'academics.early_warning.manage',
    'messaging.use',
    'school_profile.view',
  ],
  HR_MANAGER: [
    'staff_records.view_authorized',
    'teacher_records.view_authorized',
    'staff_leave.approve_authorized',
    'staff.leave.manage',
    'finance.payroll.manage',
    'messaging.use',
    'school_profile.view',
  ],
  LIBRARIAN: ['library.manage', 'library.borrow_view', 'messaging.use', 'school_profile.view'],
  STUDENT: [
    'portal.student.view',
    'academics.timetable.view',
    'academics.attendance.view_own',
    'academics.assignments.submit',
    'academics.report_cards.view',
    'finance.invoices.view_own',
    'library.borrow_view',
    'messaging.use',
    'school_profile.view',
  ],
  PARENT: [
    'portal.parent.view',
    'academics.timetable.view',
    'academics.attendance.view_own',
    'academics.report_cards.view',
    'finance.invoices.view_own',
    'finance.payments.submit_proof',
    'messaging.use',
    'school_profile.view',
  ],
};

export async function ensureSchoolModulesSeedData(db: DbClient, schoolId: string): Promise<void> {
  await runSchoolModulesMigrations(db);

  // 1. Roles & Permissions
  for (const r of EXTRA_ROLES) {
    await db.query(
      `INSERT INTO roles (code, name, description, is_privileged, max_approval_limit_etb)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (code) DO NOTHING`,
      [r.code, r.name, r.desc, r.priv, r.limit]
    );
  }

  for (const p of EXTRA_PERMISSIONS) {
    await db.query(
      `INSERT INTO permissions (code, category, description, requires_step_up)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (code) DO NOTHING`,
      [p.code, p.cat, p.desc, Boolean(p.stepUp)]
    );
  }

  const rolesRes = await db.query<{ id: string; code: string }>(`SELECT id, code FROM roles`);
  const roleMap = new Map(rolesRes.rows.map((r) => [r.code, r.id]));

  const permsRes = await db.query<{ id: string; code: string }>(`SELECT id, code FROM permissions`);
  const permMap = new Map(permsRes.rows.map((p) => [p.code, p.id]));

  for (const [roleCode, permCodes] of Object.entries(EXTRA_ROLE_GRANTS)) {
    const roleId = roleMap.get(roleCode);
    if (!roleId) continue;
    for (const permCode of permCodes) {
      const permId = permMap.get(permCode);
      if (!permId) continue;
      await db.query(
        `INSERT INTO role_permissions (role_id, permission_id, max_classification)
         VALUES ($1, $2, $3)
         ON CONFLICT (role_id, permission_id) DO NOTHING`,
        [roleId, permId, roleCode === 'DIRECTOR' || roleCode === 'VICE_DIRECTOR' ? 'RESTRICTED' : 'INTERNAL']
      );
    }
  }

  // 2. Lookup departments, grades, sections, subjects, existing staff & students
  const deptRes = await db.query<{ id: string; code: string }>(
    `SELECT id, code FROM departments WHERE school_id = $1`,
    [schoolId]
  );
  const deptMap = new Map(deptRes.rows.map((d) => [d.code, d.id]));

  const gradeRes = await db.query<{ id: string; level: number; stream: string }>(
    `SELECT id, level, stream FROM grades WHERE school_id = $1 ORDER BY level, stream`,
    [schoolId]
  );
  const sectionRes = await db.query<{ id: string; name: string; grade_id: string }>(
    `SELECT id, name, grade_id FROM sections WHERE school_id = $1 ORDER BY name`,
    [schoolId]
  );
  const sectionByName = new Map(sectionRes.rows.map((s) => [s.name, s]));

  const subjectRes = await db.query<{ id: string; code: string; grade_level: number }>(
    `SELECT id, code, grade_level FROM subjects WHERE school_id = $1`,
    [schoolId]
  );
  const subjectByKey = new Map(subjectRes.rows.map((s) => [`${s.code}-${s.grade_level}`, s.id]));

  const staffRes = await db.query<{ id: string; employee_code: string; full_name: string }>(
    `SELECT id, employee_code, full_name FROM teachers_staff WHERE school_id = $1 ORDER BY employee_code`,
    [schoolId]
  );

  const studentRes = await db.query<{
    id: string;
    student_code: string;
    full_name: string;
    section_id: string;
    grade_id: string;
    gpa_avg: string;
    attendance_rate: string;
  }>(
    `SELECT id, student_code, full_name, section_id, grade_id, gpa_avg, attendance_rate
     FROM students WHERE school_id = $1 ORDER BY student_code`,
    [schoolId]
  );

  // 3. Provision portal accounts idempotently (preserve all existing accounts)
  const defaultPortalPass = process.env.SEED_STAFF_PASSWORD || 'Amhsms#Staff2026!Pass';
  let portalHash: string | null = null;
  const getHash = async () => {
    if (!portalHash) portalHash = await hashPassword(defaultPortalPass);
    return portalHash;
  };

  const ensureUser = async (spec: {
    username: string;
    email: string;
    fullName: string;
    roleCode: string;
    deptCode: string;
    ceiling: string;
    phone: string;
  }): Promise<string | null> => {
    const existing = await db.query<{ id: string }>(
      `SELECT id FROM users WHERE school_id = $1 AND username = $2`,
      [schoolId, spec.username]
    );
    if (existing.rows[0]) return existing.rows[0].id;
    const rId = roleMap.get(spec.roleCode);
    if (!rId) return null;
    const h = await getHash();
    const ins = await db.query<{ id: string }>(
      `INSERT INTO users (
         school_id, username, email, full_name, role_id, department_id,
         password_hash, mfa_enabled, approval_limit_etb, data_classification_ceiling, phone
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, false, 0, $8, $9)
       RETURNING id`,
      [
        schoolId,
        spec.username,
        spec.email,
        spec.fullName,
        rId,
        deptMap.get(spec.deptCode) ?? null,
        h,
        spec.ceiling,
        spec.phone,
      ]
    );
    await db.query(`INSERT INTO password_history (user_id, password_hash) VALUES ($1, $2)`, [
      ins.rows[0]!.id,
      h,
    ]);
    return ins.rows[0]!.id;
  };

  const registrarUserId = await ensureUser({
    username: 'registrar.aykel',
    email: 'registrar@aykelmesenado.edu.et',
    fullName: 'Ato Birhanu Tesfaye',
    roleCode: 'REGISTRAR',
    deptCode: 'REGISTRAR',
    ceiling: 'INTERNAL',
    phone: '+251-918-002211',
  });

  const studentUserId = await ensureUser({
    username: 'student.aykel',
    email: 'student.aykel@aykelmesenado.edu.et',
    fullName: 'Abebe Girma (Grade 12N-A)',
    roleCode: 'STUDENT',
    deptCode: 'ACADEMIC_AFFAIRS',
    ceiling: 'INTERNAL',
    phone: '+251-918-334455',
  });

  // Upgrade teacher.aykel to INTERNAL data ceiling so operational Teacher Portal (attendance/grades/assignments)
  // is authorized without granting any RESTRICTED/CONFIDENTIAL/Director/SOC privileges.
  await db.query(
    `UPDATE users SET data_classification_ceiling = 'INTERNAL'
     WHERE school_id = $1 AND username = 'teacher.aykel' AND data_classification_ceiling = 'PUBLIC'`,
    [schoolId]
  );

  const parentUserId = await ensureUser({
    username: 'parent.aykel',
    email: 'parent.aykel@aykelmesenado.edu.et',
    fullName: 'W/ro Tigist Mekonnen',
    roleCode: 'PARENT',
    deptCode: 'ACADEMIC_AFFAIRS',
    ceiling: 'INTERNAL',
    phone: '+251-918-778899',
  });

  // Lookup key actors
  const teacherUserRes = await db.query<{ id: string }>(
    `SELECT id FROM users WHERE school_id = $1 AND username = 'teacher.aykel'`,
    [schoolId]
  );
  const teacherUserId = teacherUserRes.rows[0]?.id ?? null;

  const directorUserRes = await db.query<{ id: string }>(
    `SELECT id FROM users WHERE school_id = $1 AND username = 'director.aykel'`,
    [schoolId]
  );
  const directorUserId = directorUserRes.rows[0]?.id ?? registrarUserId ?? teacherUserId;

  const financeUserRes = await db.query<{ id: string }>(
    `SELECT id FROM users WHERE school_id = $1 AND username = 'finance.aykel'`,
    [schoolId]
  );
  const financeUserId = financeUserRes.rows[0]?.id ?? directorUserId;

  // 4. Link teacher.aykel -> AMHS-EMP-101, student.aykel -> enrolled 12N-A student, parent.aykel -> 2 children
  const primaryTeacher = staffRes.rows[0];
  if (primaryTeacher && teacherUserId) {
    await db.query(
      `UPDATE teachers_staff SET user_id = $1 WHERE id = $2 AND user_id IS NULL`,
      [teacherUserId, primaryTeacher.id]
    );
  }

  const sec12NA = sectionByName.get('12N-A') ?? sectionRes.rows[0];
  const sec10A = sectionByName.get('10A') ?? sectionRes.rows[1] ?? sectionRes.rows[0];
  const sec9A = sectionByName.get('9A') ?? sectionRes.rows[2] ?? sectionRes.rows[0];

  const primaryStudent =
    studentRes.rows.find((s) => sec12NA && s.section_id === sec12NA.id) ?? studentRes.rows[0];
  const secondChild =
    studentRes.rows.find((s) => sec10A && s.section_id === sec10A.id && s.id !== primaryStudent?.id) ??
    studentRes.rows[1];

  if (primaryStudent && studentUserId) {
    await db.query(
      `UPDATE students SET user_id = $1 WHERE id = $2 AND user_id IS NULL`,
      [studentUserId, primaryStudent.id]
    );
    await db.query(
      `UPDATE users SET full_name = $1 WHERE id = $2`,
      [primaryStudent.full_name, studentUserId]
    );
  }

  if (parentUserId && primaryStudent) {
    await db.query(
      `INSERT INTO guardian_student_links (school_id, guardian_user_id, student_id, relationship, is_primary)
       VALUES ($1, $2, $3, 'MOTHER', true)
       ON CONFLICT (guardian_user_id, student_id) DO NOTHING`,
      [schoolId, parentUserId, primaryStudent.id]
    );
  }
  if (parentUserId && secondChild && secondChild.id !== primaryStudent?.id) {
    await db.query(
      `UPDATE students SET sibling_discount_pct = 10 WHERE id = $1 AND sibling_discount_pct = 0`,
      [secondChild.id]
    );
    await db.query(
      `INSERT INTO guardian_student_links (school_id, guardian_user_id, student_id, relationship, is_primary)
       VALUES ($1, $2, $3, 'MOTHER', true)
       ON CONFLICT (guardian_user_id, student_id) DO NOTHING`,
      [schoolId, parentUserId, secondChild.id]
    );
  }

  // 5. Teacher Subject Assignments + Conflict-Free Timetable Slots
  const assignCount = await db.query<{ c: string }>(
    `SELECT COUNT(*)::text AS c FROM teacher_subject_assignments WHERE school_id = $1`,
    [schoolId]
  );
  if (Number(assignCount.rows[0]?.c ?? 0) === 0 && primaryTeacher && sec12NA && sec10A) {
    const math12 = subjectByKey.get('MATH-12');
    const phys12 = subjectByKey.get('PHYS-12');
    const chem12 = subjectByKey.get('CHEM-12');
    const eng12 = subjectByKey.get('ENG-12');
    const math10 = subjectByKey.get('MATH-10');
    const eng10 = subjectByKey.get('ENG-10');
    const ict10 = subjectByKey.get('ICT-10');

    const t2 = staffRes.rows[1] ?? primaryTeacher;
    const t3 = staffRes.rows[2] ?? primaryTeacher;
    const t4 = staffRes.rows[3] ?? primaryTeacher;

    const specs: Array<{ tId: string; sId: string; subId?: string; homeroom: boolean; periods: number }> = [
      { tId: primaryTeacher.id, sId: sec12NA.id, subId: math12, homeroom: true, periods: 5 },
      { tId: primaryTeacher.id, sId: sec10A.id, subId: math10, homeroom: false, periods: 5 },
      { tId: t2.id, sId: sec12NA.id, subId: phys12, homeroom: false, periods: 4 },
      { tId: t3.id, sId: sec12NA.id, subId: chem12, homeroom: false, periods: 4 },
      { tId: t4.id, sId: sec12NA.id, subId: eng12, homeroom: false, periods: 4 },
      { tId: t4.id, sId: sec10A.id, subId: eng10, homeroom: true, periods: 4 },
      { tId: t3.id, sId: sec10A.id, subId: ict10, homeroom: false, periods: 3 },
    ];

    for (const sp of specs) {
      if (!sp.subId) continue;
      await db.query(
        `INSERT INTO teacher_subject_assignments (
           school_id, academic_year, teacher_id, section_id, subject_id, is_homeroom, periods_per_week
         ) VALUES ($1, '2018 E.C.', $2, $3, $4, $5, $6)
         ON CONFLICT (academic_year, section_id, subject_id, teacher_id) DO NOTHING`,
        [schoolId, sp.tId, sp.sId, sp.subId, sp.homeroom, sp.periods]
      );
    }

    // Timetable slots for 12N-A and 10A (carefully avoiding any teacher or room conflicts)
    const slotDefs: Array<{
      secId: string;
      subId?: string;
      tId: string;
      day: 'MON' | 'TUE' | 'WED' | 'THU' | 'FRI';
      period: number;
      room: string;
      shift: string;
    }> = [
      // 12N-A morning schedule
      { secId: sec12NA.id, subId: math12, tId: primaryTeacher.id, day: 'MON', period: 1, room: 'B1-R201', shift: 'REGULAR_FULL_DAY' },
      { secId: sec12NA.id, subId: phys12, tId: t2.id, day: 'MON', period: 2, room: 'LAB-PHY-1', shift: 'REGULAR_FULL_DAY' },
      { secId: sec12NA.id, subId: chem12, tId: t3.id, day: 'MON', period: 3, room: 'LAB-CHM-1', shift: 'REGULAR_FULL_DAY' },
      { secId: sec12NA.id, subId: eng12, tId: t4.id, day: 'TUE', period: 1, room: 'B1-R201', shift: 'REGULAR_FULL_DAY' },
      { secId: sec12NA.id, subId: math12, tId: primaryTeacher.id, day: 'TUE', period: 2, room: 'B1-R201', shift: 'REGULAR_FULL_DAY' },
      { secId: sec12NA.id, subId: phys12, tId: t2.id, day: 'WED', period: 1, room: 'B1-R201', shift: 'REGULAR_FULL_DAY' },
      { secId: sec12NA.id, subId: math12, tId: primaryTeacher.id, day: 'THU', period: 1, room: 'B1-R201', shift: 'REGULAR_FULL_DAY' },
      { secId: sec12NA.id, subId: chem12, tId: t3.id, day: 'FRI', period: 1, room: 'B1-R201', shift: 'REGULAR_FULL_DAY' },
      // 10A schedule (no period overlap with primaryTeacher or t4 in same period!)
      { secId: sec10A.id, subId: eng10, tId: t4.id, day: 'MON', period: 1, room: 'B2-R104', shift: 'MORNING_HALF_DAY' },
      { secId: sec10A.id, subId: math10, tId: primaryTeacher.id, day: 'MON', period: 2, room: 'B2-R104', shift: 'MORNING_HALF_DAY' },
      { secId: sec10A.id, subId: ict10, tId: t3.id, day: 'TUE', period: 2, room: 'ICT-LAB-1', shift: 'MORNING_HALF_DAY' },
      { secId: sec10A.id, subId: math10, tId: primaryTeacher.id, day: 'WED', period: 2, room: 'B2-R104', shift: 'MORNING_HALF_DAY' },
      { secId: sec10A.id, subId: math10, tId: primaryTeacher.id, day: 'FRI', period: 2, room: 'B2-R104', shift: 'MORNING_HALF_DAY' },
    ];

    for (const sl of slotDefs) {
      if (!sl.subId) continue;
      const pt = ETHIOPIAN_PERIOD_TIMES[sl.period]!;
      await db.query(
        `INSERT INTO timetable_slots (
           school_id, academic_year, section_id, subject_id, teacher_id,
           day_of_week, period_number, start_time_gc, end_time_gc,
           ethiopian_time_label, shift_type, room_code
         ) VALUES ($1, '2018 E.C.', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         ON CONFLICT (academic_year, section_id, day_of_week, period_number) DO NOTHING`,
        [
          schoolId,
          sl.secId,
          sl.subId,
          sl.tId,
          sl.day,
          sl.period,
          pt.startGc,
          pt.endGc,
          pt.ethLabel,
          sl.shift,
          sl.room,
        ]
      );
    }
  }

  // 6. Seed Admission Applications
  const appCount = await db.query<{ c: string }>(
    `SELECT COUNT(*)::text AS c FROM admission_applications WHERE school_id = $1`,
    [schoolId]
  );
  if (Number(appCount.rows[0]?.c ?? 0) === 0 && gradeRes.rows.length > 0) {
    const g9 = gradeRes.rows.find((g) => g.level === 9) ?? gradeRes.rows[0]!;
    const g11Nat =
      gradeRes.rows.find((g) => g.level === 11 && g.stream.includes('Natural')) ?? gradeRes.rows[0]!;
    const apps = [
      {
        code: 'APP-2019-1001',
        name: 'Lidya Teshome Assefa',
        gender: 'F',
        dob: '2011-04-12',
        gradeId: g9.id,
        stream: 'GENERAL',
        prevSchool: 'Aykel Elementary & Junior Secondary School',
        prevAvg: 88.5,
        fayda: 'FAY-****-4812',
        addr: 'Kebele 02, Chilga / Aykel',
        gName: 'Ato Teshome Assefa',
        gPhone: '+251-918-441122',
        gEmail: 'teshome.assefa@example.et',
        status: 'SUBMITTED',
      },
      {
        code: 'APP-2019-1002',
        name: 'Dawit HailuWorku',
        gender: 'M',
        dob: '2009-09-21',
        gradeId: g11Nat.id,
        stream: 'NATURAL_SCIENCE',
        prevSchool: 'Gondar Fasiledes Secondary School',
        prevAvg: 91.2,
        fayda: 'FAY-****-9024',
        addr: 'Kebele 01, Aykel',
        gName: 'W/ro Aster Lemma',
        gPhone: '+251-918-552233',
        gEmail: 'aster.lemma@example.et',
        status: 'UNDER_REVIEW',
      },
      {
        code: 'APP-2019-1003',
        name: 'Hanna Mekonnen Girma',
        gender: 'F',
        dob: '2011-06-05',
        gradeId: g9.id,
        stream: 'GENERAL',
        prevSchool: 'Seraba Junior Secondary School',
        prevAvg: 79.4,
        fayda: 'FAY-****-3371',
        addr: 'Kebele 03, Aykel',
        gName: 'Ato Mekonnen Girma',
        gPhone: '+251-918-663344',
        gEmail: null,
        status: 'WAITLISTED',
      },
    ];
    for (const ap of apps) {
      await db.query(
        `INSERT INTO admission_applications (
           school_id, application_code, academic_year, applicant_full_name, gender, dob,
           applying_grade_id, preferred_stream, previous_school, previous_avg_score,
           fayda_id_masked, address, guardian_name, guardian_phone, guardian_email,
           documents_summary, status
         ) VALUES ($1, $2, '2018 E.C.', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::jsonb, $16)
         ON CONFLICT (application_code) DO NOTHING`,
        [
          schoolId,
          ap.code,
          ap.name,
          ap.gender,
          ap.dob,
          ap.gradeId,
          ap.stream,
          ap.prevSchool,
          ap.prevAvg,
          ap.fayda,
          ap.addr,
          ap.gName,
          ap.gPhone,
          ap.gEmail,
          JSON.stringify([{ name: 'Transfer_Letter.pdf', verified: true }, { name: 'Grade8_Transcript.pdf', verified: true }]),
          ap.status,
        ]
      );
    }
  }

  // 7. Daily Student Attendance sample logs (12N-A & 10A)
  const stuAttCount = await db.query<{ c: string }>(
    `SELECT COUNT(*)::text AS c FROM student_attendance_records WHERE school_id = $1`,
    [schoolId]
  );
  if (Number(stuAttCount.rows[0]?.c ?? 0) === 0 && teacherUserId) {
    const sampleDates = ['2026-12-10', '2026-12-11', '2026-12-12'];
    const targetStudents = studentRes.rows.filter(
      (s) => s.section_id === sec12NA?.id || s.section_id === sec10A?.id
    );
    for (const dStr of sampleDates) {
      const eth = gregorianToEthiopian(dStr).formatted;
      for (let idx = 0; idx < targetStudents.length; idx++) {
        const stu = targetStudents[idx]!;
        const st =
          idx % 9 === 0 && dStr === '2026-12-12'
            ? 'ABSENT'
            : idx % 7 === 0 && dStr === '2026-12-11'
              ? 'LATE'
              : 'PRESENT';
        await db.query(
          `INSERT INTO student_attendance_records (
             school_id, student_id, section_id, attendance_date, ethiopian_date,
             session, status, submission_status, remarks, recorded_by, parent_alert_sent
           ) VALUES ($1, $2, $3, $4, $5, 'MORNING', $6, 'SUBMITTED', $7, $8, $9)
           ON CONFLICT (student_id, attendance_date, session) DO NOTHING`,
          [
            schoolId,
            stu.id,
            stu.section_id,
            dStr,
            eth,
            st,
            st === 'ABSENT' ? 'Guardian SMS queued for follow-up' : null,
            teacherUserId,
            st === 'ABSENT',
          ]
        );
      }
    }
  }

  // 8. Gradebook Assessments, Marks & Versioned Report Cards
  const gbCount = await db.query<{ c: string }>(
    `SELECT COUNT(*)::text AS c FROM gradebook_assessments WHERE school_id = $1`,
    [schoolId]
  );
  if (Number(gbCount.rows[0]?.c ?? 0) === 0 && primaryTeacher && sec12NA && teacherUserId) {
    const math12 = subjectByKey.get('MATH-12');
    if (math12) {
      const components = [
        { title: 'CA Test 1 — Calculus & Limits', type: 'TEST', weight: 20, max: 20, date: '2026-11-10', status: 'VERIFIED' },
        { title: 'Quiz — Derivatives Practice', type: 'QUIZ', weight: 10, max: 10, date: '2026-11-24', status: 'VERIFIED' },
        { title: 'Problem Set & Lab Assignment', type: 'ASSIGNMENT', weight: 20, max: 20, date: '2026-12-03', status: 'VERIFIED' },
        { title: 'Semester 2 Mid-Term Exam', type: 'MIDTERM', weight: 50, max: 50, date: '2026-12-12', status: 'OPEN' },
      ];
      const students12NA = studentRes.rows.filter((s) => s.section_id === sec12NA.id);

      for (const comp of components) {
        const insA = await db.query<{ id: string }>(
          `INSERT INTO gradebook_assessments (
             school_id, academic_year, term, section_id, subject_id, teacher_id,
             title, assessment_type, weight_pct, max_score, due_date, status
           ) VALUES ($1, '2018 E.C.', 'Semester 2', $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
          [
            schoolId,
            sec12NA.id,
            math12,
            primaryTeacher.id,
            comp.title,
            comp.type,
            comp.weight,
            comp.max,
            comp.date,
            comp.status,
          ]
        );
        const assessId = insA.rows[0]!.id;
        for (let i = 0; i < students12NA.length; i++) {
          const st = students12NA[i]!;
          const ratio = Math.min(0.96, Math.max(0.55, Number(st.gpa_avg || 75) / 100));
          const score = Number((comp.max * ratio).toFixed(1));
          await db.query(
            `INSERT INTO student_marks (school_id, assessment_id, student_id, score, recorded_by)
             VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT (assessment_id, student_id) DO NOTHING`,
            [schoolId, assessId, st.id, score, teacherUserId]
          );
        }
      }
    }

    // Seed published official report cards for the 2 linked children so Student & Parent portals show real data immediately
    const rcTargets = [primaryStudent, secondChild].filter((x): x is NonNullable<typeof x> => Boolean(x));
    for (let idx = 0; idx < rcTargets.length; idx++) {
      const stu = rcTargets[idx]!;
      const avg = Number(stu.gpa_avg || 81.5);
      const subjRows = [
        { subject: 'Mathematics', score: Number(avg.toFixed(1)), grade: computeMoeLetterGrade(avg) },
        { subject: 'English', score: Number(Math.min(98, avg + 2.5).toFixed(1)), grade: computeMoeLetterGrade(Math.min(98, avg + 2.5)) },
        { subject: 'Physics', score: Number(Math.max(52, avg - 3.0).toFixed(1)), grade: computeMoeLetterGrade(Math.max(52, avg - 3.0)) },
        { subject: 'Chemistry', score: Number(Math.min(96, avg + 1.2).toFixed(1)), grade: computeMoeLetterGrade(Math.min(96, avg + 1.2)) },
      ];
      await db.query(
        `INSERT INTO report_cards (
           school_id, student_id, academic_year, term, version_no,
           total_score, avg_score, letter_grade, rank_in_section, total_students_in_section,
           attendance_pct, conduct_rating, subject_breakdown, teacher_comment, principal_comment,
           status, verification_code, published_by, published_at
         ) VALUES (
           $1, $2, '2018 E.C.', 'Semester 1', 1,
           $3, $4, $5, $6, 10,
           $7, 'EXCELLENT', $8::jsonb,
           'Demonstrates steady analytical reasoning and consistent classroom participation.',
           'Approved for official family distribution.',
           'PUBLISHED', $9, $10, NOW() - INTERVAL '10 days'
         )`,
        [
          schoolId,
          stu.id,
          Number((avg * 4).toFixed(1)),
          avg,
          computeMoeLetterGrade(avg),
          idx + 2,
          Number(stu.attendance_rate || 94.5),
          JSON.stringify(subjRows),
          generateVerificationCode(`RC-${stu.student_code.slice(-4)}`),
          directorUserId,
        ]
      );
    }
  }

  // 9. Assignments, Learning Materials & Early Warning Interventions
  const asgCount = await db.query<{ c: string }>(
    `SELECT COUNT(*)::text AS c FROM assignments WHERE school_id = $1`,
    [schoolId]
  );
  if (Number(asgCount.rows[0]?.c ?? 0) === 0 && primaryTeacher && sec12NA && sec10A) {
    const math12 = subjectByKey.get('MATH-12') ?? subjectRes.rows[0]?.id;
    const math10 = subjectByKey.get('MATH-10') ?? subjectRes.rows[0]?.id;
    if (math12) {
      await db.query(
        `INSERT INTO assignments (
           school_id, academic_year, section_id, subject_id, teacher_id,
           title, instructions, due_date, max_points, status
         ) VALUES ($1, '2018 E.C.', $2, $3, $4, $5, $6, '2026-12-22', 20, 'PUBLISHED')`,
        [
          schoolId,
          sec12NA.id,
          math12,
          primaryTeacher.id,
          'Definite Integrals & Area Under Curve Problem Set #4',
          'Solve questions 1 to 10 showing complete step-by-step substitution and boundary evaluations.',
        ]
      );
      await db.query(
        `INSERT INTO learning_materials (
           school_id, grade_id, subject_id, teacher_id, title, topic, material_type, content_summary
         ) VALUES ($1, $2, $3, $4, $5, $6, 'STUDY_GUIDE', $7)`,
        [
          schoolId,
          sec12NA.grade_id,
          math12,
          primaryTeacher.id,
          'Ethiopian Grade 12 National Exam Calculus Summary Sheet',
          'Limits, Continuity & Integration',
          'Condensed theorem reference and worked past national examination examples.',
        ]
      );
    }
    if (math10) {
      await db.query(
        `INSERT INTO assignments (
           school_id, academic_year, section_id, subject_id, teacher_id,
           title, instructions, due_date, max_points, status
         ) VALUES ($1, '2018 E.C.', $2, $3, $4, $5, $6, '2026-12-20', 15, 'PUBLISHED')`,
        [
          schoolId,
          sec10A.id,
          math10,
          primaryTeacher.id,
          'Trigonometric Ratios Worksheet #3',
          'Complete sine, cosine, and elevation word problems in your exercise submission box.',
        ]
      );
    }

    const atRiskStu = studentRes.rows.find((s) => Number(s.gpa_avg) < 62);
    if (atRiskStu && teacherUserId) {
      await db.query(
        `INSERT INTO student_interventions (
           school_id, student_id, risk_level, trigger_reasons, action_plan, assigned_to, status, created_by
         ) VALUES ($1, $2, 'HIGH', $3::jsonb, $4, $5, 'IN_PROGRESS', $5)`,
        [
          schoolId,
          atRiskStu.id,
          JSON.stringify([`Low GPA (${atRiskStu.gpa_avg}%)`, `Attendance review (${atRiskStu.attendance_rate}%)`]),
          'Enroll in after-school Mathematics tutorial clinic and schedule parent progress check-in.',
          teacherUserId,
        ]
      );
    }
  }

  // 10. Fee Structures, Student Invoices, Payments & Ethiopian Payroll Preview
  const feeCount = await db.query<{ c: string }>(
    `SELECT COUNT(*)::text AS c FROM fee_structures WHERE school_id = $1`,
    [schoolId]
  );
  if (Number(feeCount.rows[0]?.c ?? 0) === 0 && financeUserId) {
    const fees = [
      { code: 'FEE-TERM2-TUI', title: 'Semester 2 Instructional & Facility Contribution', cat: 'TUITION', amt: 1850, cycle: 'TERM' },
      { code: 'FEE-LAB-ICT', title: 'Science Laboratory & ICT Maintenance Fee', cat: 'LAB_ICT', amt: 450, cycle: 'TERM' },
      { code: 'FEE-MOCK-G12', title: 'Grade 12 National Mock Exam Booklet Fee', cat: 'EXAM_FEE', amt: 300, cycle: 'ONCE' },
      { code: 'FEE-LIB-FINE', title: 'Library Overdue Book Replacement / Fine', cat: 'LIBRARY_FINE', amt: 120, cycle: 'ONCE' },
    ];
    const feeIds = new Map<string, string>();
    for (const f of fees) {
      const ins = await db.query<{ id: string }>(
        `INSERT INTO fee_structures (
           school_id, academic_year, fee_code, title, fee_category, amount_etb, billing_cycle
         ) VALUES ($1, '2018 E.C.', $2, $3, $4, $5, $6)
         ON CONFLICT (school_id, academic_year, fee_code) DO NOTHING
         RETURNING id`,
        [schoolId, f.code, f.title, f.cat, f.amt, f.cycle]
      );
      if (ins.rows[0]) feeIds.set(f.code, ins.rows[0].id);
    }

    const tuiId = feeIds.get('FEE-TERM2-TUI') ?? null;
    const labId = feeIds.get('FEE-LAB-ICT') ?? null;
    const sampleInvoices = [
      primaryStudent && {
        num: `INV-2018-${primaryStudent.student_code.slice(-4)}-1`,
        stu: primaryStudent,
        feeId: tuiId,
        gross: 1850,
        disc: 0,
        paid: 1850,
        status: 'PAID',
        due: '2026-12-01',
        method: 'TELEBIRR',
        ref: 'TLB-99482104',
      },
      primaryStudent && {
        num: `INV-2018-${primaryStudent.student_code.slice(-4)}-2`,
        stu: primaryStudent,
        feeId: labId,
        gross: 450,
        disc: 0,
        paid: 0,
        status: 'UNPAID',
        due: '2026-12-28',
        method: null,
        ref: null,
      },
      secondChild && {
        num: `INV-2018-${secondChild.student_code.slice(-4)}-1`,
        stu: secondChild,
        feeId: tuiId,
        gross: 1850,
        disc: 185, // 10% sibling discount!
        paid: 0,
        status: 'PENDING_VERIFICATION',
        due: '2026-12-20',
        method: 'CHAPA',
        ref: 'CHAPA-AMHS-201887',
      },
      studentRes.rows[5] && {
        num: `INV-2018-${studentRes.rows[5].student_code.slice(-4)}-1`,
        stu: studentRes.rows[5],
        feeId: tuiId,
        gross: 1850,
        disc: 0,
        paid: 0,
        status: 'OVERDUE',
        due: '2026-11-25',
        method: null,
        ref: null,
      },
    ].filter(Boolean) as Array<{
      num: string;
      stu: (typeof studentRes.rows)[number];
      feeId: string | null;
      gross: number;
      disc: number;
      paid: number;
      status: string;
      due: string;
      method: string | null;
      ref: string | null;
    }>;

    for (const inv of sampleInvoices) {
      const invRes = await db.query<{ id: string }>(
        `INSERT INTO student_fee_invoices (
           school_id, invoice_number, student_id, fee_structure_id, academic_year,
           term_label, gross_amount_etb, discount_etb, paid_amount_etb,
           due_date, ethiopian_due_date, status, created_by
         ) VALUES ($1, $2, $3, $4, '2018 E.C.', 'Semester 2', $5, $6, $7, $8, $9, $10, $11)
         ON CONFLICT (invoice_number) DO NOTHING
         RETURNING id`,
        [
          schoolId,
          inv.num,
          inv.stu.id,
          inv.feeId,
          inv.gross,
          inv.disc,
          inv.paid,
          inv.due,
          gregorianToEthiopian(inv.due).formatted,
          inv.status,
          financeUserId,
        ]
      );
      const invId = invRes.rows[0]?.id;
      if (invId && inv.method && inv.ref) {
        await db.query(
          `INSERT INTO fee_payments (
             school_id, invoice_id, student_id, receipt_number, amount_etb,
             payment_method, external_reference, proof_note, status, submitted_by, verified_by, verified_at
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
          [
            schoolId,
            invId,
            inv.stu.id,
            inv.status === 'PAID' ? `RCPT-${inv.num.slice(-6)}` : null,
            inv.gross - inv.disc,
            inv.method,
            inv.ref,
            inv.status === 'PENDING_VERIFICATION'
              ? 'Parent submitted Chapa checkout slip awaiting Finance confirmation.'
              : 'Verified Telebirr settlement.',
            inv.status === 'PAID' ? 'CONFIRMED' : 'PENDING_VERIFICATION',
            parentUserId ?? financeUserId,
            inv.status === 'PAID' ? financeUserId : null,
            inv.status === 'PAID' ? new Date().toISOString() : null,
          ]
        );
      }
    }

    // Initial Ethiopian Payroll run (Hidar 2019 E.C.)
    const payCheck = await db.query<{ c: string }>(
      `SELECT COUNT(*)::text AS c FROM payroll_runs WHERE school_id = $1`,
      [schoolId]
    );
    if (Number(payCheck.rows[0]?.c ?? 0) === 0 && staffRes.rows.length > 0) {
      let totGross = 0;
      let totTax = 0;
      let totEmpP = 0;
      let totEmprP = 0;
      let totNet = 0;
      const lines = staffRes.rows.slice(0, 12).map((st, idx) => {
        const base = 11500 + (idx % 5) * 1400;
        const allow = idx % 2 === 0 ? 1500 : 1000;
        const calc = calculateEthiopianPayrollLine(base, allow);
        totGross += calc.grossPayEtb;
        totTax += calc.incomeTaxEtb;
        totEmpP += calc.empPension7Etb;
        totEmprP += calc.employerPension11Etb;
        totNet += calc.netPayEtb;
        return { staffId: st.id, calc };
      });
      const prIns = await db.query<{ id: string }>(
        `INSERT INTO payroll_runs (
           school_id, payroll_code, academic_year, ethiopian_month,
           total_gross_etb, total_income_tax_etb, total_emp_pension_etb,
           total_employer_pension_etb, total_net_etb, status, prepared_by
         ) VALUES ($1, 'PAY-2018-HIDAR', '2018 E.C.', 'Hidar 2019 E.C.', $2, $3, $4, $5, $6, 'SUBMITTED', $7)
         ON CONFLICT (payroll_code) DO NOTHING
         RETURNING id`,
        [
          schoolId,
          Number(totGross.toFixed(2)),
          Number(totTax.toFixed(2)),
          Number(totEmpP.toFixed(2)),
          Number(totEmprP.toFixed(2)),
          Number(totNet.toFixed(2)),
          financeUserId,
        ]
      );
      if (prIns.rows[0]) {
        for (const ln of lines) {
          await db.query(
            `INSERT INTO payroll_items (
               payroll_run_id, staff_id, base_salary_etb, taxable_allowance_etb,
               gross_pay_etb, income_tax_etb, emp_pension_7_etb, employer_pension_11_etb, net_pay_etb
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
             ON CONFLICT (payroll_run_id, staff_id) DO NOTHING`,
            [
              prIns.rows[0].id,
              ln.staffId,
              ln.calc.baseSalaryEtb,
              ln.calc.taxableAllowanceEtb,
              ln.calc.grossPayEtb,
              ln.calc.incomeTaxEtb,
              ln.calc.empPension7Etb,
              ln.calc.employerPension11Etb,
              ln.calc.netPayEtb,
            ]
          );
        }
      }
    }
  }

  // 11. Library Books, Loans & Direct Teacher-Parent Messages
  const libCount = await db.query<{ c: string }>(
    `SELECT COUNT(*)::text AS c FROM library_books WHERE school_id = $1`,
    [schoolId]
  );
  if (Number(libCount.rows[0]?.c ?? 0) === 0 && (registrarUserId || directorUserId)) {
    const books = [
      { isbn: '978-99944-101-1', title: 'Grade 12 Mathematics Student Textbook (MoE New Curriculum)', author: 'Ethiopian Ministry of Education', cat: 'MATHEMATICS', lvl: 12, tot: 180, avail: 174, shelf: 'A-12-01' },
      { isbn: '978-99944-102-8', title: 'Grade 12 Physics Mechanics & Electromagnetism', author: 'Ethiopian Ministry of Education', cat: 'PHYSICS', lvl: 12, tot: 165, avail: 160, shelf: 'S-12-04' },
      { isbn: '978-99944-103-5', title: 'Grade 11 Organic Chemistry Foundations', author: 'Ethiopian Ministry of Education', cat: 'CHEMISTRY', lvl: 11, tot: 150, avail: 147, shelf: 'S-11-02' },
      { isbn: '978-99944-104-2', title: 'Ethiopian History & Civic Heritage Reference', author: 'Bahru Zewde & MoE Panel', cat: 'HISTORY', lvl: 11, tot: 95, avail: 92, shelf: 'H-11-03' },
      { isbn: '978-99944-105-9', title: 'Python & Web Computing for Secondary ICT', author: 'Aykel ICT Department', cat: 'ICT', lvl: 10, tot: 75, avail: 71, shelf: 'T-10-01' },
    ];
    let firstBookId: string | null = null;
    for (const b of books) {
      const ins = await db.query<{ id: string }>(
        `INSERT INTO library_books (
           school_id, isbn, title, author, category, grade_level, total_copies, available_copies, shelf_code
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (school_id, isbn) DO NOTHING
         RETURNING id`,
        [schoolId, b.isbn, b.title, b.author, b.cat, b.lvl, b.tot, b.avail, b.shelf]
      );
      if (!firstBookId && ins.rows[0]) firstBookId = ins.rows[0].id;
    }

    if (firstBookId && primaryStudent) {
      await db.query(
        `INSERT INTO library_loans (
           school_id, book_id, student_id, borrowed_at, due_date, status, issued_by
         ) VALUES ($1, $2, $3, '2026-12-01', '2026-12-22', 'BORROWED', $4)`,
        [schoolId, firstBookId, primaryStudent.id, registrarUserId ?? directorUserId!]
      );
    }
  }

  const msgCount = await db.query<{ c: string }>(
    `SELECT COUNT(*)::text AS c FROM direct_messages WHERE school_id = $1`,
    [schoolId]
  );
  if (Number(msgCount.rows[0]?.c ?? 0) === 0 && teacherUserId && parentUserId && primaryStudent) {
    await db.query(
      `INSERT INTO direct_messages (
         school_id, sender_user_id, recipient_user_id, related_student_id, subject, body
       ) VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        schoolId,
        teacherUserId,
        parentUserId,
        primaryStudent.id,
        'Grade 12N-A Calculus Preparation & Mock Schedule',
        `Dear W/ro Tigist, ${primaryStudent.full_name} scored well on CA Test 1. Please encourage attendance at next Thursday's mock review clinic.`,
      ]
    );
  }
}
