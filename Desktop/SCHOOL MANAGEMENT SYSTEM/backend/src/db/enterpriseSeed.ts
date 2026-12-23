import { type DbClient } from './connection.js';
import { hashPassword } from '../security/passwordPolicy.js';
import { appendAuditLog } from '../services/auditService.js';
import { runEnterpriseMigrations, runI18nMigrations } from './enterpriseSchema.js';

const EXTRA_ENTERPRISE_ROLES = [
  { code: 'GOVERNANCE', name: 'School Governance / PTSA Board', desc: 'Oversees PTSA/Board governance charter, meetings, and strategic resolutions', priv: true, limit: 0 },
  { code: 'ACADEMIC_AFFAIRS', name: 'Academic Affairs Coordinator', desc: 'Oversees curriculum pacing, lesson plan review, and substitute teacher coverage', priv: true, limit: 0 },
  { code: 'DEPARTMENT_HEAD', name: 'Subject Department Head', desc: 'Leads an assigned academic department, reviews departmental lesson plans, and submits dept reports', priv: false, limit: 0 },
  { code: 'GRADE_HEAD', name: 'Grade & Section Coordinator', desc: 'Supervises assigned grade-level homerooms, attendance compliance, and student referrals', priv: false, limit: 0 },
  { code: 'ATTENDANCE_OFFICER', name: 'Attendance Coordinator', desc: 'Tracks daily school-wide student and staff attendance registers and chronic absence alerts', priv: false, limit: 0 },
  { code: 'LAB_TECHNICIAN', name: 'Science Laboratory Technician', desc: 'Manages Physics, Chemistry, and Biology lab equipment, reagents, safety logs, and bookings', priv: false, limit: 0 },
  { code: 'CASHIER', name: 'School Cashier Desk Officer', desc: 'Processes student fee payments, verifies payment proofs, reconciles daily shifts, and prints receipts', priv: true, limit: 25000 },
  { code: 'PROCUREMENT_OFFICER', name: 'Procurement & Store Officer', desc: 'Manages vendors, purchase requisitions, store inventory stock, and supply issuance', priv: true, limit: 40000 },
  { code: 'NURSE', name: 'School Nurse / Health Officer', desc: 'Maintains RLS-isolated student health profiles and clinic first-aid visit records', priv: true, limit: 0 },
  { code: 'DISCIPLINE_OFFICER', name: 'Student Discipline Coordinator', desc: 'Logs campus behavioral incidents, merit awards, parent notices, and counselor referrals', priv: false, limit: 0 },
  { code: 'ICT_COORDINATOR', name: 'ICT & Computer Lab Coordinator', desc: 'Maintains ICT workstations, lab scheduling, and staff/teacher technical support tickets', priv: false, limit: 0 },
  { code: 'SPORTS_COORDINATOR', name: 'Sports & Co-Curricular Clubs Coordinator', desc: 'Manages student clubs, sports teams, schedules, and co-curricular participation', priv: false, limit: 0 },
  { code: 'TRANSPORT_COORDINATOR', name: 'Transport & Fleet Coordinator', desc: 'Manages school vehicles, routes, stops, inspections, and rider assignments', priv: false, limit: 0 },
  { code: 'FACILITY_SECURITY_OFFICER', name: 'Campus Facilities & Gate Security Officer', desc: 'Manages front-desk visitor logs, campus maintenance tickets, and facility safety inspections', priv: false, limit: 0 },
  { code: 'QA_OFFICER', name: 'Quality Assurance Officer', desc: 'Conducts MoE School Inspection Framework (SIP) evaluations and corrective action tracking', priv: false, limit: 0 },
  // Wave 1 fix: roles that had permission grants but were missing role definitions
  { code: 'STUDENT', name: 'Student', desc: 'Accesses own timetable, assignments, results, fees, and library loans', priv: false, limit: 0 },
  { code: 'PARENT', name: 'Parent / Guardian', desc: 'Views linked child progress, fees, attendance, and communicates with teachers', priv: false, limit: 0 },
  { code: 'LIBRARIAN', name: 'Librarian', desc: 'Manages library catalogue, book loans, reservations, and overdue notices', priv: false, limit: 0 },
  { code: 'SECURITY_OFFICER', name: 'Campus Security Officer', desc: 'Manages gate visitor logs, security incidents, and facility access', priv: false, limit: 0 },
  { code: 'AUDITOR', name: 'Internal Auditor', desc: 'Read-only access to audit logs, security events, and financial summaries', priv: true, limit: 0 },
];

