export interface NavItem {
  id: string;
  label: string;
  href: string;
  permission: string;
  iconName: string;
  group: string;
  badgeKey?: 'approvals' | 'notifications';
}

export function getPortalHomePath(permissions: string[], roleCode?: string): string {
  if (roleCode === 'DIRECTOR' || permissions.includes('portal.director.view')) return '/portal/director';
  if (roleCode === 'VICE_DIRECTOR' && permissions.includes('portal.vice_director.view')) return '/portal/vice-director';
  if (roleCode === 'GOVERNANCE' && permissions.includes('portal.governance.view')) return '/portal/governance';
  if (roleCode === 'ACADEMIC_AFFAIRS' && permissions.includes('portal.academic_affairs.view')) return '/portal/academic-affairs';
  if (roleCode === 'DEPARTMENT_HEAD' && permissions.includes('portal.department.view')) return '/portal/department-head';
  if (roleCode === 'GRADE_HEAD' && permissions.includes('portal.grade_section.view')) return '/portal/head';
  if (roleCode === 'EXAM_COORDINATOR' && permissions.includes('portal.exam.view')) return '/portal/examination';
  if (roleCode === 'ATTENDANCE_OFFICER' && permissions.includes('portal.attendance.view')) return '/portal/attendance';
  if (roleCode === 'LAB_TECHNICIAN' && permissions.includes('portal.laboratory.view')) return '/portal/laboratory';
  if (roleCode === 'CASHIER' && permissions.includes('portal.cashier.view')) return '/portal/cashier';
  if (roleCode === 'HR_MANAGER' && permissions.includes('portal.hr.view')) return '/portal/hr';
  if (roleCode === 'PROCUREMENT_OFFICER' && permissions.includes('portal.procurement.view')) return '/portal/procurement';
  if (roleCode === 'NURSE' && permissions.includes('portal.health.view')) return '/portal/health';
  if (roleCode === 'COUNSELOR' && permissions.includes('portal.counseling.view')) return '/portal/counseling';
  if (roleCode === 'DISCIPLINE_OFFICER' && permissions.includes('portal.discipline.view')) return '/portal/discipline';
  if (roleCode === 'ICT_COORDINATOR' && permissions.includes('portal.ict.view')) return '/portal/ict';
  if (roleCode === 'SPORTS_COORDINATOR' && permissions.includes('portal.clubs.view')) return '/portal/clubs';
  if (roleCode === 'TRANSPORT_COORDINATOR' && permissions.includes('portal.transport.view')) return '/portal/transport';
  if (roleCode === 'FACILITY_SECURITY_OFFICER' && permissions.includes('portal.facilities.view')) return '/portal/facilities';
  if (roleCode === 'QA_OFFICER' && permissions.includes('portal.qa.view')) return '/portal/quality-assurance';
  if (roleCode === 'SYSTEM_ADMIN' && permissions.includes('portal.system_admin.view')) return '/portal/system-admin';
  if (roleCode === 'REGISTRAR' && permissions.includes('portal.registrar.view')) return '/portal/registrar';
  if (roleCode === 'TEACHER' && permissions.includes('portal.teacher.view')) return '/portal/teacher';
  if (roleCode === 'FINANCE_OFFICER' && permissions.includes('portal.finance.view')) return '/portal/finance';
  if (roleCode === 'LIBRARIAN' && permissions.includes('portal.librarian.view')) return '/portal/library';
  if (roleCode === 'SECURITY_OFFICER' && permissions.includes('portal.security_officer.view')) return '/portal/security';
  if (roleCode === 'AUDITOR' && permissions.includes('portal.auditor.view')) return '/security';
  if (roleCode === 'STUDENT' && permissions.includes('portal.student.view')) return '/portal/student';
  if (roleCode === 'PARENT' && permissions.includes('portal.parent.view')) return '/portal/parent';
  if (
    permissions.includes('security_soc.overview.view') &&
    !permissions.includes('portal.registrar.view') &&
    !permissions.includes('portal.finance.view')
  ) {
    return '/security';
  }
  if (permissions.includes('portal.registrar.view')) return '/portal/registrar';
  if (permissions.includes('portal.teacher.view')) return '/portal/teacher';
  if (permissions.includes('portal.finance.view')) return '/portal/finance';
  if (permissions.includes('portal.parent.view')) return '/portal/parent';
  if (permissions.includes('portal.student.view')) return '/portal/student';
  if (permissions.includes('library.manage') || permissions.includes('portal.library.view')) return '/portal/library';
  if (permissions.includes('examination_reports.view') || permissions.includes('academic_reports.view')) {
    return '/academics';
  }
  if (permissions.includes('staff_records.view_authorized')) return '/staff';
  if (permissions.includes('audit_reports.view_authorized')) return '/security';
  return '/profile';
}

