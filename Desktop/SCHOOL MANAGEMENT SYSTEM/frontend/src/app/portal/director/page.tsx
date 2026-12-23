'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Users, GraduationCap, CalendarCheck, Wallet, ShieldCheck,
  CheckSquare, TrendingUp, AlertCircle, Building2, FileText, BookOpen,
} from 'lucide-react';
import { PortalShell } from '@/components/PortalShell';
import { KpiCard } from '@/components/KpiCard';
import { ErrorState, LoadingState, StatusBadge } from '@/components/StateViews';
import { WorkflowInboxPanel } from '@/components/WorkflowInboxPanel';
import { usePortal } from '@/components/PortalContext';
import { ApiError, apiFetch } from '@/lib/api';
import { formatEtbCurrency } from '@/lib/ethiopianCalendar';
import { useTranslation } from '@/lib/i18n';
import { GradeReviewPanel } from '@/components/GradeReviewPanel';
import {
  SchoolHeadAttendanceDashboard,
  type SchoolHeadAttendanceData,
} from '@/components/SchoolHeadAttendanceDashboard';

interface DirectorOverview {
  serverTime: { ethiopian: string; gregorian: string; timeAddis: string };
  school: { name: string; currentAcademicYear: string; currentTerm: string };
  kpis: {
    totalStudents: number;
    totalStaff: number;
    attendanceRateToday: string;
    passRateLastTerm: string;
    pendingApprovals: number;
    openSecurityAlerts: number;
    budgetUtilizationPct: string;
    activeAnnouncements: number;
  };
  academicStructure?: {
    totalClasses: number;
    totalSubjects: number;
    totalAssignments: number;
    grades: Array<{ level: number; name: string; stream: string; sections_count: number }>;
  };
  attendanceDashboard?: SchoolHeadAttendanceData;
  recentAnnouncements: Array<{ id: string; title: string; priority: string; created_at: string }>;
  pendingApprovals: Array<{ id: string; request_code: string; request_type: string; title: string; status: string }>;
  departmentSummary: Array<{ code: string; name: string; staff_count: number; performance_score: string }>;
  securityAlerts: Array<{ id: string; alert_type: string; severity: string; created_at: string; summary: string }>;
}