const EXTRA_ENTERPRISE_PERMISSIONS = [
  { code: 'portal.governance.view', cat: 'Portal', desc: 'Access Governance & PTSA Board Portal', stepUp: false },
  { code: 'governance.manage', cat: 'Governance', desc: 'Create and update governance meetings and board resolutions', stepUp: false },
  { code: 'portal.academic_affairs.view', cat: 'Portal', desc: 'Access Academic Affairs Portal', stepUp: false },
  { code: 'academics.curriculum.manage', cat: 'Academics', desc: 'Review lesson plans and manage substitute coverage', stepUp: false },
  { code: 'portal.department.view', cat: 'Portal', desc: 'Access Subject Department Head Portal', stepUp: false },
  { code: 'portal.grade_section.view', cat: 'Portal', desc: 'Access Grade & Section Coordinator Portal', stepUp: false },
  { code: 'portal.exam.view', cat: 'Portal', desc: 'Access Examination Operations Portal', stepUp: false },
  { code: 'exams.rooms.manage', cat: 'Examinations', desc: 'Manage exam room and invigilator allocations', stepUp: false },
  { code: 'portal.attendance.view', cat: 'Portal', desc: 'Access Attendance Command Portal', stepUp: false },
  { code: 'attendance.staff.manage', cat: 'Attendance', desc: 'Record daily teaching and administrative staff attendance', stepUp: false },
  { code: 'portal.library.view', cat: 'Portal', desc: 'Access Library Portal', stepUp: false },
  { code: 'portal.laboratory.view', cat: 'Portal', desc: 'Access Science Laboratory Portal', stepUp: false },
  { code: 'laboratory.manage', cat: 'Operations', desc: 'Manage lab equipment, chemicals, bookings, and incidents', stepUp: false },
  { code: 'portal.cashier.view', cat: 'Portal', desc: 'Access Cashier Collection Desk Portal', stepUp: false },
  { code: 'cashier.shift.manage', cat: 'Finance', desc: 'Open, reconcile, and close cashier shifts', stepUp: false },
  { code: 'portal.hr.view', cat: 'Portal', desc: 'Access Human Resources Portal', stepUp: false },
  { code: 'hr.records.manage', cat: 'HR', desc: 'Manage staff contracts, CPD hours, leave types, and appraisals', stepUp: false },
  { code: 'portal.procurement.view', cat: 'Portal', desc: 'Access Procurement & Store Portal', stepUp: false },
  { code: 'procurement.manage', cat: 'Operations', desc: 'Manage vendors, requisitions, inventory, and store transactions', stepUp: false },
  { code: 'portal.health.view', cat: 'Portal', desc: 'Access School Health Clinic Portal', stepUp: false },
  { code: 'health.records.manage', cat: 'Confidential', desc: 'Create and view RLS-isolated student health clinic notes', stepUp: false },
  { code: 'portal.counseling.view', cat: 'Portal', desc: 'Access Student Counseling & Safeguarding Portal', stepUp: false },
  { code: 'counseling.manage', cat: 'Confidential', desc: 'Manage RLS-isolated counseling sessions and SEN accommodations', stepUp: false },
  { code: 'portal.discipline.view', cat: 'Portal', desc: 'Access Student Discipline Portal', stepUp: false },
  { code: 'discipline.manage', cat: 'Welfare', desc: 'Record discipline incidents, merits, and counseling referrals', stepUp: false },
  { code: 'portal.ict.view', cat: 'Portal', desc: 'Access ICT & Computer Lab Portal', stepUp: false },
  { code: 'ict.manage', cat: 'Operations', desc: 'Manage ICT workstations and support helpdesk tickets', stepUp: false },
  { code: 'portal.clubs.view', cat: 'Portal', desc: 'Access Sports & Clubs Portal', stepUp: false },
  { code: 'clubs.manage', cat: 'Community', desc: 'Manage clubs, sports teams, and co-curricular memberships', stepUp: false },
  { code: 'portal.transport.view', cat: 'Portal', desc: 'Access Transport Fleet & Routes Portal', stepUp: false },
  { code: 'transport.manage', cat: 'Operations', desc: 'Manage transport vehicles, routes, and rider assignments', stepUp: false },
  { code: 'portal.facilities.view', cat: 'Portal', desc: 'Access Security & Facilities Portal', stepUp: false },
  { code: 'facilities.manage', cat: 'Operations', desc: 'Manage gate visitor logs and facility maintenance tickets', stepUp: false },
  { code: 'portal.qa.view', cat: 'Portal', desc: 'Access Quality Assurance & Inspection Portal', stepUp: false },
  { code: 'qa.evaluations.manage', cat: 'Quality', desc: 'Conduct MoE SIP inspections and manage corrective action plans', stepUp: false },
  { code: 'portal.system_admin.view', cat: 'Portal', desc: 'Access System Administration & Configuration Portal', stepUp: false },
  { code: 'system.settings.manage', cat: 'Admin', desc: 'Configure school settings, grading scales, custom fields, and backups', stepUp: true },
  { code: 'workflows.use', cat: 'Communication', desc: 'Submit and track structured inter-portal workflows', stepUp: false },
  { code: 'files.upload', cat: 'Communication', desc: 'Upload validated file attachments within role scope', stepUp: false },
  // Wave 1 fix: permissions for newly defined roles
  { code: 'portal.student.view', cat: 'Portal', desc: 'Access own Student Self-Service Portal', stepUp: false },
  { code: 'portal.parent.view', cat: 'Portal', desc: 'Access Parent Family Portal for linked children', stepUp: false },
  { code: 'portal.librarian.view', cat: 'Portal', desc: 'Access Librarian catalogue and circulation management portal', stepUp: false },
  { code: 'library.manage', cat: 'Facilities', desc: 'Add books, issue loans, process returns, and manage reservations', stepUp: false },
  { code: 'library.borrow_view', cat: 'Facilities', desc: 'Browse library catalogue and place reservations', stepUp: false },
  { code: 'portal.security_officer.view', cat: 'Portal', desc: 'Access Campus Security Officer portal for visitor logs and incidents', stepUp: false },
  { code: 'portal.auditor.view', cat: 'Portal', desc: 'Access Internal Auditor read-only portal', stepUp: false },
  { code: 'portal.teacher.view', cat: 'Portal', desc: 'Access Teacher Workbench Portal', stepUp: false },
  { code: 'portal.registrar.view', cat: 'Portal', desc: 'Access Registrar & Admissions Portal', stepUp: false },
  { code: 'portal.finance.view', cat: 'Portal', desc: 'Access Finance & Fee Management Portal', stepUp: false },
  { code: 'portal.director.view', cat: 'Portal', desc: 'Access Director Executive Dashboard Portal', stepUp: false },
  { code: 'portal.vice_director.view', cat: 'Portal', desc: 'Access Vice Director Operations Portal', stepUp: false },
  { code: 'messaging.use', cat: 'Communication', desc: 'Send and receive direct messages within role scope', stepUp: false },
  { code: 'academics.timetable.view', cat: 'Academics', desc: 'View subject timetable and lesson slots', stepUp: false },
  { code: 'academics.timetable.manage', cat: 'Academics', desc: 'Create and edit timetable slots and room assignments', stepUp: false },
  { code: 'academics.report_cards.view', cat: 'Academics', desc: 'View published student report cards', stepUp: false },
  { code: 'academics.attendance.mark', cat: 'Attendance', desc: 'Record student daily attendance', stepUp: false },
  { code: 'academics.early_warning.manage', cat: 'Academics', desc: 'Create and review early warning interventions', stepUp: false },
  { code: 'finance.payments.collect', cat: 'Finance', desc: 'Record fee payments and issue receipts', stepUp: false },
  { code: 'finance.invoices.view_own', cat: 'Finance', desc: 'View fee invoices for assigned students', stepUp: false },
  { code: 'security_soc.overview.view', cat: 'Security', desc: 'View SOC security event overview', stepUp: false },
];

