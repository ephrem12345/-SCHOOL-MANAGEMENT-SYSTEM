'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { PortalShell } from '@/components/PortalShell';
import { EmptyState, ErrorState, LoadingState, StatusBadge } from '@/components/StateViews';
import { usePortal } from '@/components/PortalContext';
import { ApiError, apiFetch } from '@/lib/api';
import { formatEtbCurrency, formatSchoolDate } from '@/lib/ethiopianCalendar';
import { useTranslation } from '@/lib/i18n';
import {
  SchoolHeadAttendanceDashboard,
  type SchoolHeadAttendanceData,
} from '@/components/SchoolHeadAttendanceDashboard';

const SLUG_TO_DOMAIN: Record<string, { navKey?: string; title: string; subtitle: string; domain?: string; dedicatedPortal?: string }> = {
  'school-profile': { navKey: 'nav.schoolProfile', title: 'School Profile', subtitle: 'Official institutional identity, academic calendar, and leadership contact details.' },
  governance: { navKey: 'nav.governance', title: 'School Governance', subtitle: 'PTSA Charter, Leadership Accountability, and Board Resolutions.', domain: 'GOVERNANCE', dedicatedPortal: '/portal/governance' },
  'strategic-planning': { navKey: 'nav.strategicPlanning', title: 'Strategic Planning', subtitle: 'Multi-year academic improvement and institutional capacity milestones.', domain: 'STRATEGIC_PLAN', dedicatedPortal: '/portal/governance' },
  registrar: { navKey: 'nav.registrar', title: 'Registrar Overview', subtitle: 'Admissions, Kebele transfers, withdrawals, and graduation readiness.', dedicatedPortal: '/portal/registrar' },
  'staff-admin': { navKey: 'nav.staff', title: 'Administrative Staff Overview', subtitle: 'Support and administrative staff deployment across departments.', dedicatedPortal: '/portal/hr' },
  'grades-sections': { navKey: 'nav.grades-sections', title: 'Grade & Section Overview', subtitle: 'Grades 9–12 streams, homeroom assignments, capacities, and gender balance.', dedicatedPortal: '/portal/grade-section' },
  attendance: { navKey: 'nav.attendance', title: 'Attendance Overview', subtitle: 'Daily student, teacher, and staff attendance verification across terms.', dedicatedPortal: '/portal/attendance' },
  results: { navKey: 'nav.resultsPerformance', title: 'Results & Academic Performance', subtitle: 'Grade and subject performance indicators across semesters.', dedicatedPortal: '/portal/examination' },
  budget: { navKey: 'nav.budgetManagement', title: 'Budget Management', subtitle: 'Approved budget lines, commitments, and utilization controls.', dedicatedPortal: '/portal/finance' },
  hr: { navKey: 'nav.hr', title: 'Human Resources', subtitle: 'Workforce distribution, CPD training hours, and leave governance.', dedicatedPortal: '/portal/hr' },
  parents: { navKey: 'nav.parentRelations', title: 'Parent & Guardian Relations', subtitle: 'Parent conference schedules and community engagement updates.', domain: 'PARENT_ENGAGEMENT' },
  welfare: { navKey: 'nav.studentWelfare', title: 'Student Welfare (Aggregated)', subtitle: 'Non-confidential student welfare retention metrics. Individual counseling cases remain strictly isolated by PostgreSQL RLS.', domain: 'WELFARE_SUMMARY' },
  discipline: { navKey: 'nav.discipline', title: 'Discipline Overview (Aggregated)', subtitle: 'Non-confidential campus conduct indicators. Sensitive case files remain protected.', domain: 'DISCIPLINE_SUMMARY', dedicatedPortal: '/portal/discipline' },
  library: { navKey: 'nav.library', title: 'Library Overview', subtitle: 'Textbook ratios, catalog inventory, and reading hall utilization.', domain: 'LIBRARY', dedicatedPortal: '/portal/library' },
  laboratory: { navKey: 'nav.laboratory', title: 'Laboratory Overview', subtitle: 'Physics, Chemistry, and Biology lab readiness and safety inspections.', domain: 'LABORATORY', dedicatedPortal: '/portal/laboratory' },
  procurement: { navKey: 'nav.procurement', title: 'Procurement Oversight', subtitle: 'Competitive vendor tenders and procurement workflow pipeline.', dedicatedPortal: '/portal/procurement' },
  inventory: { navKey: 'nav.inventory', title: 'Inventory & Assets', subtitle: 'Fixed asset register, classroom furnishings, and physical audit status.', domain: 'INVENTORY_ASSET', dedicatedPortal: '/portal/procurement' },
  ict: { navKey: 'nav.ict', title: 'ICT & Technology', subtitle: 'Computer labs, campus network connectivity, and digital systems.', domain: 'ICT', dedicatedPortal: '/portal/ict' },
  transport: { navKey: 'nav.transport', title: 'Transport Operations', subtitle: 'Staff transport and official examination logistics fleet.', domain: 'TRANSPORT', dedicatedPortal: '/portal/transport' },
  facilities: { navKey: 'nav.facilities', title: 'Security & Facilities', subtitle: 'Campus perimeter security, borehole water, solar backup, and maintenance.', domain: 'FACILITY_SECURITY', dedicatedPortal: '/portal/facilities' },
  'quality-assurance': { navKey: 'nav.qa', title: 'Quality Assurance', subtitle: 'MoE School Inspection Framework benchmarks and SIP evaluation.', domain: 'QUALITY_ASSURANCE', dedicatedPortal: '/portal/quality-assurance' },
  'internal-audit': { navKey: 'nav.internalAudit', title: 'Internal Audit', subtitle: 'Tamper-resistant hash-chained institutional audit log and verification.' },
  meetings: { navKey: 'nav.meetingsActions', title: 'Meetings & Action Plans', subtitle: 'Executive leadership meetings and action-item closure tracking.', domain: 'MEETING_ACTION', dedicatedPortal: '/portal/governance' },
  compliance: { navKey: 'nav.complianceCenter', title: 'Compliance Center', subtitle: 'Regional & Ministry of Education statutory filing compliance.', domain: 'COMPLIANCE' },
  notifications: { navKey: 'nav.notifications', title: 'Notifications', subtitle: 'Director alerts, pending approvals, and security notices.' },
  profile: { navKey: 'myProfile', title: 'My Profile', subtitle: 'Authorized Director identity, clearance ceiling, and delegated limits.' },
  help: { navKey: 'nav.helpSupport', title: 'Help & Support', subtitle: 'AMHSMS operational guide, Ethiopian calendar rules, and escalation contacts.' },
};