export default function DirectorPortalPage() {
  const { language, calendarMode } = usePortal();
  const { t } = useTranslation('navigation');
  const [data, setData] = useState<DirectorOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setData(await apiFetch<DirectorOverview>('/director/overview-portal'));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load director overview.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  return (
    <PortalShell>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">{t('portal.director', { defaultValue: 'Director Executive Portal' })}</h1>
            {data && (
              <p className="text-xs text-slate-500 mt-1">
                {data.school.name} &mdash; {data.school.currentAcademicYear} &mdash; {data.serverTime.ethiopian}
              </p>
            )}
          </div>
        </div>

        {error && <ErrorState message={error} onRetry={load} />}
        {loading && <LoadingState />}

        {!loading && data && (
          <>
            {/* KPI Grid */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <KpiCard icon={<GraduationCap className="w-4 h-4" />} title="Total Students" value={String(data.kpis.totalStudents)} tone="indigo" />
              <KpiCard icon={<Users className="w-4 h-4" />} title="Total Staff" value={String(data.kpis.totalStaff)} tone="emerald" />
              <KpiCard icon={<CalendarCheck className="w-4 h-4" />} title="Attendance Today" value={`${data.kpis.attendanceRateToday}%`} tone="sky" />
              <KpiCard icon={<TrendingUp className="w-4 h-4" />} title="Pass Rate (Last Term)" value={`${data.kpis.passRateLastTerm}%`} tone="violet" />
              <KpiCard icon={<CheckSquare className="w-4 h-4" />} title="Pending Approvals" value={String(data.kpis.pendingApprovals)} tone="amber" />
              <KpiCard icon={<ShieldCheck className="w-4 h-4" />} title="Open Security Alerts" value={String(data.kpis.openSecurityAlerts)} tone="amber" />
              <KpiCard icon={<Wallet className="w-4 h-4" />} title="Budget Utilization" value={`${data.kpis.budgetUtilizationPct}%`} tone="emerald" />
              <KpiCard icon={<AlertCircle className="w-4 h-4" />} title="Active Announcements" value={String(data.kpis.activeAnnouncements)} tone="sky" />
            </div>

            {data.academicStructure && (
              <div className="executive-card p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                      <BookOpen className="w-4 h-4 text-indigo-600" />
                      Ethiopian MoE Curriculum &amp; {data.academicStructure.totalClasses}-Class Overview
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {data.academicStructure.totalClasses} classes across Grades 9–12 &bull; {data.academicStructure.totalSubjects} Ethiopian subject offerings &bull; {data.academicStructure.totalAssignments.toLocaleString()} teacher-subject allocations
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2 text-xs">
                    <Link href="/academics" className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white font-semibold hover:bg-indigo-700 transition">
                      Manage Subjects &amp; Assignments
                    </Link>
                    <Link href="/portal/grade-section" className="px-3 py-1.5 rounded-lg bg-slate-100 text-slate-800 font-semibold hover:bg-slate-200 transition">
                      View All {data.academicStructure.totalClasses} Classes
                    </Link>
                  </div>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
                  {data.academicStructure.grades.map((g) => (
                    <div key={`${g.level}-${g.stream}`} className="rounded-xl border border-slate-100 bg-slate-50 px-3 py-2.5">
                      <div className="font-bold text-slate-900">{g.name}</div>
                      <div className="text-[11px] text-slate-500">{g.stream}</div>
                      <div className="mt-1 text-xs font-extrabold text-indigo-700">{g.sections_count} classes</div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Joined Live School Head Attendance Dashboard */}
            <SchoolHeadAttendanceDashboard
              initialData={data.attendanceDashboard ?? null}
              calendarMode={calendarMode}
              language={language}
            />

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Pending Approvals */}
              <div className="executive-card p-6 space-y-3">
                <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <CheckSquare className="w-4 h-4 text-amber-600" /> Pending Approvals
                </h2>
                {data.pendingApprovals.length === 0 ? (
                  <p className="text-xs text-slate-500">No pending approvals.</p>
                ) : (
                  <div className="space-y-2 text-xs">
                    {data.pendingApprovals.slice(0, 6).map((a) => (
                      <div key={a.id} className="flex items-center justify-between p-3 rounded-xl bg-slate-50">
                        <div>
                          <strong className="text-slate-900">{a.title}</strong>
                          <div className="text-slate-500">{a.request_code} &bull; {a.request_type}</div>
                        </div>
                        <StatusBadge status={a.status} />
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Department Summary */}
              <div className="executive-card p-6 space-y-3">
                <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <Building2 className="w-4 h-4 text-indigo-600" /> Department Performance
                </h2>
                <div className="space-y-2 text-xs">
                  {data.departmentSummary.slice(0, 6).map((d) => (
                    <div key={d.code} className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50">
                      <span className="font-medium text-slate-900">{d.name}</span>
                      <div className="flex items-center gap-3 text-slate-600">
                        <span>{d.staff_count} staff</span>
                        <span
                          className={`font-bold ${Number(d.performance_score) >= 90 ? 'text-emerald-700' : Number(d.performance_score) >= 80 ? 'text-indigo-700' : 'text-amber-700'}`}
                        >
                          {d.performance_score}%
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Announcements */}
              <div className="executive-card p-6 space-y-3">
                <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <FileText className="w-4 h-4 text-indigo-600" /> Recent Announcements
                </h2>
                {data.recentAnnouncements.length === 0 ? (
                  <p className="text-xs text-slate-500">No announcements.</p>
                ) : (
                  <div className="space-y-2 text-xs">
                    {data.recentAnnouncements.map((a) => (
                      <div key={a.id} className="flex items-center justify-between p-3 rounded-xl bg-slate-50">
                        <span className="font-medium text-slate-900">{a.title}</span>
                        <StatusBadge status={a.priority} />
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Security Alerts */}
              <div className="executive-card p-6 space-y-3">
                <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-red-600" /> Security Alerts
                </h2>
                {data.securityAlerts.length === 0 ? (
                  <p className="text-xs text-slate-500">No open security alerts.</p>
                ) : (
                  <div className="space-y-2 text-xs">
                    {data.securityAlerts.slice(0, 5).map((a) => (
                      <div key={a.id} className="flex items-center justify-between p-3 rounded-xl bg-red-50 border border-red-100">
                        <div>
                          <span className="font-medium text-slate-900">{a.alert_type}</span>
                          <p className="text-slate-600 mt-0.5">{a.summary}</p>
                        </div>
                        <StatusBadge status={a.severity} />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <WorkflowInboxPanel defaultWorkflowType="DIRECTOR_TO_DEPARTMENT" workflowLabel="Executive Directive / Department Workflow" />

            {/* Grade Review Section */}
            <div className="executive-card p-6">
              <GradeReviewPanel />
            </div>
          </>
        )}
      </div>
    </PortalShell>
  );
}
