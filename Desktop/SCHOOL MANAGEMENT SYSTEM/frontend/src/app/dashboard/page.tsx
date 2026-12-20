'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Users,
  UserCheck,
  CalendarCheck,
  CheckSquare,
  GraduationCap,
  Wallet,
  Megaphone,
  ShieldCheck,
  ArrowRight,
  Building2,
} from 'lucide-react';
import { PortalShell } from '@/components/PortalShell';
import { KpiCard } from '@/components/KpiCard';
import { OverviewSplineChart } from '@/components/OverviewSplineChart';
import { ErrorState, LoadingState, StatusBadge } from '@/components/StateViews';
import { WorkflowInboxPanel } from '@/components/WorkflowInboxPanel';
import { usePortal } from '@/components/PortalContext';
import { ApiError, apiFetch } from '@/lib/api';
import { formatEtbCurrency, formatSchoolDate } from '@/lib/ethiopianCalendar';
import { useTranslation } from '@/lib/i18n';

interface OverviewResponse {
  serverTime: { ethiopian: string; gregorian: string; timeAddis: string };
  school: {
    name: string;
    code: string;
    region: string;
    zone: string;
    woreda: string;
    current_academic_year: string;
    current_term: string;
  };
  kpis: {
    totalStudents: number;
    maleStudents: number;
    femaleStudents: number;
    activeTeachers: number;
    totalTeachers: number;
    adminStaff: number;
    gradesCount: number;
    sectionsCount: number;
    studentAttendanceRate: number;
    teacherAttendanceRate: number;
    staffAttendanceRate?: number;
    academicAverageGpa: number;
    studentsAtRisk: number;
    studentsNeedingSupport: number;
    pendingApprovalsCount: number;
    examsPendingApproval: number;
    examsPublished: number;
    budgetAllocatedEtb: number;
    budgetUtilizedEtb: number;
    budgetUtilizationPct: number;
    totalIncomeEtb: number;
    unreadNotifications: number;
    criticalSecurityAlertsCount?: number;
  };
  historicalComparison?: {
    earliestAttendanceRate: number;
    latestAttendanceRate: number;
    attendanceDeltaPct: number;
  };
  departmentPerformance?: Array<{
    id: string;
    code: string;
    name: string;
    head_name: string;
    performance_score: string;
  }>;
  admissionsSummary?: Array<{ status: string; count: number }>;
  criticalAlerts?: Array<{ id: string; severity: string; title: string; created_at: string }>;
  attendanceTrend: Array<{
    date: string;
    ethiopianDate: string;
    studentRate: number;
    teacherRate: number;
  }>;
  gradePerformance: Array<{
    name: string;
    level: number;
    stream: string;
    avgScore: number;
    targetPassRate: number;
    studentCount: number;
  }>;
  pendingApprovals: Array<{
    id: string;
    request_code: string;
    request_type: string;
    title: string;
    requester_name: string;
    amount_etb: string | null;
    status: string;
    submitted_at: string;
  }>;
  announcements: Array<{
    id: string;
    title: string;
    body: string;
    audience: string;
    priority: string;
    published_at: string;
  }>;
  recentActivities: Array<{
    id: string;
    seq_num: number;
    actor_username: string | null;
    action: string;
    resource_type: string;
    outcome: string;
    created_at: string;
  }>;
}

