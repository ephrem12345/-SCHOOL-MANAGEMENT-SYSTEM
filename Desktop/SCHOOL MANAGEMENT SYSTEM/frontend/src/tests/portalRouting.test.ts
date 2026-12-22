import { describe, it, expect } from 'vitest';
import { ALL_NAV_ITEMS, getPortalHomePath } from '../lib/navigation';

describe('Role-separated 26-portal landing routing & navigation', () => {
  it('routes all AMHSMS roles cleanly to their authorized portal home', () => {
    expect(getPortalHomePath(['dashboard.view'], 'DIRECTOR')).toBe('/portal/director');
    expect(getPortalHomePath(['portal.governance.view'], 'GOVERNANCE')).toBe('/portal/governance');
    expect(getPortalHomePath(['portal.academic_affairs.view'], 'ACADEMIC_AFFAIRS')).toBe('/portal/academic-affairs');
    expect(getPortalHomePath(['portal.department.view'], 'DEPARTMENT_HEAD')).toBe('/portal/department-head');
    expect(getPortalHomePath(['portal.grade_section.view'], 'GRADE_HEAD')).toBe('/portal/grade-section');
    expect(getPortalHomePath(['portal.exam.view'], 'EXAM_COORDINATOR')).toBe('/portal/examination');
    expect(getPortalHomePath(['portal.attendance.view'], 'ATTENDANCE_OFFICER')).toBe('/portal/attendance');
    expect(getPortalHomePath(['portal.laboratory.view'], 'LAB_TECHNICIAN')).toBe('/portal/laboratory');
    expect(getPortalHomePath(['portal.cashier.view'], 'CASHIER')).toBe('/portal/cashier');
    expect(getPortalHomePath(['portal.hr.view'], 'HR_MANAGER')).toBe('/portal/hr');
    expect(getPortalHomePath(['portal.procurement.view'], 'PROCUREMENT_OFFICER')).toBe('/portal/procurement');
    expect(getPortalHomePath(['portal.health.view'], 'NURSE')).toBe('/portal/health');
    expect(getPortalHomePath(['portal.counseling.view'], 'COUNSELOR')).toBe('/portal/counseling');
    expect(getPortalHomePath(['portal.discipline.view'], 'DISCIPLINE_OFFICER')).toBe('/portal/discipline');
    expect(getPortalHomePath(['portal.ict.view'], 'ICT_COORDINATOR')).toBe('/portal/ict');
    expect(getPortalHomePath(['portal.clubs.view'], 'SPORTS_COORDINATOR')).toBe('/portal/clubs');
    expect(getPortalHomePath(['portal.transport.view'], 'TRANSPORT_COORDINATOR')).toBe('/portal/transport');
    expect(getPortalHomePath(['portal.facilities.view'], 'FACILITY_SECURITY_OFFICER')).toBe('/portal/facilities');
    expect(getPortalHomePath(['portal.qa.view'], 'QA_OFFICER')).toBe('/portal/quality-assurance');
    expect(getPortalHomePath(['portal.system_admin.view'], 'SYSTEM_ADMIN')).toBe('/portal/system-admin');
    expect(getPortalHomePath(['security_soc.overview.view'], 'SECURITY_OFFICER')).toBe('/security');
    expect(getPortalHomePath(['portal.registrar.view'], 'REGISTRAR')).toBe('/portal/registrar');
    expect(getPortalHomePath(['portal.teacher.view'], 'TEACHER')).toBe('/portal/teacher');
    expect(getPortalHomePath(['portal.finance.view'], 'FINANCE_OFFICER')).toBe('/portal/finance');
    expect(getPortalHomePath(['portal.parent.view'], 'PARENT')).toBe('/portal/parent');
    expect(getPortalHomePath(['portal.student.view'], 'STUDENT')).toBe('/portal/student');
    expect(getPortalHomePath(['library.manage'], 'LIBRARIAN')).toBe('/portal/library');
    expect(getPortalHomePath(['audit_reports.view_authorized'], 'AUDITOR')).toBe('/security');
    expect(getPortalHomePath(['school_profile.view'], 'GUEST')).toBe('/profile');
  });

  it('registers all 26 operational portal entries without duplicate nav IDs', () => {
    const ids = ALL_NAV_ITEMS.map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