export const PORTAL_NAV_ITEMS: NavItem[] = [
  { id: 'director-portal', label: 'Director Dashboard', href: '/portal/director', permission: 'portal.director.view', iconName: 'LayoutDashboard', group: 'Executive Portals' },
  { id: 'vice-director-portal', label: 'Vice Director Portal', href: '/portal/vice-director', permission: 'portal.vice_director.view', iconName: 'Briefcase', group: 'Executive Portals' },
  { id: 'governance-portal', label: 'Governance Portal', href: '/portal/governance', permission: 'portal.governance.view', iconName: 'Landmark', group: 'Operational Portals' },
  { id: 'academic-affairs-portal', label: 'Academic Affairs', href: '/portal/academic-affairs', permission: 'portal.academic_affairs.view', iconName: 'Compass', group: 'Operational Portals' },
  { id: 'registrar-portal', label: 'Registrar & Admissions', href: '/portal/registrar', permission: 'portal.registrar.view', iconName: 'UserPlus', group: 'Operational Portals' },
  { id: 'teacher-portal', label: 'Teacher Workbench', href: '/portal/teacher', permission: 'portal.teacher.view', iconName: 'BookOpenCheck', group: 'Operational Portals' },
  { id: 'dept-head-portal', label: 'Subject Department', href: '/portal/department-head', permission: 'portal.department.view', iconName: 'Network', group: 'Operational Portals' },
  { id: 'grade-section-portal', label: 'Grade & Section', href: '/portal/grade-section', permission: 'portal.grade_section.view', iconName: 'Layers', group: 'Operational Portals' },
  { id: 'head-portal', label: 'Head Portal – Grade Management', href: '/portal/head', permission: 'academics.grades.verify', iconName: 'BarChart3', group: 'Operational Portals' },
  { id: 'exam-portal', label: 'Examination Portal', href: '/portal/examination', permission: 'portal.exam.view', iconName: 'ClipboardCheck', group: 'Operational Portals' },
  { id: 'attendance-portal', label: 'Attendance Command', href: '/portal/attendance', permission: 'portal.attendance.view', iconName: 'CalendarCheck', group: 'Operational Portals' },
  { id: 'timetable-portal', label: 'Timetable & Shifts', href: '/portal/timetable', permission: 'academics.timetable.view', iconName: 'CalendarDays', group: 'Operational Portals' },
  { id: 'library-portal', label: 'Library Circulation', href: '/portal/library', permission: 'library.borrow_view', iconName: 'BookOpen', group: 'Operational Portals' },
  { id: 'lab-portal', label: 'Science Laboratory', href: '/portal/laboratory', permission: 'portal.laboratory.view', iconName: 'FlaskConical', group: 'Operational Portals' },
  { id: 'finance-portal', label: 'Student Fees & Payroll', href: '/portal/finance', permission: 'portal.finance.view', iconName: 'Receipt', group: 'Operational Portals' },
  { id: 'cashier-portal', label: 'Cashier Desk', href: '/portal/cashier', permission: 'portal.cashier.view', iconName: 'Coins', group: 'Operational Portals' },
  { id: 'hr-portal', label: 'Human Resources', href: '/portal/hr', permission: 'portal.hr.view', iconName: 'Award', group: 'Operational Portals' },
  { id: 'procurement-portal', label: 'Procurement & Store', href: '/portal/procurement', permission: 'portal.procurement.view', iconName: 'ShoppingCart', group: 'Operational Portals' },
  { id: 'health-portal', label: 'School Health Clinic', href: '/portal/health', permission: 'portal.health.view', iconName: 'HeartPulse', group: 'Operational Portals' },
  { id: 'counseling-portal', label: 'Student Counseling', href: '/portal/counseling', permission: 'portal.counseling.view', iconName: 'ShieldPlus', group: 'Operational Portals' },
  { id: 'discipline-portal', label: 'Discipline & Conduct', href: '/portal/discipline', permission: 'portal.discipline.view', iconName: 'Scale', group: 'Operational Portals' },
  { id: 'ict-portal', label: 'ICT & Computer Lab', href: '/portal/ict', permission: 'portal.ict.view', iconName: 'Cpu', group: 'Operational Portals' },
  { id: 'clubs-portal', label: 'Sports & Clubs', href: '/portal/clubs', permission: 'portal.clubs.view', iconName: 'Trophy', group: 'Operational Portals' },
  { id: 'transport-portal', label: 'Transport & Fleet', href: '/portal/transport', permission: 'portal.transport.view', iconName: 'Bus', group: 'Operational Portals' },
  { id: 'facilities-portal', label: 'Security & Facilities', href: '/portal/facilities', permission: 'portal.facilities.view', iconName: 'ShieldAlert', group: 'Operational Portals' },
  { id: 'security-officer-portal', label: 'Campus Security Officer', href: '/portal/security', permission: 'portal.security_officer.view', iconName: 'ShieldCheck', group: 'Operational Portals' },
  { id: 'auditor-portal', label: 'Internal Auditor', href: '/portal/security', permission: 'portal.auditor.view', iconName: 'Eye', group: 'Operational Portals' },
  { id: 'qa-portal', label: 'Quality Assurance', href: '/portal/quality-assurance', permission: 'portal.qa.view', iconName: 'CheckCircle2', group: 'Operational Portals' },
  { id: 'system-admin-portal', label: 'System Administration', href: '/portal/system-admin', permission: 'portal.system_admin.view', iconName: 'Settings', group: 'Operational Portals' },
  { id: 'student-portal', label: 'Student Portal', href: '/portal/student', permission: 'portal.student.view', iconName: 'GraduationCap', group: 'Operational Portals' },
  { id: 'parent-portal', label: 'Parent Family Portal', href: '/portal/parent', permission: 'portal.parent.view', iconName: 'Users', group: 'Operational Portals' },
  { id: 'sports-portal', label: 'Sports & Athletics', href: '/portal/sports', permission: 'clubs.manage', iconName: 'Trophy', group: 'Operational Portals' },
  { id: 'qr-attendance', label: 'QR Attendance', href: '/portal/qr-attendance', permission: 'academics.attendance.mark', iconName: 'QrCode', group: 'Operational Portals' },
  { id: 'confidential-portal', label: 'Confidential Records', href: '/portal/confidential', permission: 'confidential_welfare.view', iconName: 'ShieldAlert', group: 'Operational Portals' },
  { id: 'vouchers-portal', label: 'Budget Vouchers', href: '/portal/vouchers', permission: 'finance.fees.manage', iconName: 'Receipt', group: 'Operational Portals' },
];