export default function DynamicModulePage() {
  const params = useParams<{ slug: string }>();
  const slug = String(params?.slug ?? 'governance');
  const meta = SLUG_TO_DOMAIN[slug] || { title: slug.replace(/-/g, ' ').toUpperCase(), subtitle: 'Executive operational module' };

  const { user, permissions, language, calendarMode, hasPermission } = usePortal();
  const { t } = useTranslation('operations');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [payload, setPayload] = useState<Record<string, unknown> | null>(null);

  // School Profile edit state
  const [motto, setMotto] = useState('');
  const [currentTerm, setCurrentTerm] = useState('');
  const [saveMsg, setSaveMsg] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      if (meta.domain) {
        const res = await apiFetch<Record<string, unknown>>(`/director/modules/${meta.domain}`);
        setPayload(res);
      } else if (slug === 'school-profile') {
        const res = await apiFetch<{ school: Record<string, string> }>('/director/school-profile');
        setPayload(res);
        setMotto(res.school?.motto || '');
        setCurrentTerm(res.school?.current_term || '');
      } else if (slug === 'grades-sections') {
        setPayload(await apiFetch('/director/grades-sections'));
      } else if (slug === 'attendance') {
        setPayload(await apiFetch('/director/attendance'));
      } else if (slug === 'registrar') {
        setPayload(await apiFetch('/director/students'));
      } else if (slug === 'staff-admin' || slug === 'hr') {
        setPayload(await apiFetch('/director/staff'));
      } else if (slug === 'results') {
        setPayload(await apiFetch('/director/academics'));
      } else if (slug === 'budget' || slug === 'procurement') {
        setPayload(await apiFetch('/director/finance'));
      } else if (slug === 'internal-audit') {
        setPayload(await apiFetch('/security/audit-logs'));
      } else if (slug === 'notifications') {
        setPayload(await apiFetch('/director/notifications'));
      } else {
        setPayload({ ok: true });
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [meta.domain, slug, t]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleSchoolSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaveMsg('');
    try {
      await apiFetch('/director/school-profile', {
        method: 'PATCH',
        body: JSON.stringify({ motto, currentTerm }),
      });
      setSaveMsg(t('common:updatedSuccess'));
      await loadData();
    } catch (err) {
      setSaveMsg(err instanceof ApiError ? err.message : t('common:loadFailed'));
    }
  };

  const markNotifRead = async (id: string) => {
    await apiFetch(`/director/notifications/${id}/read`, { method: 'POST' });
    await loadData();
  };

  return (
    <PortalShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">
              {meta.navKey ? t(`navigation:${meta.navKey}`) : meta.title}
            </h1>
            <p className="text-xs text-slate-500 mt-1">
              {SLUG_TO_DOMAIN[slug] ? t(`mod.${slug}.subtitle`, { defaultValue: meta.subtitle }) : t('modulesDefaultSubtitle')}
            </p>
          </div>
          {meta.dedicatedPortal && (
            <Link
              href={meta.dedicatedPortal}
              className="rounded-xl border border-indigo-200 bg-indigo-50 text-indigo-700 text-xs font-semibold px-3.5 py-2 hover:bg-indigo-100"
            >
              {t('openOperationalPortal')}
            </Link>
          )}
        </div>

        {loading && <LoadingState />}
        {!loading && error && <ErrorState message={error} onRetry={loadData} />}

        {!loading && !error && payload && (
          <>
            {/* Domain Governance Items */}
            {meta.domain && Array.isArray(payload.items) && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {(payload.items as Array<{
                  id: string;
                  code: string;
                  title: string;
                  owner_department: string;
                  status: string;
                  metric_label: string;
                  metric_value: string;
                  due_or_updated_date: string;
                  details: string;
                }>).map((item) => (
                  <div key={item.id} className="executive-card p-5 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="text-[11px] font-mono text-indigo-600 font-semibold">{item.code}</span>
                        <h3 className="text-sm font-bold text-slate-900">{item.title}</h3>
                      </div>
                      <StatusBadge status={item.status} />
                    </div>
                    <p className="text-xs text-slate-600">{item.details}</p>
                    <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs">
                      <span className="text-slate-500">{item.owner_department}</span>
                      <span className="font-bold text-slate-900">
                        {item.metric_label}: {item.metric_value}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* School Profile */}
            {slug === 'school-profile' && payload.school && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="executive-card p-6 space-y-3 text-xs">
                  <h2 className="text-base font-bold text-slate-900">{t('institutionOverview')}</h2>
                  {Object.entries(payload.school as Record<string, string>)
                    .filter(([k]) => !['id', 'updated_at'].includes(k))
                    .map(([k, v]) => (
                      <div key={k} className="flex justify-between gap-4 border-b border-slate-100 pb-2">
                        <span className="text-slate-500 capitalize">{k.replace(/_/g, ' ')}</span>
                        <span className="font-medium text-slate-900 text-right">{String(v)}</span>
                      </div>
                    ))}
                </div>
                {hasPermission('school_profile.update') && (
                  <form onSubmit={handleSchoolSave} className="executive-card p-6 space-y-4">
                    <h2 className="text-base font-bold text-slate-900">{t('updateInstitutionalSettings')}</h2>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">{t('schoolMottoLabel')}</label>
                      <input
                        type="text"
                        value={motto}
                        onChange={(e) => setMotto(e.target.value)}
                        className="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">{t('activeTermLabel')}</label>
                      <input
                        type="text"
                        value={currentTerm}
                        onChange={(e) => setCurrentTerm(e.target.value)}
                        className="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-sm"
                      />
                    </div>
                    {saveMsg && <p className="text-xs text-indigo-700 bg-indigo-50 px-3 py-2 rounded-lg">{saveMsg}</p>}
                    <button type="submit" className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700">
                      {t('saveProfileChanges')}
                    </button>
                  </form>
                )}
              </div>
            )}

            {/* Grades & Sections */}
            {slug === 'grades-sections' && Array.isArray(payload.sections) && (
              <div className="executive-card p-6 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 text-slate-500">
                      <th className="py-2 pr-4">{t('academic:section')}</th>
                      <th className="py-2 pr-4">{t('academic:gradeLevel')}</th>
                      <th className="py-2 pr-4">{t('homeroomTeacher')}</th>
                      <th className="py-2 pr-4">{t('enrolledCapacity')}</th>
                      <th className="py-2">{t('genderSplitCol')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(payload.sections as Array<{ id: string; name: string; grade_name: string; homeroom_teacher_name: string; enrolled_count: number; capacity: number; male_count: number; female_count: number }>).map((sec) => (
                      <tr key={sec.id}>
                        <td className="py-2.5 pr-4 font-bold text-indigo-600">{sec.name}</td>
                        <td className="py-2.5 pr-4">{sec.grade_name}</td>
                        <td className="py-2.5 pr-4">{sec.homeroom_teacher_name || 'Assigned'}</td>
                        <td className="py-2.5 pr-4">{sec.enrolled_count} / {sec.capacity}</td>
                        <td className="py-2.5">{sec.male_count}M / {sec.female_count}F</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* Attendance Overview */}
            {slug === 'attendance' && (
              <SchoolHeadAttendanceDashboard
                initialData={(payload.headDashboard as SchoolHeadAttendanceData | undefined) ?? null}
                calendarMode={calendarMode}
                language={language}
              />
            )}
            {slug === 'attendance' && Array.isArray(payload.attendanceStats) && (
              <div className="executive-card p-6 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 text-slate-500">
                      <th className="py-2 pr-4">{t('common:ethiopianDateLabel')}</th>
                      <th className="py-2 pr-4">{t('common:gregorianDateLabel')}</th>
                      <th className="py-2 pr-4">{t('studentsPresent')}</th>
                      <th className="py-2 pr-4">{t('teachersPresent')}</th>
                      <th className="py-2">{t('adminStaffPresent')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(payload.attendanceStats as Array<{ stat_date: string; ethiopian_date: string; student_present: number; student_total: number; teacher_present: number; teacher_total: number; admin_present: number; admin_total: number }>).map((a) => (
                      <tr key={a.stat_date}>
                        <td className="py-2.5 pr-4 font-semibold">{a.ethiopian_date}</td>
                        <td className="py-2.5 pr-4 text-slate-500">{a.stat_date}</td>
                        <td className="py-2.5 pr-4">{a.student_present} / {a.student_total}</td>
                        <td className="py-2.5 pr-4">{a.teacher_present} / {a.teacher_total}</td>
                        <td className="py-2.5">{a.admin_present} / {a.admin_total}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* Internal Audit */}
            {slug === 'internal-audit' && Array.isArray(payload.logs) && (
              <div className="executive-card p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-bold text-slate-900">{t('auditChainTitle')}</h2>
                  <StatusBadge status={(payload.chainVerification as { valid: boolean })?.valid ? 'SUCCESS' : 'CRITICAL'} />
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-100 text-slate-500">
                        <th className="py-2 pr-3">{t('seqCol')}</th>
                        <th className="py-2 pr-3">{t('actorCol')}</th>
                        <th className="py-2 pr-3">{t('actionCol')}</th>
                        <th className="py-2 pr-3">{t('resourceCol')}</th>
                        <th className="py-2 pr-3">{t('outcomeCol')}</th>
                        <th className="py-2">{t('common:date')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(payload.logs as Array<{ id: string; seq_num: number; actor_username: string; action: string; resource_type: string; outcome: string; created_at: string }>).map((l) => (
                        <tr key={l.id}>
                          <td className="py-2 pr-3 font-mono">#{l.seq_num}</td>
                          <td className="py-2 pr-3">{l.actor_username || 'system'}</td>
                          <td className="py-2 pr-3 font-semibold">{l.action}</td>
                          <td className="py-2 pr-3">{l.resource_type}</td>
                          <td className="py-2 pr-3"><StatusBadge status={l.outcome} /></td>
                          <td className="py-2">{formatSchoolDate(l.created_at, calendarMode, language)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Notifications */}
            {slug === 'notifications' && Array.isArray(payload.notifications) && (
              <div className="space-y-3">
                {(payload.notifications as Array<{ id: string; title: string; message: string; severity: string; read_at: string | null; created_at: string }>).length === 0 ? (
                  <EmptyState message={t('common:noNotifications')} />
                ) : (
                  (payload.notifications as Array<{ id: string; title: string; message: string; severity: string; read_at: string | null; created_at: string }>).map((n) => (
                    <div key={n.id} className="executive-card p-5 flex items-start justify-between gap-4">
                      <div>
                        <div className="flex items-center gap-2">
                          <StatusBadge status={n.severity} />
                          <h3 className="text-sm font-bold text-slate-900">{n.title}</h3>
                        </div>
                        <p className="text-xs text-slate-600 mt-1">{n.message}</p>
                      </div>
                      {!n.read_at && (
                        <button
                          type="button"
                          onClick={() => markNotifRead(n.id)}
                          className="text-xs font-semibold text-indigo-600 hover:underline shrink-0"
                        >
                          {t('markReadBtn')}
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>
            )}

            {/* My Profile */}
            {slug === 'profile' && user && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="executive-card p-6 space-y-3 text-xs">
                  <h2 className="text-base font-bold text-slate-900">{t('directorAuthProfile')}</h2>
                  <div className="flex justify-between border-b border-slate-100 pb-2"><span className="text-slate-500">{t('academic:fullName')}</span><strong>{user.fullName}</strong></div>
                  <div className="flex justify-between border-b border-slate-100 pb-2"><span className="text-slate-500">{t('common:usernameLabel')}</span><strong>{user.username}</strong></div>
                  <div className="flex justify-between border-b border-slate-100 pb-2"><span className="text-slate-500">{t('common:roleLabel')}</span><strong>{user.roleName}</strong></div>
                  <div className="flex justify-between border-b border-slate-100 pb-2"><span className="text-slate-500">{t('common:academicYearLabel')}</span><strong>{user.assignedAcademicYear}</strong></div>
                  <div className="flex justify-between border-b border-slate-100 pb-2"><span className="text-slate-500">{t('approvalLimitLabel')}</span><strong>{formatEtbCurrency(user.approvalLimitEtb, language)}</strong></div>
                  <div className="flex justify-between border-b border-slate-100 pb-2"><span className="text-slate-500">{t('common:classificationLabel')}</span><strong>{user.dataClassificationCeiling}</strong></div>
                  <div className="flex justify-between"><span className="text-slate-500">{t('common:mfaStatusLabel')}</span><StatusBadge status={user.mfaEnabled ? 'ACTIVE' : 'DISABLED'} /></div>
                </div>
                <div className="executive-card p-6 space-y-3">
                  <h2 className="text-base font-bold text-slate-900">{t('authorizedGrantsTitle')} ({permissions.length})</h2>
                  <div className="flex flex-wrap gap-1.5">
                    {permissions.map((p) => (
                      <span key={p} className="px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-700 font-mono text-[11px]">
                        {p}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Help & Support */}
            {slug === 'help' && (
              <div className="executive-card p-6 space-y-4 text-xs text-slate-600">
                <h2 className="text-base font-bold text-slate-900">AMHSMS School Head Operational Guide</h2>
                <p>1. <strong>Step-Up Authentication:</strong> Approving transactions &ge; 50,000 ETB, finalizing examination results, exporting restricted PDF/Excel reports, or changing security credentials requires a fresh 5-minute step-up verification.</p>
                <p>2. <strong>Confidential Records Isolation:</strong> Raw student health, counseling, safeguarding cases, and bank signatory credentials are protected by PostgreSQL Row-Level Security and require separate authorized custodian emergency grants.</p>
                <p>3. <strong>Quick Links:</strong> <Link href="/security" className="text-indigo-600 font-semibold hover:underline">Security Center</Link> • <Link href="/approvals" className="text-indigo-600 font-semibold hover:underline">Approval Center</Link> • <Link href="/reports" className="text-indigo-600 font-semibold hover:underline">Reports & Analytics</Link></p>
              </div>
            )}

            {/* Shared data views rendered directly from live PostgreSQL APIs */}
            {slug === 'registrar' && Array.isArray(payload.students) && (
              <div className="executive-card p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-bold text-slate-900">Admissions, Transfers & Enrollment Summary</h2>
                  <Link href="/students" className="text-xs font-semibold text-indigo-600 hover:underline">Full Student Directory →</Link>
                </div>
                <div className="grid grid-cols-2 md:grid-cols-3 gap-3 text-xs">
                  {Object.entries((payload.summary as Record<string, string>) || {}).map(([k, v]) => (
                    <div key={k} className="rounded-xl bg-slate-50 p-3 border border-slate-100">
                      <div className="text-slate-500 capitalize">{k.replace(/_/g, ' ')}</div>
                      <div className="text-lg font-bold text-slate-900 mt-1">{v}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {(slug === 'staff-admin' || slug === 'hr') && Array.isArray(payload.staff) && (
              <div className="executive-card p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-bold text-slate-900">Staff & Human Resources Breakdown</h2>
                  <Link href="/staff" className="text-xs font-semibold text-indigo-600 hover:underline">Full Staff Roster →</Link>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  {(payload.staff as Array<{ id: string; full_name: string; staff_category: string; department_name: string; training_hours: number; status: string }>)
                    .filter((s) => slug === 'hr' || s.staff_category === 'ADMIN_STAFF')
                    .slice(0, 12)
                    .map((s) => (
                      <div key={s.id} className="flex items-center justify-between p-3 rounded-xl bg-slate-50">
                        <div>
                          <div className="font-semibold text-slate-900">{s.full_name}</div>
                          <div className="text-slate-500">{s.department_name} • {s.training_hours} CPD hrs</div>
                        </div>
                        <StatusBadge status={s.status} />
                      </div>
                    ))}
                </div>
              </div>
            )}

            {slug === 'results' && Array.isArray(payload.grades) && (
              <div className="executive-card p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-bold text-slate-900">Grade & Stream Academic Mastery</h2>
                  <Link href="/academics" className="text-xs font-semibold text-indigo-600 hover:underline">Full Academics Workbench →</Link>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                  {(payload.grades as Array<{ id: string; name: string; stream: string; avg_score: string; target_pass_rate: string }>).map((g) => (
                    <div key={g.id} className="rounded-xl bg-slate-50 p-4 border border-slate-100">
                      <div className="font-bold text-slate-900">{g.name}</div>
                      <div className="text-slate-500">{g.stream}</div>
                      <div className="mt-2 font-bold text-indigo-600">Avg: {g.avg_score}% • Target: {g.target_pass_rate}%</div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {(slug === 'budget' || slug === 'procurement') && Array.isArray(payload.accounts) && (
              <div className="executive-card p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-bold text-slate-900">
                    {slug === 'budget' ? 'Budget Allocation & Utilization (ETB)' : 'Procurement Requests Pipeline'}
                  </h2>
                  <Link href="/finance" className="text-xs font-semibold text-indigo-600 hover:underline">Full Finance Ledger →</Link>
                </div>
                <div className="space-y-2.5 text-xs">
                  {slug === 'budget'
                    ? (payload.accounts as Array<{ id: string; budget_code: string; subcategory: string; allocated_etb: string; utilized_etb: string }>).map((a) => (
                        <div key={a.id} className="flex items-center justify-between p-3 rounded-xl bg-slate-50">
                          <div>
                            <span className="font-mono text-indigo-600 mr-2">{a.budget_code}</span>
                            <strong className="text-slate-900">{a.subcategory}</strong>
                          </div>
                          <div>
                            <strong>{Number(a.utilized_etb).toLocaleString()}</strong> / {Number(a.allocated_etb).toLocaleString()} ETB
                          </div>
                        </div>
                      ))
                    : (payload.procurementRequests as Array<{ id: string; item_summary: string; vendor_name: string; estimated_cost_etb: string; status: string }>).map((p) => (
                        <div key={p.id} className="flex items-center justify-between p-3 rounded-xl bg-slate-50">
                          <div>
                            <div className="font-semibold text-slate-900">{p.item_summary}</div>
                            <div className="text-slate-500">{p.vendor_name}</div>
                          </div>
                          <div className="flex items-center gap-3">
                            <strong>{Number(p.estimated_cost_etb).toLocaleString()} ETB</strong>
                            <StatusBadge status={p.status} />
                          </div>
                        </div>
                      ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </PortalShell>
  );
}