const ROLE_PERMISSION_GRANTS: Record<string, string[]> = {
  DIRECTOR: [
    'portal.director.view',
    'portal.governance.view',
    'portal.academic_affairs.view',
    'academics.curriculum.manage',
    'grades_sections.view',
    'portal.department.view',
    'portal.grade_section.view',
    'portal.exam.view',
    'portal.attendance.view',
    'portal.library.view',
    'portal.laboratory.view',
    'portal.hr.view',
    'portal.procurement.view',
    'portal.discipline.view',
    'portal.ict.view',
    'portal.clubs.view',
    'portal.transport.view',
    'portal.facilities.view',
    'portal.qa.view',
    'workflows.use',
    'messaging.use',
    'files.upload',
  ],
  VICE_DIRECTOR: [
    'portal.vice_director.view',
    'portal.governance.view',
    'governance.manage',
    'portal.academic_affairs.view',
    'academics.curriculum.manage',
    'portal.grade_section.view',
    'portal.exam.view',
    'portal.attendance.view',
    'attendance.staff.manage',
    'portal.discipline.view',
    'portal.qa.view',
    'workflows.use',
    'messaging.use',
    'files.upload',
  ],
  GOVERNANCE: [
    'portal.governance.view',
    'governance.manage',
    'governance.view',
    'strategic_planning.view',
    'meetings.view',
    'compliance.view',
    'school_profile.view',
    'workflows.use',
    'messaging.use',
  ],
  ACADEMIC_AFFAIRS: [
    'portal.academic_affairs.view',
    'academics.curriculum.manage',
    'academic_reports.view',
    'academic_workflows.review',
    'grades_sections.view',
    'academics.timetable.view',
    'academics.timetable.manage',
    'academics.report_cards.view',
    'academics.early_warning.manage',
    'school_profile.view',
    'workflows.use',
    'messaging.use',
    'files.upload',
  ],
  REGISTRAR: ['portal.registrar.view', 'workflows.use', 'messaging.use', 'files.upload'],
  TEACHER: ['portal.teacher.view', 'workflows.use', 'messaging.use', 'files.upload'],
  DEPARTMENT_HEAD: [
    'portal.department.view',
    'academics.curriculum.manage',
    'academic_reports.view',
    'teacher_records.view_authorized',
    'academics.timetable.view',
    'academics.report_cards.view',
    'school_profile.view',
    'workflows.use',
    'messaging.use',
  ],
  GRADE_HEAD: [
    'portal.grade_section.view',
    'grades_sections.view',
    'student_records.view_authorized',
    'attendance_reports.view',
    'academics.early_warning.manage',
    'school_profile.view',
    'workflows.use',
    'messaging.use',
  ],
  STUDENT: [
    'portal.student.view',
    'workflows.use',
    'files.upload',
    'library.borrow_view',
    'messaging.use',
    'academics.timetable.view',
  ],
  PARENT: [
    'portal.parent.view',
    'workflows.use',
    'library.borrow_view',
    'messaging.use',
  ],
  EXAM_COORDINATOR: [
    'portal.exam.view',
    'exams.rooms.manage',
    'workflows.use',
    'messaging.use',
    'files.upload',
  ],
  ATTENDANCE_OFFICER: [
    'portal.attendance.view',
    'attendance.staff.manage',
    'attendance_reports.view',
    'academics.attendance.mark',
    'grades_sections.view',
    'student_records.view_authorized',
    'school_profile.view',
    'workflows.use',
    'messaging.use',
  ],
  LIBRARIAN: ['portal.library.view', 'portal.librarian.view', 'library.manage', 'library.borrow_view', 'student_records.view_authorized', 'school_profile.view', 'workflows.use', 'messaging.use'],
  LAB_TECHNICIAN: [
    'portal.laboratory.view',
    'laboratory.manage',
    'laboratory.view',
    'grades_sections.view',
    'school_profile.view',
    'workflows.use',
    'messaging.use',
  ],
  FINANCE_OFFICER: ['portal.finance.view', 'workflows.use', 'messaging.use', 'files.upload'],
  CASHIER: [
    'portal.cashier.view',
    'cashier.shift.manage',
    'finance.payments.collect',
    'finance.invoices.view_own',
    'student_records.view_authorized',
    'school_profile.view',
    'workflows.use',
    'messaging.use',
  ],
  HR_MANAGER: [
    'portal.hr.view',
    'hr.records.manage',
    'hr_overview.view',
    'workflows.use',
    'messaging.use',
  ],
  PROCUREMENT_OFFICER: [
    'portal.procurement.view',
    'procurement.manage',
    'procurement.review',
    'inventory.view',
    'school_profile.view',
    'workflows.use',
    'messaging.use',
  ],
  NURSE: [
    'portal.health.view',
    'health.records.manage',
    'confidential_welfare.view',
    'welfare_summary.view',
    'student_records.view_authorized',
    'school_profile.view',
    'workflows.use',
    'messaging.use',
  ],
  COUNSELOR: [
    'portal.counseling.view',
    'counseling.manage',
    'confidential_welfare.view',
    'welfare_summary.view',
    'academics.early_warning.manage',
    'student_records.view_authorized',
    'school_profile.view',
    'workflows.use',
    'messaging.use',
  ],
  DISCIPLINE_OFFICER: [
    'portal.discipline.view',
    'discipline.manage',
    'discipline_summary.view',
    'student_records.view_authorized',
    'school_profile.view',
    'workflows.use',
    'messaging.use',
  ],
  ICT_COORDINATOR: [
    'portal.ict.view',
    'ict.manage',
    'ict.view',
    'school_profile.view',
    'workflows.use',
    'messaging.use',
  ],
  SPORTS_COORDINATOR: [
    'portal.clubs.view',
    'clubs.manage',
    'student_records.view_authorized',
    'school_profile.view',
    'workflows.use',
    'messaging.use',
  ],
  TRANSPORT_COORDINATOR: [
    'portal.transport.view',
    'transport.manage',
    'transport.view',
    'student_records.view_authorized',
    'school_profile.view',
    'workflows.use',
    'messaging.use',
  ],
  FACILITY_SECURITY_OFFICER: [
    'portal.facilities.view',
    'facilities.manage',
    'facilities.view',
    'school_profile.view',
    'workflows.use',
    'messaging.use',
  ],
  QA_OFFICER: [
    'portal.qa.view',
    'qa.evaluations.manage',
    'quality_assurance.view',
    'compliance.view',
    'departments.view',
    'academic_reports.view',
    'school_profile.view',
    'workflows.use',
    'messaging.use',
  ],
  SYSTEM_ADMIN: [
    'portal.system_admin.view',
    'system.settings.manage',
    'school_profile.view',
    'school_profile.update',
    'workflows.use',
    'messaging.use',
  ],
  SECURITY_OFFICER: [
    'portal.security_officer.view',
    'portal.facilities.view',
    'facilities.manage',
    'facilities.view',
    'school_profile.view',
    'workflows.use',
    'messaging.use',
  ],
  AUDITOR: [
    'portal.auditor.view',
    'audit_reports.view_authorized',
    'security_reports.view_authorized',
    'finance_reports.view',
    'school_profile.view',
  ],
};

const NEW_USER_ACCOUNTS = [
  { username: 'governance.aykel', email: 'governance@aykelmesenado.edu.et', fullName: 'Ato Mekonnen Tsegaye (PTSA Chair)', roleCode: 'GOVERNANCE', deptCode: 'QUALITY_ASSURANCE', ceiling: 'RESTRICTED', limit: 0 },
  { username: 'affairs.aykel', email: 'affairs@aykelmesenado.edu.et', fullName: 'W/ro Selamawit Abebe (Academic Affairs)', roleCode: 'ACADEMIC_AFFAIRS', deptCode: 'ACADEMIC_AFFAIRS', ceiling: 'RESTRICTED', limit: 0 },
  { username: 'dept.aykel', email: 'depthead@aykelmesenado.edu.et', fullName: 'Ato Solomon Baye (Dept Head - Natural Sci)', roleCode: 'DEPARTMENT_HEAD', deptCode: 'ACADEMIC_AFFAIRS', ceiling: 'INTERNAL', limit: 0 },
  { username: 'gradehead.aykel', email: 'gradehead@aykelmesenado.edu.et', fullName: 'W/ro Hiwot Workneh (Grade 10 Coordinator)', roleCode: 'GRADE_HEAD', deptCode: 'ACADEMIC_AFFAIRS', ceiling: 'INTERNAL', limit: 0 },
  { username: 'attendance.aykel', email: 'attendance@aykelmesenado.edu.et', fullName: 'W/ro Tigist Alemu (Attendance Head)', roleCode: 'ATTENDANCE_OFFICER', deptCode: 'ATTENDANCE', ceiling: 'INTERNAL', limit: 0 },
  { username: 'lab.aykel', email: 'lab@aykelmesenado.edu.et', fullName: 'W/ro Kidist Tadesse (Senior Lab Tech)', roleCode: 'LAB_TECHNICIAN', deptCode: 'LABORATORY', ceiling: 'INTERNAL', limit: 0 },
  { username: 'cashier.aykel', email: 'cashier@aykelmesenado.edu.et', fullName: 'W/ro Rahel Endale (School Cashier)', roleCode: 'CASHIER', deptCode: 'FINANCE', ceiling: 'INTERNAL', limit: 25000 },
  { username: 'procurement.aykel', email: 'procurement@aykelmesenado.edu.et', fullName: 'Ato Habtamu Fekadu (Procurement & Store)', roleCode: 'PROCUREMENT_OFFICER', deptCode: 'PROCUREMENT', ceiling: 'INTERNAL', limit: 40000 },
  { username: 'nurse.aykel', email: 'clinic@aykelmesenado.edu.et', fullName: 'Sr. Emebet Kassa (School Health Nurse)', roleCode: 'NURSE', deptCode: 'STUDENT_WELFARE', ceiling: 'TOP_SECRET_SAFEGUARDING', limit: 0 },
  { username: 'discipline.aykel', email: 'discipline@aykelmesenado.edu.et', fullName: 'Ato Getnet Assefa (Discipline Coordinator)', roleCode: 'DISCIPLINE_OFFICER', deptCode: 'STUDENT_WELFARE', ceiling: 'INTERNAL', limit: 0 },
  { username: 'ict.aykel', email: 'ict@aykelmesenado.edu.et', fullName: 'Ato Yohannes Desta (ICT Coordinator)', roleCode: 'ICT_COORDINATOR', deptCode: 'ICT', ceiling: 'INTERNAL', limit: 0 },
  { username: 'clubs.aykel', email: 'clubs@aykelmesenado.edu.et', fullName: 'Coach Bereket Mulu (Sports & Clubs)', roleCode: 'SPORTS_COORDINATOR', deptCode: 'STUDENT_WELFARE', ceiling: 'INTERNAL', limit: 0 },
  { username: 'transport.aykel', email: 'transport@aykelmesenado.edu.et', fullName: 'Ato Tesfaw Kebede (Transport Coordinator)', roleCode: 'TRANSPORT_COORDINATOR', deptCode: 'FACILITIES', ceiling: 'INTERNAL', limit: 0 },
  { username: 'facilities.aykel', email: 'facilities@aykelmesenado.edu.et', fullName: 'Ato Kassahun Belay (Campus Facilities & Security)', roleCode: 'FACILITY_SECURITY_OFFICER', deptCode: 'FACILITIES', ceiling: 'INTERNAL', limit: 0 },
  { username: 'qa.aykel', email: 'qa@aykelmesenado.edu.et', fullName: 'W/ro Genet Hailu (Quality Assurance)', roleCode: 'QA_OFFICER', deptCode: 'QUALITY_ASSURANCE', ceiling: 'INTERNAL', limit: 0 },
  // Wave 1 fix: accounts for roles that had no seeded user
  { username: 'librarian.aykel', email: 'library@aykelmesenado.edu.et', fullName: 'Ato Getachew Worku (Head Librarian)', roleCode: 'LIBRARIAN', deptCode: 'LIBRARY', ceiling: 'INTERNAL', limit: 0 },
  { username: 'security.aykel', email: 'security@aykelmesenado.edu.et', fullName: 'Ato Fentahun Girma (Campus Security Officer)', roleCode: 'SECURITY_OFFICER', deptCode: 'FACILITIES', ceiling: 'INTERNAL', limit: 0 },
  { username: 'auditor.aykel', email: 'auditor@aykelmesenado.edu.et', fullName: 'Ato Tesfaye Mamo (Internal Auditor)', roleCode: 'AUDITOR', deptCode: 'FINANCE', ceiling: 'RESTRICTED', limit: 0 },
];