export const DIRECTOR_NAV_ITEMS: NavItem[] = [
  // Executive & Governance
  { id: 'executive-dashboard', label: 'Executive Dashboard', href: '/dashboard', permission: 'dashboard.view', iconName: 'Home', group: 'Executive' },
  { id: 'school-profile', label: 'School Profile', href: '/modules/school-profile', permission: 'school_profile.view', iconName: 'Building2', group: 'Executive' },
  { id: 'school-governance', label: 'School Governance', href: '/modules/governance', permission: 'governance.view', iconName: 'Landmark', group: 'Executive' },
  { id: 'strategic-planning', label: 'Strategic Planning', href: '/modules/strategic-planning', permission: 'strategic_planning.view', iconName: 'Target', group: 'Executive' },

  // Academic & Students
  { id: 'academic-affairs', label: 'Academic Affairs', href: '/academics', permission: 'academic_reports.view', iconName: 'GraduationCap', group: 'Academics & Students' },
  { id: 'student-overview', label: 'Student Overview', href: '/students', permission: 'student_records.view_authorized', iconName: 'Users', group: 'Academics & Students' },
  { id: 'registrar-overview', label: 'Registrar Overview', href: '/modules/registrar', permission: 'registrar_overview.view', iconName: 'FileSpreadsheet', group: 'Academics & Students' },
  { id: 'teacher-overview', label: 'Teacher Overview', href: '/staff', permission: 'teacher_records.view_authorized', iconName: 'UserCheck', group: 'Academics & Students' },
  { id: 'staff-overview', label: 'Staff Overview', href: '/modules/staff-admin', permission: 'staff_records.view_authorized', iconName: 'Briefcase', group: 'Academics & Students' },
  { id: 'grades-sections', label: 'Grade and Section Overview', href: '/modules/grades-sections', permission: 'grades_sections.view', iconName: 'Layers', group: 'Academics & Students' },
  { id: 'attendance-overview', label: 'Attendance Overview', href: '/modules/attendance', permission: 'attendance_reports.view', iconName: 'CalendarCheck', group: 'Academics & Students' },
  { id: 'examination-overview', label: 'Examination Overview', href: '/exams', permission: 'examination_reports.view', iconName: 'ClipboardCheck', group: 'Academics & Students' },
  { id: 'results-performance', label: 'Results and Academic Performance', href: '/modules/results', permission: 'academic_reports.view', iconName: 'TrendingUp', group: 'Academics & Students' },

  // Finance, HR & Community
  { id: 'finance-overview', label: 'Finance Overview', href: '/finance', permission: 'finance_reports.view', iconName: 'Wallet', group: 'Finance & Resources' },
  { id: 'budget-management', label: 'Budget Management', href: '/modules/budget', permission: 'budget.view', iconName: 'PieChart', group: 'Finance & Resources' },
  { id: 'human-resources', label: 'Human Resources', href: '/modules/hr', permission: 'hr_overview.view', iconName: 'Award', group: 'Finance & Resources' },
  { id: 'department-management', label: 'Department Management', href: '/departments', permission: 'departments.view', iconName: 'Network', group: 'Finance & Resources' },
  { id: 'parent-relations', label: 'Parent and Guardian Relations', href: '/modules/parents', permission: 'parent_relations.view', iconName: 'HeartHandshake', group: 'Finance & Resources' },
  { id: 'student-welfare', label: 'Student Welfare', href: '/modules/welfare', permission: 'welfare_summary.view', iconName: 'ShieldPlus', group: 'Finance & Resources' },
  { id: 'discipline-overview', label: 'Discipline Overview', href: '/modules/discipline', permission: 'discipline_summary.view', iconName: 'Scale', group: 'Finance & Resources' },

  // Operations & Facilities
  { id: 'library-overview', label: 'Library Overview', href: '/modules/library', permission: 'library.view', iconName: 'BookOpen', group: 'Operations & Facilities' },
  { id: 'laboratory-overview', label: 'Laboratory Overview', href: '/modules/laboratory', permission: 'laboratory.view', iconName: 'FlaskConical', group: 'Operations & Facilities' },
  { id: 'procurement', label: 'Procurement', href: '/modules/procurement', permission: 'procurement.review', iconName: 'ShoppingCart', group: 'Operations & Facilities' },
  { id: 'inventory-assets', label: 'Inventory and Assets', href: '/modules/inventory', permission: 'inventory.view', iconName: 'Boxes', group: 'Operations & Facilities' },
  { id: 'ict-technology', label: 'ICT and Technology', href: '/modules/ict', permission: 'ict.view', iconName: 'Cpu', group: 'Operations & Facilities' },
  { id: 'transport', label: 'Transport', href: '/modules/transport', permission: 'transport.view', iconName: 'Bus', group: 'Operations & Facilities' },
  { id: 'security-facilities', label: 'Security and Facilities', href: '/modules/facilities', permission: 'facilities.view', iconName: 'ShieldAlert', group: 'Operations & Facilities' },

  // Assurance, Approvals & Governance Controls
  { id: 'quality-assurance', label: 'Quality Assurance', href: '/modules/quality-assurance', permission: 'quality_assurance.view', iconName: 'CheckCircle2', group: 'Assurance & Approvals' },
  { id: 'internal-audit', label: 'Internal Audit', href: '/modules/internal-audit', permission: 'audit_reports.view_authorized', iconName: 'FileSearch', group: 'Assurance & Approvals' },
  { id: 'meetings-actions', label: 'Meetings and Action Plans', href: '/modules/meetings', permission: 'meetings.view', iconName: 'CalendarDays', group: 'Assurance & Approvals' },
  { id: 'announcements', label: 'Announcements', href: '/announcements', permission: 'dashboard.view', iconName: 'Megaphone', group: 'Assurance & Approvals' },
  { id: 'approval-center', label: 'Approval Center', href: '/approvals', permission: 'dashboard.view', iconName: 'CheckSquare', group: 'Assurance & Approvals', badgeKey: 'approvals' },
  { id: 'reports-analytics', label: 'Reports and Analytics', href: '/reports', permission: 'reports.view', iconName: 'BarChart3', group: 'Assurance & Approvals' },
  { id: 'compliance-center', label: 'Compliance Center', href: '/modules/compliance', permission: 'compliance.view', iconName: 'ClipboardList', group: 'Assurance & Approvals' },

  // Personal & Security
  { id: 'notifications', label: 'Notifications', href: '/notifications', permission: 'messaging.use', iconName: 'Bell', group: 'Account & Security', badgeKey: 'notifications' },
  { id: 'messages', label: 'Messages', href: '/messages', permission: 'messaging.use', iconName: 'MessageSquare', group: 'Account & Security' },
  { id: 'my-profile', label: 'My Profile', href: '/profile', permission: 'school_profile.view', iconName: 'UserCircle', group: 'Account & Security' },
  { id: 'security-center', label: 'Security Center', href: '/security', permission: 'security_reports.view_authorized', iconName: 'Lock', group: 'Account & Security' },
  { id: 'help-support', label: 'Help and Support', href: '/modules/help', permission: 'school_profile.view', iconName: 'HelpCircle', group: 'Account & Security' },
];

