import { type DbClient, getDb, runMigrations, closeDb } from './connection.js';
import { hashPassword } from '../security/passwordPolicy.js';
import { encryptAesGcm } from '../security/crypto.js';
import { hashRecoveryCode } from '../security/totp.js';
import { appendAuditLog } from '../services/auditService.js';
import { gregorianToEthiopian } from '../utils/ethiopianCalendar.js';
import { ensureSocSeedData } from './socSeed.js';
import { ensureSchoolModulesSeedData } from './schoolModulesSeed.js';
import { ensureEnterpriseSeedData } from './enterpriseSeed.js';

export interface SeedCredentialsInfo {
  directorUsername: string;
  directorTotpSecret: string;
  directorRecoveryCodes: string[];
  schoolId: string;
}

const DEFAULT_DIRECTOR_PASS =
  process.env.SEED_DIRECTOR_PASSWORD || 'Amhsms#Dir2026!Secure';
const DEFAULT_STAFF_PASS =
  process.env.SEED_STAFF_PASSWORD || 'Amhsms#Staff2026!Pass';
const DEFAULT_DIRECTOR_TOTP_SECRET =
  process.env.SEED_DIRECTOR_TOTP_SECRET || 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';

export async function seedDatabase(db: DbClient): Promise<SeedCredentialsInfo> {
  // Check if school already seeded
  const existing = await db.query<{ id: string }>(
    `SELECT id FROM schools WHERE code = 'AMHS-ET-01'`
  );
  if (existing.rows[0]) {
    await ensureSocSeedData(db, existing.rows[0].id);
    await ensureSchoolModulesSeedData(db, existing.rows[0].id);
    await ensureEnterpriseSeedData(db, existing.rows[0].id);
    return {
      directorUsername: 'director.aykel',
      directorTotpSecret: DEFAULT_DIRECTOR_TOTP_SECRET,
      directorRecoveryCodes: [],
      schoolId: existing.rows[0].id,
    };
  }

  // 1. School Profile
  const schoolRes = await db.query<{ id: string }>(
    `INSERT INTO schools (
      code, name, region, zone, woreda, motto, mission, vision,
      established_year, phone, email, address, current_academic_year,
      current_term, calendar_mode, timezone, principal_name
    ) VALUES (
      'AMHS-ET-01',
      'Aykel Mesenado High School',
      'Amhara',
      'Central Gondar',
      'Chilga Woreda',
      'Knowledge, Integrity, and Service for Tomorrow',
      'Deliver equitable, high-quality secondary education in Ethiopia grounded in scientific inquiry, civic ethics, and student safeguarding.',
      'Be a center of academic excellence and holistic youth leadership in the Amhara Region by 2030.',
      1988,
      '+251-58-334-0112',
      'office@aykelmesenado.edu.et',
      'Aykel Town, Kebele 02, Chilga Woreda, Central Gondar, Ethiopia',
      '2018 E.C.',
      'Semester 2',
      'ETHIOPIAN',
      'Africa/Addis_Ababa',
      'Ato Tadele Mekonnen'
    ) RETURNING id`
  );
  const schoolId = schoolRes.rows[0]!.id;

  await db.query(
    `INSERT INTO academic_years (school_id, name, gregorian_span, start_date, end_date, current_term, is_active)
     VALUES ($1, '2018 E.C.', '2025/2026', '2025-09-11', '2026-07-05', 'Semester 2', true)`,
    [schoolId]
  );

  // 2. Roles
  const roleDefs = [
    { code: 'DIRECTOR', name: 'School Head / Director', desc: 'Executive head of Aykel Mesenado High School (password-only login per school configuration)', priv: false, limit: 250000 },
    { code: 'VICE_DIRECTOR', name: 'Vice Director', desc: 'Academic and administrative deputy', priv: true, limit: 75000 },
    { code: 'FINANCE_OFFICER', name: 'Finance Officer', desc: 'Manages school ledger and disbursements', priv: true, limit: 100000 },
    { code: 'HR_MANAGER', name: 'HR Manager', desc: 'Manages staff attendance, leave, and training', priv: false, limit: 0 },
    { code: 'EXAM_COORDINATOR', name: 'Exam Coordinator', desc: 'Oversees exam schedules and marks verification', priv: false, limit: 0 },
    { code: 'REGISTRAR', name: 'Registrar', desc: 'Maintains admissions, transfers, and student transcripts', priv: false, limit: 0 },
    { code: 'TEACHER', name: 'Teacher', desc: 'Classroom instruction and continuous assessment', priv: false, limit: 0 },
    { code: 'COUNSELOR', name: 'Student Counselor', desc: 'Safeguarding, health, and psychosocial support specialist', priv: true, limit: 0 },
    { code: 'SYSTEM_ADMIN', name: 'System Administrator', desc: 'Technical provisioning and infrastructure maintenance', priv: true, limit: 0 },
  ];

  const roleIds = new Map<string, string>();
  for (const r of roleDefs) {
    const res = await db.query<{ id: string }>(
      `INSERT INTO roles (code, name, description, is_privileged, max_approval_limit_etb)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [r.code, r.name, r.desc, r.priv, r.limit]
    );
    roleIds.set(r.code, res.rows[0]!.id);
  }

  // 3. Permissions (Section 5 complete set + restricted non-Director domains)
  const permDefs: Array<{ code: string; cat: string; desc: string; stepUp?: boolean }> = [
    { code: 'dashboard.view', cat: 'Executive', desc: 'View Director executive dashboard' },
    { code: 'school_profile.view', cat: 'Institution', desc: 'View school profile' },
    { code: 'school_profile.update', cat: 'Institution', desc: 'Update school profile metadata' },
    { code: 'governance.view', cat: 'Governance', desc: 'View school governance & board records' },
    { code: 'strategic_planning.view', cat: 'Governance', desc: 'View strategic improvement plans' },
    { code: 'academic_reports.view', cat: 'Academics', desc: 'View academic performance reports' },
    { code: 'academic_workflows.review', cat: 'Academics', desc: 'Review academic proposals and calendars' },
    { code: 'student_records.view_authorized', cat: 'Students', desc: 'View non-confidential student enrollment & performance' },
    { code: 'registrar_overview.view', cat: 'Students', desc: 'View admissions, transfers, and withdrawals' },
    { code: 'teacher_records.view_authorized', cat: 'Staff', desc: 'View teacher roster and workload' },
    { code: 'staff_records.view_authorized', cat: 'Staff', desc: 'View administrative staff records' },
    { code: 'hr_overview.view', cat: 'HR', desc: 'View HR summaries and training metrics' },
    { code: 'grades_sections.view', cat: 'Academics', desc: 'View grades and class sections' },
    { code: 'attendance_reports.view', cat: 'Attendance', desc: 'View student and staff attendance trends' },
    { code: 'examination_reports.view', cat: 'Examinations', desc: 'View examination schedules and results summaries' },
    { code: 'examination_results.approve_authorized', cat: 'Examinations', desc: 'Approve finalized examination results', stepUp: true },
    { code: 'budget.view', cat: 'Finance', desc: 'View annual school budget lines' },
    { code: 'budget.approve_authorized', cat: 'Finance', desc: 'Approve budget disbursements within delegated limit', stepUp: true },
    { code: 'finance_reports.view', cat: 'Finance', desc: 'View authorized financial income/expenditure summaries' },
    { code: 'procurement.review', cat: 'Operations', desc: 'Review procurement requests' },
    { code: 'procurement.approve_authorized', cat: 'Operations', desc: 'Approve procurement requests within limit' },
    { code: 'staff_leave.approve_authorized', cat: 'HR', desc: 'Approve or reject staff leave requests' },
    { code: 'departments.view', cat: 'Departments', desc: 'View all 13 operational departments' },
    { code: 'parent_relations.view', cat: 'Community', desc: 'View parent-teacher engagement summaries' },
    { code: 'welfare_summary.view', cat: 'Welfare', desc: 'View aggregated student welfare indicators' },
    { code: 'discipline_summary.view', cat: 'Welfare', desc: 'View aggregated disciplinary summaries' },
    { code: 'library.view', cat: 'Facilities', desc: 'View library utilization and inventory' },
    { code: 'laboratory.view', cat: 'Facilities', desc: 'View science laboratory readiness' },
    { code: 'inventory.view', cat: 'Operations', desc: 'View school assets and inventory' },
    { code: 'ict.view', cat: 'Operations', desc: 'View ICT labs and network operations' },
    { code: 'transport.view', cat: 'Operations', desc: 'View school transport operations' },
    { code: 'facilities.view', cat: 'Operations', desc: 'View campus security and maintenance' },
    { code: 'quality_assurance.view', cat: 'Quality', desc: 'View quality assurance indicators' },
    { code: 'meetings.view', cat: 'Governance', desc: 'View leadership meetings and action plans' },
    { code: 'compliance.view', cat: 'Quality', desc: 'View regulatory compliance checklist' },
    { code: 'announcements.create', cat: 'Communication', desc: 'Draft official announcements' },
    { code: 'announcements.publish', cat: 'Communication', desc: 'Publish official announcements' },
    { code: 'reports.view', cat: 'Reports', desc: 'View daily, weekly, term, and annual reports' },
    { code: 'reports.export_authorized', cat: 'Reports', desc: 'Export authorized PDF and Excel reports', stepUp: true },
    { code: 'audit_reports.view_authorized', cat: 'Security', desc: 'View audit logs and internal audit reports' },
    { code: 'security_reports.view_authorized', cat: 'Security', desc: 'View privileged security alerts and sessions' },
    { code: 'security_settings.manage', cat: 'Security', desc: 'Manage own MFA, sessions, and security configuration', stepUp: true },
    { code: 'delegated_authority.manage', cat: 'Governance', desc: 'Grant or revoke delegated authority', stepUp: true },
    { code: 'confidential_welfare.view', cat: 'Confidential', desc: 'Access raw counseling, health, and safeguarding case files', stepUp: true },
    { code: 'confidential_finance_secrets.view', cat: 'Confidential', desc: 'Access raw school bank signatory & account routing details', stepUp: true },
    { code: 'users.provision', cat: 'Admin', desc: 'Provision and manage user accounts', stepUp: true },
  ];

  const permIds = new Map<string, string>();
  for (const p of permDefs) {
    const res = await db.query<{ id: string }>(
      `INSERT INTO permissions (code, category, description, requires_step_up)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [p.code, p.cat, p.desc, Boolean(p.stepUp)]
    );
    permIds.set(p.code, res.rows[0]!.id);
  }

  // Grant authorized Director permissions ONLY (explicitly excluding confidential_welfare.view, confidential_finance_secrets.view, users.provision)
  const directorPermCodes = permDefs
    .map((p) => p.code)
    .filter(
      (c) =>
        c !== 'confidential_welfare.view' &&
        c !== 'confidential_finance_secrets.view' &&
        c !== 'users.provision'
    );

  const directorRoleId = roleIds.get('DIRECTOR')!;
  for (const code of directorPermCodes) {
    await db.query(
      `INSERT INTO role_permissions (role_id, permission_id, max_classification)
       VALUES ($1, $2, 'RESTRICTED')`,
      [directorRoleId, permIds.get(code)!]
    );
  }

  // Vice Director subset
  for (const code of [
    'dashboard.view',
    'school_profile.view',
    'academic_reports.view',
    'academic_workflows.review',
    'student_records.view_authorized',
    'teacher_records.view_authorized',
    'attendance_reports.view',
    'examination_reports.view',
    'departments.view',
    'announcements.create',
    'reports.view',
  ]) {
    await db.query(
      `INSERT INTO role_permissions (role_id, permission_id, max_classification)
       VALUES ($1, $2, 'INTERNAL')`,
      [roleIds.get('VICE_DIRECTOR')!, permIds.get(code)!]
    );
  }

  // Counselor gets confidential welfare access (and NOT Director dashboard)
  for (const code of ['welfare_summary.view', 'discipline_summary.view', 'confidential_welfare.view']) {
    const maxCls = code === 'confidential_welfare.view' ? 'TOP_SECRET_SAFEGUARDING' : 'RESTRICTED';
    await db.query(
      `INSERT INTO role_permissions (role_id, permission_id, max_classification)
       VALUES ($1, $2, $3)`,
      [roleIds.get('COUNSELOR')!, permIds.get(code)!, maxCls]
    );
  }

  // Finance Officer gets finance & confidential bank details
  for (const code of ['budget.view', 'finance_reports.view', 'procurement.review', 'confidential_finance_secrets.view']) {
    const maxCls = code === 'confidential_finance_secrets.view' ? 'CONFIDENTIAL' : 'RESTRICTED';
    await db.query(
      `INSERT INTO role_permissions (role_id, permission_id, max_classification)
       VALUES ($1, $2, $3)`,
      [roleIds.get('FINANCE_OFFICER')!, permIds.get(code)!, maxCls]
    );
  }

  // System Admin ONLY gets technical provisioning & security metadata (NO dashboard, NO confidential records)
  for (const code of ['users.provision', 'ict.view']) {
    await db.query(
      `INSERT INTO role_permissions (role_id, permission_id, max_classification)
       VALUES ($1, $2, 'INTERNAL')`,
      [roleIds.get('SYSTEM_ADMIN')!, permIds.get(code)!]
    );
  }

  // Teacher gets strictly limited classroom view (cannot access Director executive endpoints)
  await db.query(
    `INSERT INTO role_permissions (role_id, permission_id, max_classification)
     VALUES ($1, $2, 'PUBLIC')`,
    [roleIds.get('TEACHER')!, permIds.get('school_profile.view')!]
  );

  // 4. Departments (all 13 from Section 3.7)
  const deptDefs = [
    { code: 'ACADEMIC_AFFAIRS', name: 'Academic Affairs', head: 'W/ro Selamawit Abebe', staff: 14, perf: 89.4, alloc: 480000, util: 312000, summary: 'Curriculum pacing at 92% across Grades 9–12.' },
    { code: 'REGISTRAR', name: 'Registrar', head: 'Ato Birhanu Tesfaye', staff: 5, perf: 94.2, alloc: 165000, util: 118500, summary: 'Digital enrollment & Kebele transfer verification up to date.' },
    { code: 'EXAMINATION', name: 'Examination', head: 'Ato Melaku Girma', staff: 6, perf: 91.8, alloc: 220000, util: 159000, summary: 'Grade 12 national mock exam marking 88% verified.' },
    { code: 'ATTENDANCE', name: 'Attendance', head: 'W/ro Tigist Alemu', staff: 4, perf: 93.5, alloc: 95000, util: 64000, summary: 'Daily homeroom roll-call capture above 97% compliance.' },
    { code: 'FINANCE', name: 'Finance', head: 'Ato Dawit Kebede', staff: 6, perf: 95.1, alloc: 310000, util: 229000, summary: 'Q3 Woreda Treasury reconciliation completed cleanly.' },
    { code: 'HR', name: 'Human Resources', head: 'W/ro Meron Bekele', staff: 4, perf: 90.0, alloc: 180000, util: 121000, summary: 'Teacher CPD workshop attendance at 94%.' },
    { code: 'LIBRARY', name: 'Library', head: 'Ato Getachew Worku', staff: 4, perf: 88.7, alloc: 260000, util: 194000, summary: '14,820 textbooks cataloged; Grade 12 reference wing expanded.' },
    { code: 'LABORATORY', name: 'Laboratory', head: 'W/ro Kidist Tadesse', staff: 5, perf: 86.2, alloc: 390000, util: 245000, summary: 'Physics, Chemistry & Biology labs ready; reagents replenishment pending.' },
    { code: 'ICT', name: 'ICT & Technology', head: 'Ato Yohannes Desta', staff: 4, perf: 92.4, alloc: 450000, util: 325000, summary: '98% workstation uptime across 2 computer labs.' },
    { code: 'STUDENT_WELFARE', name: 'Student Welfare', head: 'W/ro Aster Lemma', staff: 4, perf: 91.0, alloc: 210000, util: 148000, summary: 'Peer mentoring & girls education retention initiative active.' },
    { code: 'PROCUREMENT', name: 'Procurement', head: 'Ato Habtamu Fekadu', staff: 3, perf: 87.5, alloc: 140000, util: 98000, summary: '3 competitive vendor bids evaluated under MoE guidelines.' },
    { code: 'FACILITIES', name: 'Facilities & Security', head: 'Ato Kassahun Belay', staff: 11, perf: 89.9, alloc: 520000, util: 389000, summary: 'Solar backup & water borehole preventive maintenance completed.' },
    { code: 'QUALITY_ASSURANCE', name: 'Quality Assurance', head: 'W/ro Genet Hailu', staff: 3, perf: 93.1, alloc: 150000, util: 102000, summary: 'Internal SIP evaluation score at Level 3+ target.' },
  ];

  const deptIds = new Map<string, string>();
  for (const d of deptDefs) {
    const res = await db.query<{ id: string }>(
      `INSERT INTO departments (
         school_id, code, name, head_name, staff_count, performance_score,
         budget_allocated_etb, budget_utilized_etb, summary
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
      [schoolId, d.code, d.name, d.head, d.staff, d.perf, d.alloc, d.util, d.summary]
    );
    deptIds.set(d.code, res.rows[0]!.id);
  }

  // 5. Users (Director + supporting officers + restricted roles for RBAC/ABAC testing)
  const directorHash = await hashPassword(DEFAULT_DIRECTOR_PASS);
  const staffHash = await hashPassword(DEFAULT_STAFF_PASS);

  const userRows = [
    {
      username: 'director.aykel',
      email: 'director@aykelmesenado.edu.et',
      fullName: 'Ato Tadele Mekonnen',
      roleCode: 'DIRECTOR',
      deptCode: 'ACADEMIC_AFFAIRS',
      hash: directorHash,
      mfaEnabled: false,
      totpSecret: null,
      limit: 250000,
      ceiling: 'RESTRICTED',
    },
    {
      username: 'vicedir.aykel',
      email: 'vicedirector@aykelmesenado.edu.et',
      fullName: 'W/ro Selamawit Abebe',
      roleCode: 'VICE_DIRECTOR',
      deptCode: 'ACADEMIC_AFFAIRS',
      hash: staffHash,
      mfaEnabled: true,
      totpSecret: encryptAesGcm('MFRGGZDFMZTWQ2LKNNWG23TPOBYG643T'),
      limit: 75000,
      ceiling: 'INTERNAL',
    },
    {
      username: 'finance.aykel',
      email: 'finance@aykelmesenado.edu.et',
      fullName: 'Ato Dawit Kebede',
      roleCode: 'FINANCE_OFFICER',
      deptCode: 'FINANCE',
      hash: staffHash,
      mfaEnabled: true,
      totpSecret: encryptAesGcm('NBSWY3DPFQQFO33SNRSCC43UNRSW4===') ,
      limit: 100000,
      ceiling: 'CONFIDENTIAL',
    },
    {
      username: 'hr.aykel',
      email: 'hr@aykelmesenado.edu.et',
      fullName: 'W/ro Meron Bekele',
      roleCode: 'HR_MANAGER',
      deptCode: 'HR',
      hash: staffHash,
      mfaEnabled: false,
      totpSecret: null,
      limit: 0,
      ceiling: 'INTERNAL',
    },
    {
      username: 'exam.aykel',
      email: 'exam@aykelmesenado.edu.et',
      fullName: 'Ato Melaku Girma',
      roleCode: 'EXAM_COORDINATOR',
      deptCode: 'EXAMINATION',
      hash: staffHash,
      mfaEnabled: false,
      totpSecret: null,
      limit: 0,
      ceiling: 'INTERNAL',
    },
    {
      username: 'counselor.aykel',
      email: 'counselor@aykelmesenado.edu.et',
      fullName: 'W/ro Aster Lemma',
      roleCode: 'COUNSELOR',
      deptCode: 'STUDENT_WELFARE',
      hash: staffHash,
      mfaEnabled: true,
      totpSecret: encryptAesGcm('ORSXG5DFMRSWY43PNZQXEZLOMNQXQ==='),
      limit: 0,
      ceiling: 'TOP_SECRET_SAFEGUARDING',
    },
    {
      username: 'sysadmin.aykel',
      email: 'sysadmin@aykelmesenado.edu.et',
      fullName: 'Ato Yohannes Desta',
      roleCode: 'SYSTEM_ADMIN',
      deptCode: 'ICT',
      hash: staffHash,
      mfaEnabled: true,
      totpSecret: encryptAesGcm('KRSXG5CTMVRXEZLUMNQXEZLOMNQXQ==='),
      limit: 0,
      ceiling: 'INTERNAL',
    },
    {
      username: 'teacher.aykel',
      email: 'teacher@aykelmesenado.edu.et',
      fullName: 'Ato Solomon Berhanu',
      roleCode: 'TEACHER',
      deptCode: 'ACADEMIC_AFFAIRS',
      hash: staffHash,
      mfaEnabled: false,
      totpSecret: null,
      limit: 0,
      ceiling: 'PUBLIC',
    },
  ];

  const userIds = new Map<string, string>();
  for (const u of userRows) {
    const res = await db.query<{ id: string }>(
      `INSERT INTO users (
         school_id, username, email, full_name, role_id, department_id,
         password_hash, mfa_enabled, mfa_enrolled_at, mfa_secret_encrypted,
         approval_limit_etb, data_classification_ceiling, phone
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, '+251-918-001122')
       RETURNING id`,
      [
        schoolId,
        u.username,
        u.email,
        u.fullName,
        roleIds.get(u.roleCode)!,
        deptIds.get(u.deptCode)!,
        u.hash,
        u.mfaEnabled,
        u.mfaEnabled ? new Date().toISOString() : null,
        u.totpSecret,
        u.limit,
        u.ceiling,
      ]
    );
    userIds.set(u.username, res.rows[0]!.id);
    await db.query(
      `INSERT INTO password_history (user_id, password_hash) VALUES ($1, $2)`,
      [res.rows[0]!.id, u.hash]
    );
  }

  const directorId = userIds.get('director.aykel')!;
  const viceDirectorId = userIds.get('vicedir.aykel')!;
  const directorRecoveryCodes = [
    'AMHS-91F2A-48B10',
    'AMHS-73C4D-19E22',
    'AMHS-55A8E-77C04',
    'AMHS-28B91-63D51',
    'AMHS-64E02-85A19',
    'AMHS-12D77-40F88',
  ];
  for (const code of directorRecoveryCodes) {
    await db.query(
      `INSERT INTO mfa_recovery_codes (user_id, code_hash) VALUES ($1, $2)`,
      [viceDirectorId, hashRecoveryCode(code)]
    );
  }

  // 6. Grades & Sections
  const gradeDefs = [
    { level: 9, name: 'Grade 9', stream: 'General', sections: 4, target: 88, avg: 76.4 },
    { level: 10, name: 'Grade 10', stream: 'General', sections: 4, target: 89, avg: 78.2 },
    { level: 11, name: 'Grade 11 Natural', stream: 'Natural Science', sections: 2, target: 90, avg: 80.5 },
    { level: 11, name: 'Grade 11 Social', stream: 'Social Science', sections: 2, target: 87, avg: 75.8 },
    { level: 12, name: 'Grade 12 Natural', stream: 'Natural Science', sections: 2, target: 92, avg: 82.9 },
    { level: 12, name: 'Grade 12 Social', stream: 'Social Science', sections: 2, target: 88, avg: 77.1 },
  ];

  const gradeIds = new Map<string, string>();
  for (const g of gradeDefs) {
    const res = await db.query<{ id: string }>(
      `INSERT INTO grades (school_id, level, name, stream, sections_count, target_pass_rate, avg_score)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [schoolId, g.level, g.name, g.stream, g.sections, g.target, g.avg]
    );
    gradeIds.set(`${g.level}-${g.stream}`, res.rows[0]!.id);
  }

  // 7. Teachers & Administrative Staff (36 records)
  const firstNamesM = ['Solomon', 'Abebe', 'Tsegaye', 'Fasil', 'Mulugeta', 'Dereje', 'Alemayehu', 'Kifle', 'Getnet', 'Biniyam', 'Endale', 'Bereket', 'Henok', 'Samuel', 'Daniel', 'Tesfaye', 'Zewdu', 'Yared'];
  const firstNamesF = ['Almaz', 'Tigist', 'Selam', 'Rahel', 'Mekdes', 'Hirut', 'Bethlehem', 'Meseret', 'Tsion', 'Eleni', 'Kalkidan', 'Marta', 'Birtukan', 'Hiwot', 'Saba', 'Lulit', 'Azeb', 'Frehiwot'];
  const lastNames = ['Berhanu', 'Tadesse', 'Girma', 'Alemu', 'Kebede', 'Bekele', 'Mekonnen', 'Hailu', 'Desta', 'Worku', 'Fekadu', 'Assefa'];
  const deptCodesList = Array.from(deptIds.keys());

  const teacherStaffIds: string[] = [];
  for (let i = 0; i < 36; i++) {
    const isTeacher = i < 26;
    const gender = i % 2 === 0 ? 'M' : 'F';
    const fname = gender === 'M' ? firstNamesM[i % firstNamesM.length]! : firstNamesF[i % firstNamesF.length]!;
    const lname = lastNames[(i * 3) % lastNames.length]!;
    const deptCode = isTeacher
      ? (['ACADEMIC_AFFAIRS', 'LABORATORY', 'ICT', 'LIBRARY', 'EXAMINATION'][i % 5]!)
      : deptCodesList[(i % (deptCodesList.length - 1)) + 1]!;
    const qual = isTeacher ? (i % 4 === 0 ? 'M.Sc / M.Ed' : 'B.Ed / B.Sc') : (i % 3 === 0 ? 'B.A.' : 'Diploma');
    const status = i === 14 ? 'ON_LEAVE' : 'ACTIVE';
    const res = await db.query<{ id: string }>(
      `INSERT INTO teachers_staff (
         school_id, employee_code, full_name, gender, staff_category, department_id,
         qualification, weekly_periods, max_weekly_periods, attendance_rate,
         performance_rating, training_hours, status, hire_date
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 24, $9, $10, $11, $12, $13) RETURNING id`,
      [
        schoolId,
        `AMHS-EMP-${String(101 + i)}`,
        `${gender === 'M' ? 'Ato' : 'W/ro'} ${fname} ${lname}`,
        gender,
        isTeacher ? 'TEACHER' : 'ADMIN_STAFF',
        deptIds.get(deptCode)!,
        qual,
        isTeacher ? 16 + (i % 7) : 0,
        Number((93 + (i % 7) * 0.9).toFixed(2)),
        Number((4.1 + (i % 9) * 0.09).toFixed(2)),
        12 + (i % 24),
        status,
        `20${14 + (i % 10)}-09-15`,
      ]
    );
    teacherStaffIds.push(res.rows[0]!.id);
  }

  // 8. Sections (16 active sections)
  const sectionSpecs = [
    { key: '9-General', names: ['9A', '9B', '9C', '9D'] },
    { key: '10-General', names: ['10A', '10B', '10C', '10D'] },
    { key: '11-Natural Science', names: ['11N-A', '11N-B'] },
    { key: '11-Social Science', names: ['11S-A', '11S-B'] },
    { key: '12-Natural Science', names: ['12N-A', '12N-B'] },
    { key: '12-Social Science', names: ['12S-A', '12S-B'] },
  ];

  const sectionList: Array<{ id: string; gradeId: string; name: string }> = [];
  let secIdx = 0;
  for (const spec of sectionSpecs) {
    const gradeId = gradeIds.get(spec.key)!;
    for (const sName of spec.names) {
      const res = await db.query<{ id: string }>(
        `INSERT INTO sections (school_id, grade_id, name, homeroom_teacher_id, capacity)
         VALUES ($1, $2, $3, $4, 52) RETURNING id`,
        [schoolId, gradeId, sName, teacherStaffIds[secIdx % 26]!]
      );
      sectionList.push({ id: res.rows[0]!.id, gradeId, name: sName });
      secIdx++;
    }
  }

  // 9. Subjects across Grades 9-12
  const subjectDefs = [
    { code: 'ENG', name: 'English', dept: 'ACADEMIC_AFFAIRS', levels: [9, 10, 11, 12], pass: 88.4, avg: 77.2, ca: 92 },
    { code: 'AMH', name: 'Amharic', dept: 'ACADEMIC_AFFAIRS', levels: [9, 10, 11, 12], pass: 94.1, avg: 83.6, ca: 95 },
    { code: 'MATH', name: 'Mathematics', dept: 'ACADEMIC_AFFAIRS', levels: [9, 10, 11, 12], pass: 79.8, avg: 71.4, ca: 89 },
    { code: 'PHYS', name: 'Physics', dept: 'LABORATORY', levels: [9, 10, 11, 12], pass: 81.2, avg: 73.1, ca: 86 },
    { code: 'CHEM', name: 'Chemistry', dept: 'LABORATORY', levels: [9, 10, 11, 12], pass: 84.5, avg: 75.8, ca: 90 },
    { code: 'BIO', name: 'Biology', dept: 'LABORATORY', levels: [9, 10, 11, 12], pass: 89.3, avg: 79.4, ca: 93 },
    { code: 'ICT', name: 'Information Technology', dept: 'ICT', levels: [9, 10, 11, 12], pass: 93.7, avg: 84.1, ca: 96 },
    { code: 'CIV', name: 'Citizenship & Ethics', dept: 'ACADEMIC_AFFAIRS', levels: [9, 10, 11, 12], pass: 95.0, avg: 85.2, ca: 94 },
    { code: 'HIST', name: 'History', dept: 'ACADEMIC_AFFAIRS', levels: [9, 10, 11, 12], pass: 87.2, avg: 76.9, ca: 91 },
    { code: 'ECON', name: 'Economics', dept: 'ACADEMIC_AFFAIRS', levels: [11, 12], pass: 86.0, avg: 76.4, ca: 88 },
  ];

  const subjectIdsByCode = new Map<string, string>();
  for (const s of subjectDefs) {
    for (const lvl of s.levels) {
      const res = await db.query<{ id: string }>(
        `INSERT INTO subjects (school_id, code, name, department_id, grade_level, pass_rate, avg_score, continuous_assessment_progress)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [
          schoolId,
          s.code,
          `${s.name} (G${lvl})`,
          deptIds.get(s.dept)!,
          lvl,
          Number((s.pass - (lvl - 9) * 0.6).toFixed(2)),
          Number((s.avg + (lvl - 9) * 0.5).toFixed(2)),
          s.ca,
        ]
      );
      subjectIdsByCode.set(`${s.code}-${lvl}`, res.rows[0]!.id);
    }
  }

  // 10. Students (160 realistic students distributed across sections & statuses)
  for (let i = 0; i < 160; i++) {
    const sec = sectionList[i % sectionList.length]!;
    const gender = i % 2 === 0 ? 'F' : 'M';
    const fname = gender === 'M' ? firstNamesM[(i * 7) % firstNamesM.length]! : firstNamesF[(i * 5) % firstNamesF.length]!;
    const lname = lastNames[(i * 11) % lastNames.length]!;

    let enrollStatus = 'ENROLLED';
    if (i >= 140 && i < 148) enrollStatus = 'NEW_ADMISSION';
    else if (i >= 148 && i < 152) enrollStatus = 'TRANSFERRED_IN';
    else if (i >= 152 && i < 155) enrollStatus = 'TRANSFERRED_OUT';
    else if (i >= 155 && i < 157) enrollStatus = 'WITHDRAWN';
    else if (i >= 157) enrollStatus = 'GRADUATED';

    const gpa = Number((54 + ((i * 17) % 44)).toFixed(2));
    const att = Number((78 + ((i * 13) % 22)).toFixed(2));
    const atRisk = gpa < 62 || att < 84;
    const supportReq = gpa < 66;
    const conduct = i % 23 === 0 ? 'COUNSELING_FOLLOWUP' : 'GOOD_STANDING';

    await db.query(
      `INSERT INTO students (
         school_id, student_code, full_name, gender, grade_id, section_id,
         enrollment_status, academic_year, attendance_rate, gpa_avg,
         at_academic_risk, support_required, conduct_status, admission_date,
         guardian_name, guardian_phone
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, '2018 E.C.', $8, $9, $10, $11, $12, '2025-09-12', $13, $14)`,
      [
        schoolId,
        `AMHS-STU-${String(2018001 + i)}`,
        `${fname} ${lname}`,
        gender,
        sec.gradeId,
        sec.id,
        enrollStatus,
        att,
        gpa,
        atRisk,
        supportReq,
        conduct,
        `Ato ${lastNames[(i + 2) % lastNames.length]} ${lastNames[(i + 5) % lastNames.length]}`,
        `+251-918-${String(210000 + i)}`,
      ]
    );
  }

  // Update exact section enrolled counts from students table
  await db.query(
    `UPDATE sections s
     SET enrolled_count = sub.total,
         male_count = sub.males,
         female_count = sub.females
     FROM (
       SELECT section_id,
              COUNT(*) FILTER (WHERE enrollment_status IN ('ENROLLED', 'NEW_ADMISSION', 'TRANSFERRED_IN'))::int AS total,
              COUNT(*) FILTER (WHERE enrollment_status IN ('ENROLLED', 'NEW_ADMISSION', 'TRANSFERRED_IN') AND gender = 'M')::int AS males,
              COUNT(*) FILTER (WHERE enrollment_status IN ('ENROLLED', 'NEW_ADMISSION', 'TRANSFERRED_IN') AND gender = 'F')::int AS females
       FROM students
       GROUP BY section_id
     ) sub
     WHERE s.id = sub.section_id`
  );

  // 11. Daily Attendance Stats (14 recent school days)
  const baseDate = new Date('2026-12-01T09:00:00Z');
  for (let d = 0; d < 14; d++) {
    const dt = new Date(baseDate.getTime() + d * 86400000);
    const iso = dt.toISOString().slice(0, 10);
    const eth = gregorianToEthiopian(dt).formatted;
    const stuPresent = 138 + ((d * 3) % 12);
    const tchPresent = 23 + (d % 3);
    const admPresent = 9 + (d % 2);

    await db.query(
      `INSERT INTO attendance_daily_stats (
         school_id, stat_date, ethiopian_date, grade_id,
         student_present, student_total, teacher_present, teacher_total,
         admin_present, admin_total
       ) VALUES ($1, $2, $3, NULL, $4, 152, $5, 26, $6, 10)`,
      [schoolId, iso, eth, stuPresent, tchPresent, admPresent]
    );
  }

  // 12. Examinations
  const examSpecs = [
    { title: 'Grade 12 Natural National Mock — Mathematics', type: 'NATIONAL_MOCK', grade: '12-Natural Science', subj: 'MATH-12', date: '2026-12-18', status: 'MARKS_SUBMITTED', pct: 100, pend: 4, pass: 84.5, avg: 78.2 },
    { title: 'Grade 12 Natural National Mock — Physics', type: 'NATIONAL_MOCK', grade: '12-Natural Science', subj: 'PHYS-12', date: '2026-12-20', status: 'VERIFIED', pct: 100, pend: 0, pass: 81.0, avg: 75.6 },
    { title: 'Grade 10 Semester 2 Mid-Term — English', type: 'MIDTERM', grade: '10-General', subj: 'ENG-10', date: '2026-12-05', status: 'PUBLISHED', pct: 100, pend: 0, pass: 90.2, avg: 79.5 },
    { title: 'Grade 11 Natural Continuous Assessment — Chemistry', type: 'CONTINUOUS', grade: '11-Natural Science', subj: 'CHEM-11', date: '2026-12-22', status: 'SCHEDULED', pct: 45, pend: 2, pass: null, avg: null },
    { title: 'Grade 9 Semester 2 Assessment — Biology', type: 'MIDTERM', grade: '9-General', subj: 'BIO-9', date: '2026-12-10', status: 'APPROVED', pct: 100, pend: 0, pass: 88.9, avg: 77.8 },
    { title: 'Grade 12 Social National Mock — Economics', type: 'NATIONAL_MOCK', grade: '12-Social Science', subj: 'ECON-12', date: '2026-12-24', status: 'IN_PROGRESS', pct: 60, pend: 1, pass: null, avg: null },
  ];

  let pendingExamId: string | null = null;
  for (const ex of examSpecs) {
    const res = await db.query<{ id: string }>(
      `INSERT INTO examinations (
         school_id, academic_year, term, title, exam_type, grade_id, subject_id,
         scheduled_date, ethiopian_date, status, marks_submitted_pct,
         pending_verification_count, pass_rate, avg_score, prepared_by
       ) VALUES ($1, '2018 E.C.', 'Semester 2', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
      [
        schoolId,
        ex.title,
        ex.type,
        gradeIds.get(ex.grade)!,
        subjectIdsByCode.get(ex.subj)!,
        ex.date,
        gregorianToEthiopian(ex.date).formatted,
        ex.status,
        ex.pct,
        ex.pend,
        ex.pass,
        ex.avg,
        userIds.get('exam.aykel')!,
      ]
    );
    if (ex.status === 'VERIFIED') {
      pendingExamId = res.rows[0]!.id;
    }
  }

  // 13. Financial Accounts & Transactions (ETB)
  const finAccounts = [
    { code: 'INC-GOV-01', dept: 'FINANCE', cat: 'INCOME', sub: 'Woreda Education Block Grant', alloc: 2450000, util: 2450000, comm: 0 },
    { code: 'INC-INT-02', dept: 'FINANCE', cat: 'INCOME', sub: 'Internal Revenue & Community Support', alloc: 480000, util: 412000, comm: 0 },
    { code: 'EXP-LAB-01', dept: 'LABORATORY', cat: 'EXPENDITURE', sub: 'Science Lab Equipment & Reagents', alloc: 390000, util: 245000, comm: 68000 },
    { code: 'EXP-ICT-01', dept: 'ICT', cat: 'EXPENDITURE', sub: 'ICT Lab Upgrades & Connectivity', alloc: 450000, util: 325000, comm: 45000 },
    { code: 'EXP-LIB-01', dept: 'LIBRARY', cat: 'EXPENDITURE', sub: 'Reference Textbooks & Digital Catalog', alloc: 260000, util: 194000, comm: 22000 },
    { code: 'EXP-FAC-01', dept: 'FACILITIES', cat: 'EXPENDITURE', sub: 'Campus Maintenance, Water & Solar', alloc: 520000, util: 389000, comm: 54000 },
    { code: 'EXP-ACA-01', dept: 'ACADEMIC_AFFAIRS', cat: 'EXPENDITURE', sub: 'Instructional Materials & Exams', alloc: 700000, util: 471000, comm: 60000 },
  ];

  const accountIds = new Map<string, string>();
  for (const fa of finAccounts) {
    const res = await db.query<{ id: string }>(
      `INSERT INTO financial_accounts (
         school_id, academic_year, department_id, budget_code, category,
         subcategory, allocated_etb, utilized_etb, committed_etb
       ) VALUES ($1, '2018 E.C.', $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [schoolId, deptIds.get(fa.dept)!, fa.code, fa.cat, fa.sub, fa.alloc, fa.util, fa.comm]
    );
    accountIds.set(fa.code, res.rows[0]!.id);
  }

  const txList = [
    { code: 'TX-2018-101', acc: 'INC-GOV-01', type: 'INCOME', desc: 'Q3 Woreda Treasury Grant Disbursement', amt: 820000, dt: '2026-11-18' },
    { code: 'TX-2018-102', acc: 'EXP-LAB-01', type: 'PROCUREMENT', desc: 'Chemistry Titration Glassware Batch #2', amt: 42500, dt: '2026-11-26' },
    { code: 'TX-2018-103', acc: 'EXP-FAC-01', type: 'EXPENDITURE', desc: 'Solar Inverter Battery Bank Preventive Service', amt: 36800, dt: '2026-12-03' },
    { code: 'TX-2018-104', acc: 'EXP-ICT-01', type: 'PROCUREMENT', desc: 'Campus Fiber & Lab Switch Replacement', amt: 49200, dt: '2026-12-09' },
  ];
  for (const t of txList) {
    await db.query(
      `INSERT INTO financial_transactions (
         school_id, account_id, tx_code, tx_type, description, amount_etb, tx_date, created_by, approved_by
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [schoolId, accountIds.get(t.acc)!, t.code, t.type, t.desc, t.amt, t.dt, userIds.get('finance.aykel')!, directorId]
    );
  }

  // 14. Procurement & Staff Leave Requests
  const procRes = await db.query<{ id: string }>(
    `INSERT INTO procurement_requests (
       school_id, department_id, item_summary, vendor_name, estimated_cost_etb, status, requested_by
     ) VALUES ($1, $2, '15 Desktop Computers for Grade 11-12 ICT Lab', 'EthioTech Educational Supplies PLC', 148000, 'PENDING', $3) RETURNING id`,
    [schoolId, deptIds.get('ICT')!, userIds.get('sysadmin.aykel')!]
  );

  const leaveRes = await db.query<{ id: string }>(
    `INSERT INTO staff_leave_requests (
       school_id, staff_id, leave_type, start_date, end_date, days_count, reason, status
     ) VALUES ($1, $2, 'Medical / Family Leave', '2026-12-16', '2026-12-19', 4, 'Scheduled medical referral in Gondar University Hospital', 'PENDING') RETURNING id`,
    [schoolId, teacherStaffIds[2]!]
  );

  // 15. Operational Modules Coverage (for all 38 sidebar views)
  const moduleItems: Array<[string, string, string, string, string, string, string, string, string]> = [
    ['GOVERNANCE', 'GOV-01', 'Parent-Teacher-Student Association (PTSA) Charter', 'Academic Affairs', 'ACTIVE', 'Board Meetings', '4 / Year', '2026-11-30', 'Approved school governance charter guiding community oversight and transparency.'],
    ['GOVERNANCE', 'GOV-02', 'School Leadership Accountability Matrix', 'Quality Assurance', 'COMPLIANT', 'Review Cycle', 'Quarterly', '2026-12-05', 'Defines vice director and department head delegation limits and KPI reviews.'],
    ['STRATEGIC_PLAN', 'STP-01', '2018-2020 E.C. Academic Excellence Roadmap', 'Academic Affairs', 'ON_TRACK', 'Milestone Progress', '78%', '2026-12-10', 'Targets 92% Grade 12 national exam pass rate through targeted remedial tutorials.'],
    ['STRATEGIC_PLAN', 'STP-02', 'STEM Laboratory & Digital Literacy Modernization', 'ICT & Technology', 'IN_PROGRESS', 'Completion', '64%', '2026-12-12', 'Equips natural science labs and expands student access to offline digital textbooks.'],
    ['LIBRARY', 'LIB-01', 'Secondary Curriculum Textbook Inventory', 'Library', 'OPERATIONAL', 'Total Volumes', '14,820', '2026-12-11', '98.2% student textbook-to-learner ratio achieved across Grades 9–12.'],
    ['LIBRARY', 'LIB-02', 'Reading Hall Daily Utilization', 'Library', 'ACTIVE', 'Avg Daily Visits', '412 Students', '2026-12-12', 'Extended evening study hours active for Grade 12 national exam candidates.'],
    ['LABORATORY', 'LAB-01', 'Chemistry & Biology Wet Lab Safety Inspection', 'Laboratory', 'PASS', 'Safety Score', '96%', '2026-12-04', 'Fume hoods, eyewash stations, and chemical storage logs verified.'],
    ['LABORATORY', 'LAB-02', 'Physics Optics & Mechanics Apparatus', 'Laboratory', 'ATTENTION', 'Kit Readiness', '84%', '2026-12-09', 'Awaiting optical bench lens replenishment approved in Q3 budget.'],
    ['INVENTORY_ASSET', 'AST-01', 'Fixed Asset Register (Desks, Lab Benches, Projectors)', 'Facilities & Security', 'AUDITED', 'Tracked Assets', '1,940 Items', '2026-11-28', 'Annual physical asset tagging reconciled with Finance fixed asset ledger.'],
    ['ICT', 'ICT-01', 'Computer Labs 1 & 2 Workstation Availability', 'ICT & Technology', 'HEALTHY', 'Active Nodes', '78 / 80', '2026-12-12', 'Two workstations awaiting power supply replacement from spare stock.'],
    ['TRANSPORT', 'TRN-01', 'Staff Shuttle & Exam Logistics Fleet', 'Facilities & Security', 'OPERATIONAL', 'On-Time Rate', '97.5%', '2026-12-12', 'Daily morning/afternoon staff transport and Woreda exam dispatch schedules active.'],
    ['FACILITY_SECURITY', 'FAC-01', 'Perimeter Fencing, Lighting & Guard Shifts', 'Facilities & Security', 'SECURE', 'Incident Count', '0 Open', '2026-12-12', '24/7 campus guard rotation and visitor gate log active.'],
    ['FACILITY_SECURITY', 'FAC-02', 'Borehole Water & Solar Backup System', 'Facilities & Security', 'OPERATIONAL', 'Uptime', '99.4%', '2026-12-10', 'Provides uninterrupted clean water and classroom lighting during grid outages.'],
    ['QUALITY_ASSURANCE', 'QA-01', 'MoE School Inspection Framework Self-Evaluation', 'Quality Assurance', 'LEVEL_3_PLUS', 'Overall Index', '91.2 / 100', '2026-12-08', 'Exceeds regional benchmark in teaching supervision and attendance tracking.'],
    ['COMPLIANCE', 'CMP-01', 'Ethiopian Ministry of Education Reporting Calendar', 'Quality Assurance', 'COMPLIANT', 'On-Time Filings', '100%', '2026-12-11', 'Monthly enrollment, attendance, and treasury compliance reports filed.'],
    ['MEETING_ACTION', 'MTG-01', 'Executive Leadership Weekly Operations Review', 'Academic Affairs', 'COMPLETED', 'Action Closure', '9 / 10 Done', '2026-12-09', 'Reviewed Grade 12 mock exam logistics and lab reagent procurement status.'],
    ['WELFARE_SUMMARY', 'WLF-01', 'Girls Education & Academic Support Cohort (Aggregated)', 'Student Welfare', 'ACTIVE', 'Retention Rate', '97.8%', '2026-12-11', 'Non-confidential aggregate indicator. Individual counseling notes remain protected by RLS.'],
    ['DISCIPLINE_SUMMARY', 'DSC-01', 'Campus Conduct & Punctuality Trends (Aggregated)', 'Student Welfare', 'IMPROVING', 'Good Standing', '96.9%', '2026-12-11', 'Aggregated summary only. Sensitive disciplinary files require authorized workflow escalation.'],
    ['PARENT_ENGAGEMENT', 'PRT-01', 'Semester 2 Parent-Guardian Academic Conference', 'Registrar', 'SCHEDULED', 'Expected Families', '1,120+', '2026-12-21', 'Parent consultations scheduled across all 16 sections with bilingual notices.'],
  ];

  for (const m of moduleItems) {
    await db.query(
      `INSERT INTO governance_items (
         school_id, domain, code, title, owner_department, status,
         metric_label, metric_value, due_or_updated_date, details
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [schoolId, ...m]
    );
  }

  // 16. Traceable Approval Workflows (Section 9)
  const req1 = await db.query<{ id: string }>(
    `INSERT INTO approval_requests (
       school_id, request_code, requester_id, requester_name, department_id,
       request_type, title, description, amount_etb, linked_entity_type, linked_entity_id,
       data_classification, supporting_docs, current_stage, assigned_reviewer_id, status
     ) VALUES (
       $1, 'APR-2018-041', $2, 'Ato Yohannes Desta', $3,
       'PROCUREMENT', 'ICT Lab Workstation Expansion (15 Desktops)',
       'Purchase of 15 curriculum workstations for Grade 11 and 12 national IT practical sessions. Three vendor quotations attached.',
       148000.00, 'procurement_requests', $4,
       'RESTRICTED', '[{"name":"Vendor_Bid_Comparison.pdf","verified":true},{"name":"ICT_Lab_Need_Assessment.pdf","verified":true}]'::jsonb,
       'DIRECTOR_FINAL_APPROVAL', $5, 'PENDING'
     ) RETURNING id`,
    [schoolId, userIds.get('sysadmin.aykel')!, deptIds.get('ICT')!, procRes.rows[0]!.id, directorId]
  );
  await db.query(
    `INSERT INTO approval_history (approval_request_id, actor_id, actor_name, from_status, to_status, action, reason, step_up_verified)
     VALUES ($1, $2, 'Ato Yohannes Desta', NULL, 'PENDING', 'SUBMITTED', 'Submitted competitive procurement dossier for executive review.', false)`,
    [req1.rows[0]!.id, userIds.get('sysadmin.aykel')!]
  );

  const req2 = await db.query<{ id: string }>(
    `INSERT INTO approval_requests (
       school_id, request_code, requester_id, requester_name, department_id,
       request_type, title, description, amount_etb, linked_entity_type, linked_entity_id,
       data_classification, supporting_docs, current_stage, assigned_reviewer_id, status
     ) VALUES (
       $1, 'APR-2018-042', $2, 'Ato Melaku Girma', $3,
       'EXAM_RESULTS', 'Grade 12 Natural National Mock — Physics Official Results',
       'All 140 candidate answer sheets moderated and verified by Examination Committee. Ready for Director approval prior to publication.',
       NULL, 'examinations', $4,
       'RESTRICTED', '[{"name":"Physics_Moderation_Minutes.pdf","verified":true}]'::jsonb,
       'DIRECTOR_RESULT_APPROVAL', $5, 'UNDER_REVIEW'
     ) RETURNING id`,
    [schoolId, userIds.get('exam.aykel')!, deptIds.get('EXAMINATION')!, pendingExamId, directorId]
  );
  await db.query(
    `INSERT INTO approval_history (approval_request_id, actor_id, actor_name, from_status, to_status, action, reason, step_up_verified)
     VALUES ($1, $2, 'Ato Melaku Girma', NULL, 'UNDER_REVIEW', 'SUBMITTED_VERIFIED', 'Department verification complete; escalated to School Head for step-up result approval.', false)`,
    [req2.rows[0]!.id, userIds.get('exam.aykel')!]
  );

  const req3 = await db.query<{ id: string }>(
    `INSERT INTO approval_requests (
       school_id, request_code, requester_id, requester_name, department_id,
       request_type, title, description, amount_etb, linked_entity_type, linked_entity_id,
       data_classification, supporting_docs, current_stage, assigned_reviewer_id, status
     ) VALUES (
       $1, 'APR-2018-043', $2, 'W/ro Meron Bekele', $3,
       'STAFF_LEAVE', '4-Day Medical Referral Leave — Ato Tsegaye Girma',
       'Substitute coverage arranged with Physics department head. HR verified leave balance.',
       NULL, 'staff_leave_requests', $4,
       'INTERNAL', '[{"name":"Substitute_Timetable.pdf","verified":true}]'::jsonb,
       'DIRECTOR_HR_APPROVAL', $5, 'PENDING'
     ) RETURNING id`,
    [schoolId, userIds.get('hr.aykel')!, deptIds.get('HR')!, leaveRes.rows[0]!.id, directorId]
  );
  await db.query(
    `INSERT INTO approval_history (approval_request_id, actor_id, actor_name, from_status, to_status, action, reason, step_up_verified)
     VALUES ($1, $2, 'W/ro Meron Bekele', NULL, 'PENDING', 'HR_ENDORSED', 'HR verified leave quota and substitute schedule.', false)`,
    [req3.rows[0]!.id, userIds.get('hr.aykel')!]
  );

  // Self-authored request by Director to verify Separation of Duties blocks self-approval
  const reqSelf = await db.query<{ id: string }>(
    `INSERT INTO approval_requests (
       school_id, request_code, requester_id, requester_name, department_id,
       request_type, title, description, amount_etb, data_classification,
       current_stage, assigned_reviewer_id, status
     ) VALUES (
       $1, 'APR-2018-044', $2, 'Ato Tadele Mekonnen', $3,
       'ADMINISTRATIVE', 'Regional Education Bureau Travel Reimbursement',
       'Director travel request for Amhara Regional School Heads Conference in Bahir Dar.',
       12500.00, 'INTERNAL', 'VICE_DIRECTOR_OR_BOARD_REVIEW', $4, 'PENDING'
     ) RETURNING id`,
    [schoolId, directorId, deptIds.get('ACADEMIC_AFFAIRS')!, userIds.get('vicedir.aykel')!]
  );
  await db.query(
    `INSERT INTO approval_history (approval_request_id, actor_id, actor_name, from_status, to_status, action, reason, step_up_verified)
     VALUES ($1, $2, 'Ato Tadele Mekonnen', NULL, 'PENDING', 'SUBMITTED', 'Submitted for independent secondary review per separation-of-duties policy.', false)`,
    [reqSelf.rows[0]!.id, directorId]
  );

  // Historical approved item
  const reqDone = await db.query<{ id: string }>(
    `INSERT INTO approval_requests (
       school_id, request_code, requester_id, requester_name, department_id,
       request_type, title, description, amount_etb, data_classification,
       current_stage, assigned_reviewer_id, status, decision, decision_reason, decided_by, decided_at
     ) VALUES (
       $1, 'APR-2018-038', $2, 'Ato Dawit Kebede', $3,
       'BUDGET', 'Science Lab Reagents Replenishment Q3 Tranche',
       'Essential laboratory consumables for Grade 11 & 12 practical assessments.',
       42500.00, 'INTERNAL', 'COMPLETED', $4, 'APPROVED', 'APPROVED',
       'Verified against Q3 instructional budget and approved.', $4, NOW() - INTERVAL '3 days'
     ) RETURNING id`,
    [schoolId, userIds.get('finance.aykel')!, deptIds.get('LABORATORY')!, directorId]
  );
  await db.query(
    `INSERT INTO approval_history (approval_request_id, actor_id, actor_name, from_status, to_status, action, reason, step_up_verified)
     VALUES ($1, $2, 'Ato Tadele Mekonnen', 'PENDING', 'APPROVED', 'APPROVED', 'Verified against Q3 instructional budget and approved.', false)`,
    [reqDone.rows[0]!.id, directorId]
  );

  // 17. Confidential Records Protected by PostgreSQL RLS (Section 8)
  const counselorId = userIds.get('counselor.aykel')!;
  const financeId = userIds.get('finance.aykel')!;
  await db.query(
    `INSERT INTO confidential_records (
       school_id, record_domain, classification, title, restricted_payload, created_by
     ) VALUES
     ($1, 'COUNSELING', 'CONFIDENTIAL', 'Confidential Student Psychosocial Case #CW-109', 'Encrypted clinical counselor assessment: student receiving family bereavement support.', $2),
     ($1, 'SAFEGUARDING', 'TOP_SECRET_SAFEGUARDING', 'Child Protection Safeguarding Intake #SG-014', 'Protected safeguarding investigation record restricted strictly to designated counselor.', $2),
     ($1, 'HEALTH', 'CONFIDENTIAL', 'Student Chronic Allergy & Insulin Protocol #HL-042', 'Nurse station emergency medication schedule.', $2),
     ($1, 'BANK_SECRET', 'CONFIDENTIAL', 'Commercial Bank of Ethiopia School Treasury Signatory Matrix', 'Restricted routing account signatory credentials and cheque authorization seal codes.', $3)`,
    [schoolId, counselorId, financeId]
  );

  // 18. Announcements & Notifications
  await db.query(
    `INSERT INTO announcements (school_id, title, body, audience, priority, status, created_by, published_by, published_at)
     VALUES
     ($1, 'Grade 12 National Mock Examination Week Schedule', 'All Grade 12 Natural and Social Science sections will sit for national mock examinations starting Tahsas 9, 2018 E.C. Morning assembly begins promptly at 08:00 EAT.', 'ALL_SCHOOL', 'HIGH', 'PUBLISHED', $2, $2, NOW() - INTERVAL '2 days'),
     ($1, 'Semester 2 Parent-Guardian Academic Conference', 'Parents and guardians are invited to review student continuous assessment reports with homeroom teachers.', 'PARENTS', 'NORMAL', 'PUBLISHED', $2, $2, NOW() - INTERVAL '1 day')`,
    [schoolId, directorId]
  );

  await db.query(
    `INSERT INTO notifications (school_id, user_id, category, title, message, severity)
     VALUES
     ($1, $2, 'APPROVAL', 'High-Value Procurement Pending Step-Up Approval', 'APR-2018-041 (148,000 ETB ICT Workstations) awaits your step-up verified decision.', 'WARNING'),
     ($1, $2, 'EXAM', 'Grade 12 Physics Mock Results Ready for Final Approval', 'Examination Committee completed verification for 140 candidates.', 'INFO'),
     ($1, $2, 'SECURITY', 'Zero Unresolved Critical Security Incidents', 'Audit log hash chain verified cleanly across all recent sessions.', 'INFO')`,
    [schoolId, directorId]
  );

  // 19. Initial Audit Trail
  await appendAuditLog(db, {
    schoolId,
    actorId: userIds.get('sysadmin.aykel')!,
    actorUsername: 'sysadmin.aykel',
    actorRole: 'SYSTEM_ADMIN',
    action: 'DIRECTOR_ACCOUNT_PROVISIONED',
    resourceType: 'users',
    resourceId: directorId,
    outcome: 'SUCCESS',
    classification: 'RESTRICTED',
    metadata: { note: 'Initial Phase 2 Director provisioning with mandatory TOTP MFA.' },
  });

  await ensureSocSeedData(db, schoolId);
  await ensureSchoolModulesSeedData(db, schoolId);
  await ensureEnterpriseSeedData(db, schoolId);

  return {
    directorUsername: 'director.aykel',
    directorTotpSecret: DEFAULT_DIRECTOR_TOTP_SECRET,
    directorRecoveryCodes,
    schoolId,
  };
}

// Allow direct execution via `npm run db:seed`
const isMain = process.argv[1] && process.argv[1].endsWith('seed.ts');
if (isMain) {
  (async () => {
    const db = await getDb();
    await runMigrations(db);
    const info = await seedDatabase(db);
    console.log(
      `AMHSMS database migrated and seeded successfully for school ${info.schoolId} (${info.directorUsername}).`
    );
    await closeDb();
  })().catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  });
}