export async function ensureEnterpriseSeedData(db: DbClient, schoolId: string): Promise<void> {
  await runEnterpriseMigrations(db);

  // 1. Roles & Permissions
  for (const r of EXTRA_ENTERPRISE_ROLES) {
    await db.query(
      `INSERT INTO roles (code, name, description, is_privileged, max_approval_limit_etb)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (code) DO NOTHING`,
      [r.code, r.name, r.desc, r.priv, r.limit]
    );
  }

  for (const p of EXTRA_ENTERPRISE_PERMISSIONS) {
    await db.query(
      `INSERT INTO permissions (code, category, description, requires_step_up)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (code) DO NOTHING`,
      [p.code, p.cat, p.desc, p.stepUp]
    );
  }

  const rolesRes = await db.query<{ id: string; code: string }>(`SELECT id, code FROM roles`);
  const roleMap = new Map(rolesRes.rows.map((r) => [r.code, r.id]));
  const permsRes = await db.query<{ id: string; code: string }>(`SELECT id, code FROM permissions`);
  const permMap = new Map(permsRes.rows.map((p) => [p.code, p.id]));

  for (const [roleCode, permCodes] of Object.entries(ROLE_PERMISSION_GRANTS)) {
    const roleId = roleMap.get(roleCode);
    if (!roleId) continue;
    const ceiling =
      roleCode === 'DIRECTOR' || roleCode === 'VICE_DIRECTOR' || roleCode === 'GOVERNANCE' || roleCode === 'ACADEMIC_AFFAIRS'
        ? 'RESTRICTED'
        : roleCode === 'COUNSELOR' || roleCode === 'NURSE'
          ? 'TOP_SECRET_SAFEGUARDING'
          : 'INTERNAL';
    for (const permCode of permCodes) {
      const permId = permMap.get(permCode);
      if (!permId) continue;
      await db.query(
        `INSERT INTO role_permissions (role_id, permission_id, max_classification)
         VALUES ($1, $2, $3)
         ON CONFLICT (role_id, permission_id) DO NOTHING`,
        [roleId, permId, ceiling]
      );
    }
  }

  // Ensure SYSTEM_ADMIN gets data_classification_ceiling='INTERNAL' if still 'RESTRICTED' while keeping confidential tables isolated
  const deptRes = await db.query<{ id: string; code: string }>(
    `SELECT id, code FROM departments WHERE school_id = $1`,
    [schoolId]
  );
  const deptMap = new Map(deptRes.rows.map((d) => [d.code, d.id]));

  // 2. Idempotently provision new role accounts (NEVER alter director.aykel or existing users!)
  const defaultPass = process.env.SEED_STAFF_PASSWORD || 'Amhsms#Staff2026!Pass';
  let passHash: string | null = null;
  const getHash = async () => {
    if (!passHash) passHash = await hashPassword(defaultPass);
    return passHash;
  };

  const provisionedUsers = new Map<string, string>();
  for (const spec of NEW_USER_ACCOUNTS) {
    const existing = await db.query<{ id: string }>(
      `SELECT id FROM users WHERE school_id = $1 AND username = $2`,
      [schoolId, spec.username]
    );
    if (existing.rows[0]) {
      provisionedUsers.set(spec.username, existing.rows[0].id);
      continue;
    }
    const roleId = roleMap.get(spec.roleCode);
    if (!roleId) continue;
    const h = await getHash();
    const ins = await db.query<{ id: string }>(
      `INSERT INTO users (
         school_id, username, email, full_name, role_id, department_id,
         password_hash, mfa_enabled, approval_limit_etb, data_classification_ceiling
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, false, $8, $9)
       RETURNING id`,
      [
        schoolId,
        spec.username,
        spec.email,
        spec.fullName,
        roleId,
        deptMap.get(spec.deptCode) ?? null,
        h,
        spec.limit,
        spec.ceiling,
      ]
    );
    const uid = ins.rows[0]!.id;
    await db.query(`INSERT INTO password_history (user_id, password_hash) VALUES ($1, $2)`, [uid, h]);
    provisionedUsers.set(spec.username, uid);
  }

  // Ensure every user has a user_profiles row cleanly
  await db.query(
    `INSERT INTO user_profiles (user_id)
     SELECT id FROM users WHERE school_id = $1
     ON CONFLICT (user_id) DO NOTHING`,
    [schoolId]
  );

  // Lookup key shared actors
  const keyUsers = await db.query<{ id: string; username: string }>(
    `SELECT id, username FROM users WHERE school_id = $1`,
    [schoolId]
  );
  const userByName = new Map(keyUsers.rows.map((u) => [u.username, u.id]));
  const fallbackActorId =
    userByName.get('sysadmin.aykel') ??
    userByName.get('registrar.aykel') ??
    keyUsers.rows[0]?.id;
  if (!fallbackActorId) return;

  // 3. Seed Ethiopian Config & Scale Tables idempotently
  const settingsCheck = await db.query<{ c: number }>(
    `SELECT COUNT(*)::int AS c FROM system_settings WHERE school_id = $1`,
    [schoolId]
  );
  if ((settingsCheck.rows[0]?.c ?? 0) === 0) {
    const defaultSettings = [
      ['academic.current_year_ec', '2018 E.C.', 'ACADEMIC', true],
      ['academic.admissions_year_ec', '2019 E.C.', 'ACADEMIC', true],
      ['academic.passing_score_pct', '50', 'ACADEMIC', true],
      ['localization.timezone', 'Africa/Addis_Ababa', 'LOCALIZATION', true],
      ['localization.default_calendar', 'ETHIOPIAN', 'LOCALIZATION', true],
      ['security.session_idle_minutes', '15', 'SECURITY', false],
      ['security.step_up_threshold_etb', '50000', 'SECURITY', false],
    ] as const;
    for (const [k, v, cat, isPub] of defaultSettings) {
      await db.query(
        `INSERT INTO system_settings (school_id, setting_key, setting_value, category, is_public, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING`,
        [schoolId, k, v, cat, isPub, fallbackActorId]
      );
    }

    const gradeScales = [
      ['A+', 90, 100, 4.0, 'Distinction (Top Percentile)'],
      ['A', 85, 89.99, 4.0, 'Excellent'],
      ['A-', 80, 84.99, 3.75, 'Very High Competence'],
      ['B+', 75, 79.99, 3.5, 'Very Good'],
      ['B', 70, 74.99, 3.0, 'Good'],
      ['B-', 65, 69.99, 2.75, 'Above Average'],
      ['C+', 60, 64.99, 2.5, 'Satisfactory'],
      ['C', 50, 59.99, 2.0, 'Minimum Passing Standard'],
      ['D', 40, 49.99, 1.0, 'Remedial / Conditional'],
      ['F', 0, 39.99, 0.0, 'Failing — Reassessment Required'],
    ] as const;
    for (const [letter, minS, maxS, gp, desc] of gradeScales) {
      await db.query(
        `INSERT INTO moe_grade_scales (school_id, letter_grade, min_score, max_score, grade_point, description)
         VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING`,
        [schoolId, letter, minS, maxS, gp, desc]
      );
    }

    const absentReasons = [
      ['SICK', 'Medical / Clinic Excused', true],
      ['FAMILY', 'Family Emergency Notice', true],
      ['TRANSIT', 'Woreda Transport Delay', true],
      ['OFFICIAL_DUTY', 'School Club / Olympiad Representation', true],
      ['UNEXCUSED', 'Unexcused Absence', false],
    ] as const;
    for (const [code, label, excused] of absentReasons) {
      await db.query(
        `INSERT INTO absent_reasons (school_id, code, label, excused_default)
         VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
        [schoolId, code, label, excused]
      );
    }

    const leaveTypes = [
      ['ANNUAL', 'Annual Statutory Leave (MoE)', 20, true],
      ['SICK', 'Medical / Sick Leave', 15, true],
      ['MATERNITY', 'Maternity / Paternity Leave', 120, true],
      ['STUDY', 'Teacher CPD / Study Leave', 10, true],
      ['BEREAVEMENT', 'Family Bereavement Leave', 5, false],
    ] as const;
    for (const [code, name, days, reqApp] of leaveTypes) {
      await db.query(
        `INSERT INTO leave_types (school_id, code, name, annual_days, requires_approval)
         VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
        [schoolId, code, name, days, reqApp]
      );
    }

    const customFields = [
      ['STUDENT', 'woreda_kebele_code', 'Kebele / Woreda Residence Code', 'TEXT', false, []],
      ['STUDENT', 'blood_group', 'Emergency Blood Group', 'SELECT', false, ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']],
      ['ADMISSION', 'guardian_relation_id', 'Guardian National ID Type', 'SELECT', false, ['Fayda Digital ID', 'Kebele ID', 'Passport']],
    ] as const;
    for (const [et, fk, lbl, ft, reqd, opts] of customFields) {
      await db.query(
        `INSERT INTO custom_fields (school_id, entity_type, field_key, label, field_type, required, options_json)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb) ON CONFLICT DO NOTHING`,
        [schoolId, et, fk, lbl, ft, reqd, JSON.stringify(opts)]
      );
    }
  }

  // Reference existing sample IDs for initial operational records
  const staffRows = (
    await db.query<{ id: string; employee_code: string; full_name: string; staff_category: string }>(
      `SELECT id, employee_code, full_name, staff_category FROM teachers_staff WHERE school_id = $1 ORDER BY employee_code LIMIT 10`,
      [schoolId]
    )
  ).rows;
  const studentRows = (
    await db.query<{ id: string; student_code: string; full_name: string; section_id: string }>(
      `SELECT id, student_code, full_name, section_id FROM students WHERE school_id = $1 ORDER BY student_code LIMIT 10`,
      [schoolId]
    )
  ).rows;
  const sectionRows = (
    await db.query<{ id: string; name: string }>(
      `SELECT id, name FROM sections WHERE school_id = $1 ORDER BY name LIMIT 6`,
      [schoolId]
    )
  ).rows;
  const subjectRows = (
    await db.query<{ id: string; code: string; name: string }>(
      `SELECT id, code, name FROM subjects WHERE school_id = $1 ORDER BY code LIMIT 6`,
      [schoolId]
    )
  ).rows;
  const examRows = (
    await db.query<{ id: string; title: string; scheduled_date: string }>(
      `SELECT id, title, scheduled_date::text FROM examinations WHERE school_id = $1 LIMIT 3`,
      [schoolId]
    )
  ).rows;

  const primaryTeacher = staffRows.find((s) => s.staff_category === 'TEACHER') ?? staffRows[0];
  const secondaryTeacher = staffRows.find((s) => s.staff_category === 'TEACHER' && s.id !== primaryTeacher?.id) ?? primaryTeacher;

  // 4. Governance Meetings, Lesson Plans, HR Contracts, Vendors, Inventory
  const govCheck = await db.query<{ c: number }>(
    `SELECT COUNT(*)::int AS c FROM governance_meetings WHERE school_id = $1`,
    [schoolId]
  );
  if ((govCheck.rows[0]?.c ?? 0) === 0 && primaryTeacher && studentRows[0] && sectionRows[0] && subjectRows[0]) {
    const govUserId = userByName.get('governance.aykel') ?? fallbackActorId;
    const hrUserId = userByName.get('hr.aykel') ?? fallbackActorId;
    const affairsUserId = userByName.get('affairs.aykel') ?? fallbackActorId;
    const labUserId = userByName.get('lab.aykel') ?? fallbackActorId;
    const ictUserId = userByName.get('ict.aykel') ?? fallbackActorId;
    const discUserId = userByName.get('discipline.aykel') ?? fallbackActorId;
    const qaUserId = userByName.get('qa.aykel') ?? fallbackActorId;
    const facUserId = userByName.get('facilities.aykel') ?? fallbackActorId;
    const nurseUserId = userByName.get('nurse.aykel') ?? fallbackActorId;
    const counselorUserId = userByName.get('counselor.aykel') ?? fallbackActorId;

    await db.query(
      `INSERT INTO governance_meetings (school_id, meeting_code, title, meeting_type, scheduled_date, ethiopian_date, quorum_present, resolution_summary, status, created_by)
       VALUES
       ($1, 'GOV-MTG-2018-01', 'Semester 2 PTSA & Academic Standards Review', 'PTSA_BOARD', '2026-12-10', 'Tahsas 1, 2018 E.C.', 14, 'Approved Grade 12 Natural & Social mock exam supervision plan and lab reagent procurement priority.', 'RATIFIED', $2),
       ($1, 'GOV-MTG-2018-02', 'Q4 Infrastructure & Safeguarding Oversight', 'EXECUTIVE_CABINET', '2026-12-18', 'Tahsas 9, 2018 E.C.', 9, 'Scheduled quarterly solar inverter maintenance check and RLS data compliance review.', 'SCHEDULED', $2)`,
      [schoolId, govUserId]
    );

    await db.query(
      `INSERT INTO lesson_plans (school_id, teacher_id, section_id, subject_id, unit_title, lesson_topic, ethiopian_week, objectives, activities, homework_notes, status, reviewed_by, review_comment)
       VALUES
       ($1, $2, $3, $4, 'Unit 4: Mechanics & Newton Laws', 'Conservation of Momentum & Collisions', 'Tahsas Week 2, 2018 E.C.', 'Derive impulse-momentum theorem and solve 2-body collision problems.', 'Interactive air-track demonstration + small-group numerical problem drill.', 'Complete Textbook Ch.4 Ex 4.2 #1–8', 'SUBMITTED', NULL, NULL),
       ($1, $2, $3, $4, 'Unit 3: Electromagnetism Basics', 'Ohm Law & Kirchhoff Circuit Analysis', 'Hidar Week 4, 2018 E.C.', 'Construct series/parallel circuits and verify current divider rules.', 'Lab bench circuit verification and quiz check.', 'Submit circuit diagram worksheet.', 'APPROVED', $5, 'Strong lab alignment approved for Semester 2.')`,
      [schoolId, primaryTeacher.id, sectionRows[0].id, subjectRows[0].id, affairsUserId]
    );

    if (examRows[0]) {
      await db.query(
        `INSERT INTO exam_room_allocations (school_id, examination_id, section_id, room_code, exam_date, session_slot, invigilator_teacher_id, seat_capacity)
         VALUES ($1, $2, $3, 'HALL-A1', $4::date, 'MORNING_0830', $5, 45)
         ON CONFLICT DO NOTHING`,
        [schoolId, examRows[0].id, sectionRows[0].id, examRows[0].scheduled_date.slice(0, 10), primaryTeacher.id]
      );
    }

    for (const [idx, st] of staffRows.slice(0, 5).entries()) {
      await db.query(
        `INSERT INTO staff_contracts (school_id, staff_id, contract_type, base_salary_etb, taxable_allowance_etb, start_date, status)
         VALUES ($1, $2, 'PERMANENT_MOE', $3, $4, '2024-09-12', 'ACTIVE')`,
        [schoolId, st.id, 9200 + idx * 900, 1200]
      );
    }
    await db.query(
      `INSERT INTO hr_appraisals (school_id, staff_id, evaluator_user_id, period_label, rating_score, cpd_hours_completed, strengths, recommendations)
       VALUES ($1, $2, $3, '2018 E.C. Semester 1', 4.65, 24, 'Strong continuous assessment turnaround and student mentoring.', 'Lead peer demonstration lesson on lab inquiry.')`,
      [schoolId, primaryTeacher.id, hrUserId]
    );

    await db.query(
      `INSERT INTO vendors (school_id, vendor_code, name, category, tin_number, phone, email, status)
       VALUES
       ($1, 'VEND-GD-01', 'Gondar Scientific & Lab Supplies PLC', 'LABORATORY', '0049218723', '+251-58-111-4420', 'sales@gondarsci.example.et', 'APPROVED'),
       ($1, 'VEND-ET-02', 'Abay Educational Stationery & ICT Ltd', 'ICT_STATIONERY', '0051829941', '+251-58-222-8810', 'bids@abayedu.example.et', 'APPROVED')`,
      [schoolId]
    );
    await db.query(
      `INSERT INTO inventory_items (school_id, item_code, name, category, unit, quantity_on_hand, reorder_level, unit_cost_etb, location)
       VALUES
       ($1, 'INV-CHALK-01', 'Dustless White Chalk Cartons', 'CLASSROOM_SUPPLY', 'Box', 48, 15, 240.00, 'Main Store Rack A'),
       ($1, 'INV-A4-02', 'A4 Examination Duplicating Paper', 'EXAM_SUPPLY', 'Ream', 120, 30, 580.00, 'Exam Store Vault'),
       ($1, 'INV-SOLAR-03', '12V Solar Inverter AGM Battery', 'FACILITIES', 'Unit', 6, 2, 18500.00, 'Power Room')`,
      [schoolId]
    );

    await db.query(
      `INSERT INTO lab_equipment (school_id, lab_name, asset_code, item_name, item_type, quantity, min_threshold, expiry_date, hazard_class, status)
       VALUES
       ($1, 'PHYSICS_LAB', 'LAB-PHY-001', 'Digital Optical Bench & Lenses Kit', 'EQUIPMENT', 12, 4, NULL, 'LOW', 'OPERATIONAL'),
       ($1, 'CHEMISTRY_LAB', 'LAB-CHM-002', 'Hydrochloric Acid (1M Titration Grade)', 'CHEMICAL', 8, 5, '2027-06-30', 'CORROSIVE', 'OPERATIONAL'),
       ($1, 'BIOLOGY_LAB', 'LAB-BIO-003', 'Compound Binocular Microscopes', 'EQUIPMENT', 18, 6, NULL, 'LOW', 'OPERATIONAL')`,
      [schoolId]
    );
    await db.query(
      `INSERT INTO lab_bookings (school_id, lab_name, section_id, teacher_id, booking_date, period_number, topic, status)
       VALUES ($1, 'PHYSICS_LAB', $2, $3, '2026-12-17', 3, 'Hooke Law & Spring Constant Verification', 'CONFIRMED')
       ON CONFLICT DO NOTHING`,
      [schoolId, sectionRows[0].id, primaryTeacher.id]
    );
    await db.query(
      `INSERT INTO lab_incidents (school_id, lab_name, severity, description, action_taken, reported_by)
       VALUES ($1, 'CHEMISTRY_LAB', 'MINOR', 'Two 250mL Erlenmeyer flasks cracked during glassware sanitization.', 'Safely disposed in sharps/glass bin and inventory updated.', $2)`,
      [schoolId, labUserId]
    );

    await db.query(
      `INSERT INTO ict_assets (school_id, asset_tag, room_name, device_type, status, specs)
       VALUES
       ($1, 'ICT-PC-L1-01', 'ICT Lab 1', 'Desktop Workstation', 'OPERATIONAL', 'Core i5 / 16GB RAM / Ubuntu LTS'),
       ($1, 'ICT-RTR-MAIN', 'Server Closet', 'Campus Fiber Router', 'OPERATIONAL', 'Dual-WAN Managed Gateway'),
       ($1, 'ICT-PRJ-H1', 'Grade 12 Wing', 'Smart Projector', 'DEGRADED', 'HDMI port loose — scheduled cable replacement')`,
      [schoolId]
    );
    await db.query(
      `INSERT INTO ict_tickets (school_id, ticket_code, requester_user_id, title, priority, status, assigned_to)
       VALUES ($1, 'ICT-TK-2018-01', $2, 'Projector HDMI adapter intermittent signal in Room 12N-A', 'MEDIUM', 'IN_PROGRESS', $3)`,
      [schoolId, userByName.get('teacher.aykel') ?? fallbackActorId, ictUserId]
    );

    const clubsIns = await db.query<{ id: string }>(
      `INSERT INTO clubs_activities (school_id, code, name, category, advisor_teacher_id, meeting_day, meeting_time, room_location, max_members, status)
       VALUES
       ($1, 'CLUB-STEM-01', 'Aykel Science & Robotics Innovation Club', 'STEM', $2, 'WED', '15:30 EAT', 'Physics Lab', 40, 'ACTIVE'),
       ($1, 'CLUB-FOOT-02', 'AMHSMS Varsity Athletics & Football', 'SPORTS', $3, 'FRI', '16:00 EAT', 'Main Field', 50, 'ACTIVE'),
       ($1, 'CLUB-ENV-03', 'Chilga Green Campus & Climate Club', 'ENVIRONMENT', $2, 'THU', '15:30 EAT', 'Botany Garden', 35, 'ACTIVE')
       RETURNING id`,
      [schoolId, primaryTeacher.id, secondaryTeacher?.id ?? primaryTeacher.id]
    );
    if (clubsIns.rows[0] && studentRows[0]) {
      await db.query(
        `INSERT INTO club_memberships (club_id, student_id, role_in_club) VALUES ($1, $2, 'MEMBER') ON CONFLICT DO NOTHING`,
        [clubsIns.rows[0].id, studentRows[0].id]
      );
    }

    const vehIns = await db.query<{ id: string }>(
      `INSERT INTO transport_vehicles (school_id, plate_number, model, capacity, driver_name, driver_phone, inspection_expires_at, status)
       VALUES
       ($1, 'ET-AMH-4012', 'Isuzu NPR School Bus', 45, 'Ato Tadesse Mengistu', '+251-918-445511', '2027-08-30', 'ACTIVE'),
       ($1, 'ET-AMH-4019', 'Toyota HiAce Exam Shuttle', 14, 'Ato Endalkachew Bekele', '+251-918-445522', '2027-05-15', 'ACTIVE')
       RETURNING id`,
      [schoolId]
    );
    const routeIns = await db.query<{ id: string }>(
      `INSERT INTO transport_routes (school_id, route_code, route_name, stops_json, departure_time, vehicle_id)
       VALUES
       ($1, 'RTE-AYK-NORTH', 'Aykel Central -> Kebele 03 -> AMHSMS Gate', '["Aykel Menaharia","Kebele 02 Clinic","Kebele 03 Market","AMHSMS Main Gate"]'::jsonb, '07:10 EAT', $2),
       ($1, 'RTE-CHILGA-W', 'Chilga Road -> Seraba Junction -> AMHSMS Gate', '["Seraba Junction","Aykel Bridge","AMHSMS Main Gate"]'::jsonb, '07:20 EAT', $3)
       RETURNING id`,
      [schoolId, vehIns.rows[0]!.id, vehIns.rows[1]!.id]
    );
    if (routeIns.rows[0] && studentRows[0]) {
      await db.query(
        `INSERT INTO transport_assignments (school_id, route_id, rider_type, student_id, stop_name)
         VALUES ($1, $2, 'STUDENT', $3, 'Kebele 02 Clinic')`,
        [schoolId, routeIns.rows[0].id, studentRows[0].id]
      );
    }

    await db.query(
      `INSERT INTO facility_visitor_logs (school_id, visitor_name, id_reference, purpose, host_name, badge_number, logged_by)
       VALUES ($1, 'Ato Bekele Worku (Woreda Education Supervisor)', 'KEB-CH-8841', 'Semester 2 School Inspection Review', 'W/ro Genet Hailu (QA)', 'VIS-014', $2)`,
      [schoolId, facUserId]
    );
    await db.query(
      `INSERT INTO facility_maintenance_tickets (school_id, ticket_code, building_area, issue_summary, priority, estimated_cost_etb, status, reported_by)
       VALUES ($1, 'FAC-MT-2018-04', 'Borehole Pump Station #1', 'Replace pressure gauge valve and check backup solar relay', 'HIGH', 14200, 'IN_PROGRESS', $2)`,
      [schoolId, facUserId]
    );

    const qaIns = await db.query<{ id: string }>(
      `INSERT INTO qa_inspections (school_id, inspection_code, moe_domain, department_id, score_level, findings, inspector_user_id, inspected_date)
       VALUES ($1, 'QA-SIP-2018-01', 'Domain 2: Learning & Teaching Environment', $2, 3, 'Lesson planning and continuous assessment pacing meet MoE Level 3 benchmark; lab glassware buffer recommended.', $3, '2026-12-05')
       RETURNING id`,
      [schoolId, deptMap.get('ACADEMIC_AFFAIRS') ?? null, qaUserId]
    );
    if (qaIns.rows[0]) {
      await db.query(
        `INSERT INTO qa_corrective_actions (school_id, inspection_id, action_title, owner_department_id, due_date, status, evidence_note)
         VALUES ($1, $2, 'Complete Chemistry Lab reagent reorder before Term 2 finals', $3, '2026-12-28', 'IN_PROGRESS', 'Procurement PR submitted with Lab Tech')`,
        [schoolId, qaIns.rows[0].id, deptMap.get('LABORATORY') ?? null]
      );
    }

    await db.query(
      `INSERT INTO discipline_incidents (school_id, incident_code, student_id, category, severity, description, action_taken, guardian_notified, referred_to_counselor, reported_by)
       VALUES
       ($1, 'DISC-2018-101', $2, 'ACADEMIC_HONOR', 'POSITIVE_MERIT', 'Assisted homeroom peer tutoring program in Mathematics for 4 weeks.', 'Certificate of civic merit logged.', true, false, $3),
       ($1, 'DISC-2018-102', $4, 'TARDINESS_PATTERN', 'MINOR', '3 consecutive late arrivals during morning shift assembly.', 'Verbal restorative advisement and guardian notice sent.', true, false, $3)`,
      [schoolId, studentRows[0].id, discUserId, studentRows[1]?.id ?? studentRows[0].id]
    );

    await db.query(
      `INSERT INTO student_medical_profiles (school_id, student_id, blood_group, allergy_flags, emergency_contact_phone, immunization_status, updated_by)
       VALUES ($1, $2, 'O+', 'Mild seasonal pollen rhinitis', '+251-918-778899', 'UP_TO_DATE', $3)
       ON CONFLICT DO NOTHING`,
      [schoolId, studentRows[0].id, nurseUserId]
    );
    await db.query(
      `INSERT INTO health_clinic_visits (school_id, student_id, classification, ethiopian_date, chief_complaint, clinical_assessment, treatment_given, disposition, nurse_user_id)
       VALUES ($1, $2, 'TOP_SECRET_SAFEGUARDING', 'Tahsas 4, 2018 E.C.', 'Mild dehydration headache after athletics practice', 'Afebrile, vitals stable; oral rehydration provided.', 'ORS hydration + 30 min clinic rest.', 'RETURN_TO_CLASS', $3)`,
      [schoolId, studentRows[0].id, nurseUserId]
    );
    await db.query(
      `INSERT INTO counseling_sessions (school_id, student_id, classification, ethiopian_date, referral_source, session_notes, follow_up_plan, counselor_user_id)
       VALUES ($1, $2, 'TOP_SECRET_SAFEGUARDING', 'Tahsas 5, 2018 E.C.', 'EARLY_WARNING_REFERRAL', 'Confidential academic stress and study-schedule support consultation.', 'Check in bi-weekly and coordinate Mathematics peer study group.', $3)`,
      [schoolId, studentRows[0].id, counselorUserId]
    );
    await db.query(
      `INSERT INTO student_accommodations (school_id, student_id, category, plan_summary, accommodations_json, created_by)
       VALUES ($1, $2, 'VISION_SEATING', 'Front-row board seating priority for visual clarity', '["Front row seating","Large print exam paper"]'::jsonb, $3)`,
      [schoolId, studentRows[0].id, counselorUserId]
    );
  }

  // Ensure DIRECTOR does not mandate MFA confirmation per user-confirmed policy, logging once if changed on existing DB
  const dirRoleUpd = await db.query<{ id: string }>(
    `UPDATE roles SET is_privileged = false WHERE code = 'DIRECTOR' AND is_privileged = true RETURNING id`
  );
  await db.query(
    `UPDATE mfa_challenges
     SET consumed_at = NOW()
     WHERE purpose = 'ENROLLMENT' AND consumed_at IS NULL
       AND user_id IN (
         SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id
         WHERE r.code = 'DIRECTOR' AND u.mfa_enabled = false
       )`
  );
  if (dirRoleUpd.rows[0]) {
    await appendAuditLog(db, {
      schoolId,
      actorUsername: 'system',
      actorRole: 'SYSTEM_ADMIN',
      action: 'DIRECTOR_MFA_REQUIREMENT_REMOVED',
      resourceType: 'roles',
      resourceId: dirRoleUpd.rows[0].id,
      outcome: 'SUCCESS',
      classification: 'RESTRICTED',
      metadata: { reason: 'User-confirmed policy update: password-only login for DIRECTOR' },
    });
  }

  await ensureI18nSeedData(db, schoolId);
}

const CORE_SYSTEM_LANGUAGES = [
  { code: 'en', name: 'English', nativeName: 'English', locale: 'en-ET', sortOrder: 1 },
  { code: 'am', name: 'Amharic', nativeName: 'አማርኛ', locale: 'am-ET', sortOrder: 2 },
  { code: 'om', name: 'Afaan Oromo', nativeName: 'Afaan Oromoo', locale: 'om-ET', sortOrder: 3 },
  { code: 'ti', name: 'Tigrinya', nativeName: 'ትግርኛ', locale: 'ti-ET', sortOrder: 4 },
  { code: 'so', name: 'Somali', nativeName: 'Af-Soomaali', locale: 'so-ET', sortOrder: 5 },
  { code: 'aa', name: 'Afar', nativeName: 'Qafar af', locale: 'aa-ET', sortOrder: 6 },
  { code: 'sid', name: 'Sidama', nativeName: 'Sidaamu Afoo', locale: 'sid-ET', sortOrder: 7 },
] as const;

// Specialized clinical, financial, legal, and cybersecurity terms in regional languages marked NEEDS_REVIEW
// so certified human translators can review and approve them without inventing speculative jargon.
const DOMAIN_REVIEW_SEED_ENTRIES: Array<{
  lang: string;
  ns: string;
  key: string;
  value: string;
  note: string;
}> = [
  {
    lang: 'om',
    ns: 'operations',
    key: 'medical.rlsBanner',
    value: 'Medical RLS Record — Certified Afaan Oromo review required',
    note: 'Medical clinical confidentiality & Row-Level Security terminology flagged for certified healthcare linguist review.',
  },
  {
    lang: 'ti',
    ns: 'operations',
    key: 'medical.rlsBanner',
    value: 'Medical RLS Record — Certified Tigrinya review required',
    note: 'Medical clinical confidentiality terminology flagged for certified healthcare translator verification.',
  },
  {
    lang: 'so',
    ns: 'operations',
    key: 'medical.rlsBanner',
    value: 'Diiwaanka Caafimaadka RLS — Dib-u-eegis Af-Soomaali la hubo ayaa loo baahan yahay',
    note: 'Clinical privacy & RLS statutory phrasing pending medical linguist sign-off.',
  },
  {
    lang: 'aa',
    ns: 'operations',
    key: 'medical.chiefComplaint',
    value: 'Chief Complaint (Certified Afar Medical Review Required)',
    note: 'Clinical triage terminology requires Afar health-officer terminology verification.',
  },
  {
    lang: 'sid',
    ns: 'operations',
    key: 'medical.chiefComplaint',
    value: 'Chief Complaint (Certified Sidama Medical Review Required)',
    note: 'Clinical triage terminology requires Sidama health-officer terminology verification.',
  },
  {
    lang: 'om',
    ns: 'academic',
    key: 'finance.payrollProclamation',
    value: 'Federal Income Tax & Pension (Proclamation Review Pending)',
    note: 'Legal statutory tax proclamation wording flagged for legal/finance bilingual verification.',
  },
  {
    lang: 'ti',
    ns: 'academic',
    key: 'finance.payrollProclamation',
    value: 'ግብሪ እቶትን ጡረታን — Legal Proclamation Tigrinya Review Pending',
    note: 'Statutory tax proclamation wording flagged for legal verification.',
  },
  {
    lang: 'so',
    ns: 'operations',
    key: 'security.socContainmentHold',
    value: 'Xannibaadda Amniga (Legal & SOC Terminologies Review Pending)',
    note: 'Cybersecurity incident containment & dual-control statutory term pending human verification.',
  },
  {
    lang: 'aa',
    ns: 'operations',
    key: 'security.socContainmentHold',
    value: 'SOC Security Containment Hold (Certified Afar Security Review Required)',
    note: 'Cybersecurity containment term preserved in English until certified Afar technical translation is approved.',
  },
  {
    lang: 'sid',
    ns: 'operations',
    key: 'security.socContainmentHold',
    value: 'SOC Security Containment Hold (Certified Sidama Security Review Required)',
    note: 'Cybersecurity containment term preserved in English until certified Sidama technical translation is approved.',
  },
];

export async function ensureI18nSeedData(db: DbClient, schoolId: string): Promise<void> {
  await runI18nMigrations(db);
  const existingDefault = await db.query<{ count: string }>(
    `SELECT COUNT(*)::text AS count FROM system_languages WHERE school_id = $1 AND is_default = true`,
    [schoolId]
  );
  const hasDefault = Number(existingDefault.rows[0]?.count ?? '0') > 0;

  for (const lang of CORE_SYSTEM_LANGUAGES) {
    await db.query(
      `INSERT INTO system_languages (
         school_id, code, name, native_name, locale, direction, calendar_default,
         font_family, is_core, is_enabled, is_default, fallback_code, sort_order
       ) VALUES ($1, $2, $3, $4, $5, 'ltr', 'ETHIOPIAN',
         'Noto Sans Ethiopic, Nyala, Ebrima, Inter, sans-serif', true, true, $6, 'en', $7)
       ON CONFLICT (school_id, code) DO NOTHING`,
      [
        schoolId,
        lang.code,
        lang.name,
        lang.nativeName,
        lang.locale,
        !hasDefault && lang.code === 'en',
        lang.sortOrder,
      ]
    );
  }

  for (const entry of DOMAIN_REVIEW_SEED_ENTRIES) {
    await db.query(
      `INSERT INTO system_translations (
         school_id, language_code, namespace, translation_key, translation_value, review_status, review_note
       ) VALUES ($1, $2, $3, $4, $5, 'NEEDS_REVIEW', $6)
       ON CONFLICT (school_id, language_code, namespace, translation_key) DO NOTHING`,
      [schoolId, entry.lang, entry.ns, entry.key, entry.value, entry.note]
    );
  }
}