export const ACCOUNT_NAV_ITEMS: NavItem[] = [
  { id: 'my-settings', label: 'Settings & Preferences', href: '/settings', permission: 'school_profile.view', iconName: 'SlidersHorizontal', group: 'Account & Security' },
];

export const ALL_NAV_ITEMS: NavItem[] = [...PORTAL_NAV_ITEMS, ...DIRECTOR_NAV_ITEMS, ...ACCOUNT_NAV_ITEMS];

const NAV_ID_KEY_MAP: Record<string, string> = {
  'governance-portal': 'portal.governance',
  'academic-affairs-portal': 'portal.academic-affairs',
  'registrar-portal': 'portal.registrar',
  'teacher-portal': 'portal.teacher',
  'dept-head-portal': 'portal.department-head',
  'grade-section-portal': 'portal.grade-section',
  'exam-portal': 'portal.examination',
  'attendance-portal': 'portal.attendance',
  'timetable-portal': 'portal.timetable',
  'library-portal': 'portal.library',
  'lab-portal': 'portal.laboratory',
  'finance-portal': 'portal.finance',
  'cashier-portal': 'portal.cashier',
  'hr-portal': 'portal.hr',
  'procurement-portal': 'portal.procurement',
  'health-portal': 'portal.health',
  'counseling-portal': 'portal.counseling',
  'discipline-portal': 'portal.discipline',
  'ict-portal': 'portal.ict',
  'clubs-portal': 'portal.clubs',
  'transport-portal': 'portal.transport',
  'facilities-portal': 'portal.facilities',
  'qa-portal': 'portal.quality-assurance',
  'system-admin-portal': 'portal.system-admin',
  'student-portal': 'portal.student',
  'parent-portal': 'portal.parent',
  'executive-dashboard': 'nav.dashboard',
  'school-profile': 'nav.schoolProfile',
  'school-governance': 'nav.governance',
  'strategic-planning': 'nav.strategicPlanning',
  'academic-affairs': 'nav.academic-affairs',
  'student-overview': 'nav.students',
  'registrar-overview': 'nav.registrar',
  'teacher-overview': 'nav.teachers',
  'staff-overview': 'nav.staff',
  'grades-sections': 'nav.grades-sections',
  'attendance-overview': 'nav.attendance',
  'examination-overview': 'nav.exams',
  'results-performance': 'nav.resultsPerformance',
  'finance-overview': 'nav.finance',
  'budget-management': 'nav.budgetManagement',
  'human-resources': 'nav.hr',
  'department-management': 'nav.departments',
  'parent-relations': 'nav.parentRelations',
  'student-welfare': 'nav.studentWelfare',
  'discipline-overview': 'nav.discipline',
  'library-overview': 'nav.library',
  'laboratory-overview': 'nav.laboratory',
  'procurement': 'nav.procurement',
  'inventory-assets': 'nav.inventory',
  'ict-technology': 'nav.ict',
  'transport': 'nav.transport',
  'security-facilities': 'nav.facilities',
  'quality-assurance': 'nav.qa',
  'internal-audit': 'nav.internalAudit',
  'meetings-actions': 'nav.meetingsActions',
  'announcements': 'nav.announcements',
  'approval-center': 'nav.approvals',
  'reports-analytics': 'nav.reports',
  'compliance-center': 'nav.complianceCenter',
  'notifications': 'nav.notifications',
  'messages': 'inboxTitle',
  'my-profile': 'myProfile',
  'security-center': 'securityCenter',
  'help-support': 'nav.helpSupport',
  'my-settings': 'settingsLink',
};

const NAV_GROUP_KEY_MAP: Record<string, string> = {
  Executive: 'groupExecutive',
  'Academics & Students': 'groupAcademics',
  'Finance & Resources': 'groupStudentAffairs',
  'Operations & Facilities': 'groupOperations',
  'Assurance & Approvals': 'groupSecurity',
  'Account & Security': 'groupPersonal',
  'Operational Portals': 'portalHubTitle',
};

export function getLocalizedNavLabel(
  item: NavItem,
  tr: (key: string, opts?: { defaultValue?: string }) => string
): string {
  const key = NAV_ID_KEY_MAP[item.id];
  if (!key) return item.label;
  return tr(`navigation:${key}`, { defaultValue: item.label });
}

export function getLocalizedGroupLabel(
  groupName: string,
  tr: (key: string, opts?: { defaultValue?: string }) => string
): string {
  const key = NAV_GROUP_KEY_MAP[groupName];
  if (!key) return groupName;
  return tr(`navigation:${key}`, { defaultValue: groupName });
}