export default function ExecutiveDashboardPage() {
  const { user, language, calendarMode, setBadgeCounts } = usePortal();
  const { t } = useTranslation('academic');

  const [data, setData] = useState<OverviewResponse | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<OverviewResponse>('/director/overview');
      setData(res);
      setBadgeCounts(res.kpis.pendingApprovalsCount, res.kpis.unreadNotifications);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : t('common:loadFailed')
      );
    } finally {
      setLoading(false);
    }
  }, [setBadgeCounts, t]);

  useEffect(() => {
    if (user) loadOverview();
  }, [user, loadOverview]);

  return (
    <PortalShell>
      {loading && <LoadingState />}
      {!loading && error && <ErrorState message={error} onRetry={loadOverview} />}

      {!loading && data && (
        <div className="space-y-6">
          {/* Welcome Header Row */}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h1 className="text-2xl lg:text-3xl font-bold text-slate-900 tracking-tight">
                {t('common:welcomePrefix')}, {user?.fullName}!
              </h1>
              <p className="text-sm text-slate-500 mt-1">
                {t('common:brandFull')} ({data.school.code})
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="executive-card px-4 py-2 text-xs font-semibold text-slate-700 flex items-center gap-2">
                <Building2 className="w-4 h-4 text-indigo-600" />
                <span>
                  {data.school.current_academic_year} • {data.school.current_term}
                </span>
              </div>
              <div className="executive-card px-4 py-2 text-xs font-medium text-slate-600">
                {formatSchoolDate(new Date(), calendarMode, language)}
              </div>
            </div>
          </div>

          {/* Primary 4 KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <KpiCard
              title={t('totalStudents')}
              value={data.kpis.totalStudents.toLocaleString()}
              trend={`${data.kpis.maleStudents}M / ${data.kpis.femaleStudents}F`}
              subtitle={`${data.kpis.gradesCount} ${t('gradeLevel')} • ${data.kpis.sectionsCount} ${t('section')}`}
              tone="indigo"
              icon={<Users className="w-6 h-6" />}
            />
            <KpiCard
              title={t('totalTeachers')}
              value={data.kpis.activeTeachers}
              trend={`${data.kpis.teacherAttendanceRate}%`}
              subtitle={`${t('totalStaff')}: ${data.kpis.adminStaff}`}
              tone="violet"
              icon={<UserCheck className="w-6 h-6" />}
            />
            <KpiCard
              title={t('studentAttendance')}
              value={`${data.kpis.studentAttendanceRate}%`}
              trend={`${t('gpa')}: ${data.kpis.academicAverageGpa}%`}
              subtitle={`${t('earlyWarningTitle')}: ${data.kpis.studentsAtRisk}`}
              tone="emerald"
              icon={<CalendarCheck className="w-6 h-6" />}
            />
            <KpiCard
              title={t('operations:pendingApprovals')}
              value={data.kpis.pendingApprovalsCount}
              trend={`${data.kpis.budgetUtilizationPct}%`}
              positive={data.kpis.pendingApprovalsCount <= 5}
              subtitle={`${t('examPerformance')}: ${data.kpis.examsPendingApproval}`}
              tone="sky"
              icon={<CheckSquare className="w-6 h-6" />}
            />
          </div>

          {/* Main 2-Column Analytical Grid */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
            {/* Left 8 columns: Spline Overview Chart + Grade Performance */}
            <div className="xl:col-span-8 space-y-6">
              <OverviewSplineChart
                title={t('studentAttendance')}
                primaryLabel={t('studentAttendance')}
                secondaryLabel={t('staffAttendance')}
                data={data.attendanceTrend.map((pt) => ({
                  label:
                    calendarMode === 'ETHIOPIAN'
                      ? pt.ethiopianDate.replace(/, \d+ E\.C\./, '')
                      : pt.date.slice(5),
                  primary: pt.studentRate,
                  secondary: pt.teacherRate,
                }))}
              />

              {/* Grade Academic Performance */}
              <div className="executive-card p-6">
                <div className="flex items-center justify-between mb-4">
                  <div className="flex items-center gap-2">
                    <GraduationCap className="w-5 h-5 text-indigo-600" />
                    <h3 className="text-base font-bold text-slate-900">
                      {t('grades912')}
                    </h3>
                  </div>
                  <Link
                    href="/academics"
                    className="text-xs font-semibold text-indigo-600 hover:text-indigo-700 inline-flex items-center gap-1"
                  >
                    {t('common:view')} <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {data.gradePerformance.map((g) => (
                    <div
                      key={`${g.level}-${g.stream}`}
                      className="rounded-xl border border-slate-100 bg-slate-50/70 p-4"
                    >
                      <div className="flex items-center justify-between text-xs font-semibold text-slate-800">
                        <span>{g.name}</span>
                        <span className="text-indigo-600">{g.avgScore}%</span>
                      </div>
                      <div className="mt-2 h-2 rounded-full bg-slate-200 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-violet-500"
                          style={{ width: `${Math.min(100, g.avgScore)}%` }}
                        />
                      </div>
                      <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500">
                        <span>{g.studentCount} {t('navigation:nav.students')}</span>
                        <span>{t('examPerformance')}: {g.targetPassRate}%</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Right 4 columns: Recent Activities + Approval Queue */}
            <div className="xl:col-span-4 space-y-6">
              {/* Recent Authorized Activities */}
              <div className="executive-card p-5">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="text-base font-bold text-slate-900">
                    {t('operations:auditChainTitle')}
                  </h3>
                  <Link
                    href="/security"
                    className="text-xs font-semibold text-indigo-600 hover:underline"
                  >
                    {t('common:viewAll')} →
                  </Link>
                </div>
                <div className="space-y-3">
                  {data.recentActivities.map((act) => (
                    <div
                      key={act.id}
                      className="flex items-start gap-3 p-2.5 rounded-xl hover:bg-slate-50 transition"
                    >
                      <div
                        className={`h-8 w-8 rounded-lg flex items-center justify-center shrink-0 text-xs font-bold ${
                          act.outcome === 'SUCCESS'
                            ? 'bg-indigo-50 text-indigo-600'
                            : 'bg-rose-50 text-rose-600'
                        }`}
                      >
                        #{act.seq_num}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold text-slate-800 truncate">
                          {act.action.replace(/_/g, ' ')}
                        </p>
                        <p className="text-[11px] text-slate-500 truncate">
                          {act.actor_username || 'system'} •{' '}
                          {formatSchoolDate(act.created_at, calendarMode, language)}
                        </p>
                      </div>
                      <StatusBadge status={act.outcome} />
                    </div>
                  ))}
                </div>
              </div>

              {/* Executive Approval Queue Card */}
              <div className="executive-card overflow-hidden">
                <div className="sidebar-gradient px-5 py-3.5 text-white flex items-center justify-between">
                  <span className="text-sm font-bold">{t('operations:approvalsQueueTitle')}</span>
                  <Link
                    href="/approvals"
                    className="text-xs text-indigo-200 hover:text-white font-medium"
                  >
                    {t('common:viewAll')} →
                  </Link>
                </div>
                <div className="p-4 space-y-2.5">
                  {data.pendingApprovals.map((req) => (
                    <Link
                      key={req.id}
                      href="/approvals"
                      className="block p-3 rounded-xl border border-slate-100 hover:border-indigo-200 hover:bg-indigo-50/30 transition"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-mono font-semibold text-indigo-600">
                          {req.request_code}
                        </span>
                        <StatusBadge status={req.status} />
                      </div>
                      <p className="text-xs font-semibold text-slate-800 mt-1 line-clamp-1">
                        {req.title}
                      </p>
                      <div className="flex items-center justify-between text-[11px] text-slate-500 mt-1">
                        <span>{req.requester_name}</span>
                        {req.amount_etb && (
                          <span className="font-semibold text-slate-700">
                            {formatEtbCurrency(req.amount_etb, language)}
                          </span>
                        )}
                      </div>
                    </Link>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Bottom 4 Executive Feature Summary Panels */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-5">
            <div className="executive-card overflow-hidden">
              <div className="sidebar-gradient px-5 py-3 text-white flex items-center gap-2 text-sm font-semibold">
                <Wallet className="w-4 h-4 text-emerald-400" />
                <span>{t('operations:financialSummary')}</span>
              </div>
              <div className="p-5 space-y-2 text-xs text-slate-600">
                <div className="flex justify-between">
                  <span>{t('operations:allocatedBudget')}:</span>
                  <strong className="text-slate-900">
                    {formatEtbCurrency(data.kpis.budgetAllocatedEtb, language)}
                  </strong>
                </div>
                <div className="flex justify-between">
                  <span>{t('operations:utilizedBudget')}:</span>
                  <strong className="text-indigo-700">
                    {formatEtbCurrency(data.kpis.budgetUtilizedEtb, language)}
                  </strong>
                </div>
                <div className="flex justify-between">
                  <span>{t('operations:feePayments')}:</span>
                  <strong className="text-emerald-700">
                    {formatEtbCurrency(data.kpis.totalIncomeEtb, language)}
                  </strong>
                </div>
                <Link
                  href="/finance"
                  className="inline-block pt-2 text-indigo-600 font-semibold hover:underline"
                >
                  {t('navigation:nav.finance')} →
                </Link>
              </div>
            </div>

            <div className="executive-card overflow-hidden">
              <div className="sidebar-gradient px-5 py-3 text-white flex items-center gap-2 text-sm font-semibold">
                <GraduationCap className="w-4 h-4 text-sky-400" />
                <span>{t('examPerformance')}</span>
              </div>
              <div className="p-5 space-y-2 text-xs text-slate-600">
                <div className="flex justify-between">
                  <span>{t('common:pending')}:</span>
                  <strong className="text-amber-600">
                    {data.kpis.examsPendingApproval}
                  </strong>
                </div>
                <div className="flex justify-between">
                  <span>{t('common:published')}:</span>
                  <strong className="text-emerald-700">
                    {data.kpis.examsPublished}
                  </strong>
                </div>
                <div className="flex justify-between">
                  <span>{t('earlyWarningTitle')}:</span>
                  <strong className="text-slate-900">
                    {data.kpis.studentsNeedingSupport}
                  </strong>
                </div>
                <Link
                  href="/exams"
                  className="inline-block pt-2 text-indigo-600 font-semibold hover:underline"
                >
                  {t('navigation:nav.exams')} →
                </Link>
              </div>
            </div>

            <div className="executive-card overflow-hidden">
              <div className="sidebar-gradient px-5 py-3 text-white flex items-center gap-2 text-sm font-semibold">
                <Megaphone className="w-4 h-4 text-amber-300" />
                <span>{t('operations:announcementsTitle')}</span>
              </div>
              <div className="p-5 space-y-2.5 text-xs">
                {data.announcements.slice(0, 2).map((a) => (
                  <div key={a.id} className="border-b border-slate-100 pb-2 last:border-0">
                    <p className="font-semibold text-slate-800 line-clamp-1">
                      {a.title}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      {a.audience} • {a.priority}
                    </p>
                  </div>
                ))}
                <Link
                  href="/announcements"
                  className="inline-block text-indigo-600 font-semibold hover:underline"
                >
                  {t('navigation:nav.announcements')} →
                </Link>
              </div>
            </div>

            <div className="executive-card overflow-hidden">
              <div className="sidebar-gradient px-5 py-3 text-white flex items-center gap-2 text-sm font-semibold">
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
                <span>{t('operations:socStatusLabel')}</span>
              </div>
              <div className="p-5 space-y-2 text-xs text-slate-600">
                <div className="flex justify-between">
                  <span>{t('staffAttendance')}:</span>
                  <strong className="text-slate-900">{data.kpis.staffAttendanceRate ?? 0}%</strong>
                </div>
                <div className="flex justify-between">
                  <span>{t('academicPerformance')}:</span>
                  <strong className="text-indigo-700">
                    {(data.historicalComparison?.attendanceDeltaPct ?? 0) >= 0 ? '+' : ''}
                    {data.historicalComparison?.attendanceDeltaPct ?? 0}%
                  </strong>
                </div>
                <div className="flex justify-between">
                  <span>{t('operations:socCriticalAlerts')}:</span>
                  <strong className={(data.kpis.criticalSecurityAlertsCount ?? 0) > 0 ? 'text-rose-600' : 'text-emerald-700'}>
                    {data.kpis.criticalSecurityAlertsCount ?? 0}
                  </strong>
                </div>
                <Link
                  href="/security"
                  className="inline-block pt-1 text-indigo-600 font-semibold hover:underline"
                >
                  {t('navigation:securityCenter')} →
                </Link>
              </div>
            </div>
          </div>

          {/* Admissions, Department Performance & Critical Alerts Strip */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <div className="executive-card p-5 space-y-2.5 text-xs">
              <div className="flex justify-between items-center">
                <h3 className="text-sm font-bold text-slate-900">{t('admissionStatus')}</h3>
                <Link href="/portal/registrar" className="text-indigo-600 font-semibold hover:underline">{t('navigation:nav.registrar')} →</Link>
              </div>
              {(data.admissionsSummary ?? []).length === 0 ? (
                <p className="text-slate-400">{t('common:emptyDescription')}</p>
              ) : (
                (data.admissionsSummary ?? []).map((ad) => (
                  <div key={ad.status} className="flex justify-between items-center rounded-lg bg-slate-50 px-3 py-2">
                    <StatusBadge status={ad.status} />
                    <strong>{ad.count}</strong>
                  </div>
                ))
              )}
            </div>

            <div className="executive-card p-5 space-y-2.5 text-xs">
              <div className="flex justify-between items-center">
                <h3 className="text-sm font-bold text-slate-900">{t('deptScorecard')}</h3>
                <Link href="/departments" className="text-indigo-600 font-semibold hover:underline">{t('common:all')} →</Link>
              </div>
              {(data.departmentPerformance ?? []).slice(0, 4).map((dp) => (
                <div key={dp.id} className="flex justify-between items-center rounded-lg bg-slate-50 px-3 py-2">
                  <span className="font-medium text-slate-800 truncate pr-2">{dp.name}</span>
                  <strong className="text-indigo-700">{dp.performance_score}%</strong>
                </div>
              ))}
            </div>

            <div className="executive-card p-5 space-y-2.5 text-xs">
              <div className="flex justify-between items-center">
                <h3 className="text-sm font-bold text-slate-900">{t('operations:socCriticalAlerts')}</h3>
                <Link href="/security" className="text-indigo-600 font-semibold hover:underline">SOC →</Link>
              </div>
              {(data.criticalAlerts ?? []).length === 0 ? (
                <p className="text-emerald-700 font-medium">{t('common:noNotifications')}</p>
              ) : (
                (data.criticalAlerts ?? []).slice(0, 3).map((al) => (
                  <div key={al.id} className="flex justify-between items-center gap-2 rounded-lg bg-rose-50 px-3 py-2 text-rose-900">
                    <span className="truncate">{al.title}</span>
                    <StatusBadge status={al.severity} />
                  </div>
                ))
              )}
            </div>
          </div>

          <WorkflowInboxPanel allowCreate={false} />
        </div>
      )}
    </PortalShell>
  );
}
