'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Users, CalendarCheck, ClipboardCheck, TrendingUp,
  BookOpen, AlertCircle, CheckSquare, Building2,
} from 'lucide-react';
import { PortalShell } from '@/components/PortalShell';
import { KpiCard } from '@/components/KpiCard';
import { ErrorState, LoadingState, StatusBadge } from '@/components/StateViews';
import { WorkflowInboxPanel } from '@/components/WorkflowInboxPanel';
import { usePortal } from '@/components/PortalContext';
import { ApiError, apiFetch } from '@/lib/api';
import { formatSchoolDate } from '@/lib/ethiopianCalendar';
import { useTranslation } from '@/lib/i18n';
import { SchoolHeadAttendanceDashboard } from '@/components/SchoolHeadAttendanceDashboard';

interface ViceDirectorData {
  school: { name: string; currentAcademicYear: string; currentTerm: string };
  serverTime: { ethiopian: string };
  kpis: {
    totalStudents: number;
    staffAttendanceToday: string;
    studentAttendanceToday: string;
    pendingApprovals: number;
    upcomingExams: number;
    openDisciplineIncidents: number;
  };
  staffAttendanceSummary: Array<{
    id: string; full_name: string; date: string; status: string; department_name: string;
  }>;
  upcomingExams: Array<{
    id: string; title: string; exam_date: string; grade_name: string; subject_name: string; room_code: string;
  }>;
  pendingApprovals: Array<{
    id: string; request_code: string; title: string; request_type: string; status: string;
  }>;
  disciplineIncidents: Array<{
    id: string; incident_code: string; category: string; severity: string; created_at: string;
  }>;
  gradePerformance: Array<{
    level: number; stream?: string; name: string; avg_score: string; target_pass_rate: string; sections_count: number;
  }>;
  academicStructure?: {
    totalClasses: number;
    totalSubjects: number;
    totalAssignments: number;
  };
}

export default function ViceDirectorPortalPage() {
  const { calendarMode, language } = usePortal();
  const { t } = useTranslation('navigation');
  const [data, setData] = useState<ViceDirectorData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setData(await apiFetch<ViceDirectorData>('/director/vice-overview'));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load vice director overview.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  return (
    <PortalShell>
      <div className="space-y-6">
        {/* Header */}
        <div>
          <h1 className="text-2xl font-bold text-slate-900">
            {t('portal.viceDirector', { defaultValue: 'Vice Director Portal' })}
          </h1>
          {data && (
            <p className="text-xs text-slate-500 mt-1">
              {data.school.name} &mdash; {data.school.currentAcademicYear} &mdash; {data.serverTime.ethiopian}
            </p>
          )}
        </div>

        {error && <ErrorState message={error} onRetry={load} />}
        {loading && <LoadingState />}

        {!loading && data && (
          <>
            {/* KPI Grid */}
            <div className="grid grid-cols-2 lg:grid-cols-3 gap-4">
              <KpiCard icon={<Users className="w-4 h-4" />} title="Total Students" value={String(data.kpis.totalStudents)} tone="indigo" />
              <KpiCard icon={<CalendarCheck className="w-4 h-4" />} title="Staff Attendance" value={`${data.kpis.staffAttendanceToday}%`} tone="emerald" />
              <KpiCard icon={<CalendarCheck className="w-4 h-4" />} title="Student Attendance" value={`${data.kpis.studentAttendanceToday}%`} tone="sky" />
              <KpiCard icon={<CheckSquare className="w-4 h-4" />} title="Pending Approvals" value={String(data.kpis.pendingApprovals)} tone="amber" />
              <KpiCard icon={<ClipboardCheck className="w-4 h-4" />} title="Upcoming Exams" value={String(data.kpis.upcomingExams)} tone="violet" />
              <KpiCard icon={<AlertCircle className="w-4 h-4" />} title="Open Incidents" value={String(data.kpis.openDisciplineIncidents)} tone="amber" />
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Grade Performance */}
              <div className="executive-card p-6 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <TrendingUp className="w-4 h-4 text-indigo-600" />
                    Grade Performance ({data.academicStructure?.totalClasses ?? 100} Classes &bull; {data.academicStructure?.totalSubjects ?? 64} Ethiopian MoE Subjects)
                  </h2>
                  <div className="flex gap-2 text-[11px]">
                    <Link href="/academics" className="text-indigo-700 font-semibold hover:underline">Manage Subjects</Link>
                    <Link href="/portal/grade-section" className="text-indigo-700 font-semibold hover:underline">All Classes</Link>
                  </div>
                </div>
                <div className="space-y-2 text-xs">
                  {data.gradePerformance.map((g) => (
                    <div key={`${g.level}-${g.stream ?? g.name}`} className="flex items-center justify-between p-3 rounded-xl bg-slate-50">
                      <div>
                        <strong className="text-slate-900">{g.name}</strong>
                        <div className="text-slate-500">{g.stream ? `${g.stream} • ` : ''}{g.sections_count} classes</div>
                      </div>
                      <div className="text-right">
                        <div
                          className={`font-bold ${Number(g.avg_score) >= Number(g.target_pass_rate) ? 'text-emerald-700' : 'text-amber-700'}`}
                        >
                          {g.avg_score}%
                        </div>
                        <div className="text-slate-400">target {g.target_pass_rate}%</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Upcoming Exams */}
              <div className="executive-card p-6 space-y-3">
                <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <ClipboardCheck className="w-4 h-4 text-violet-600" /> Upcoming Examinations
                </h2>
                {data.upcomingExams.length === 0 ? (
                  <p className="text-xs text-slate-500">No upcoming exams scheduled.</p>
                ) : (
                  <div className="space-y-2 text-xs">
                    {data.upcomingExams.slice(0, 6).map((e) => (
                      <div key={e.id} className="p-3 rounded-xl bg-slate-50">
                        <div className="flex justify-between">
                          <strong className="text-slate-900">{e.title}</strong>
                          <span className="text-indigo-700 font-medium">
                            {formatSchoolDate(e.exam_date, calendarMode, language)}
                          </span>
                        </div>
                        <div className="text-slate-500 mt-0.5">{e.grade_name} &bull; {e.subject_name} &bull; Room {e.room_code}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Staff Attendance */}
              <div className="executive-card p-6 space-y-3">
                <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <Building2 className="w-4 h-4 text-emerald-600" /> Staff Attendance Today
                </h2>
                <div className="space-y-2 text-xs">
                  {data.staffAttendanceSummary.slice(0, 8).map((s) => (
                    <div key={s.id} className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50">
                      <div>
                        <span className="font-medium text-slate-900">{s.full_name}</span>
                        <div className="text-slate-500">{s.department_name}</div>
                      </div>
                      <StatusBadge status={s.status} />
                    </div>
                  ))}
                </div>
              </div>

              {/* Pending Approvals */}
              <div className="executive-card p-6 space-y-3">
                <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <CheckSquare className="w-4 h-4 text-amber-600" /> Pending Approvals
                </h2>
                {data.pendingApprovals.length === 0 ? (
                  <p className="text-xs text-slate-500">No pending items.</p>
                ) : (
                  <div className="space-y-2 text-xs">
                    {data.pendingApprovals.map((a) => (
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
            </div>

            {/* Joined School Head Attendance Dashboard */}
            <SchoolHeadAttendanceDashboard
              calendarMode={calendarMode}
              language={language}
              showClassReportsAndActivities={false}
            />

            <WorkflowInboxPanel defaultWorkflowType="VICE_DIRECTOR_TO_TEACHER" workflowLabel="Academic Supervisory Workflow" />
          </>
        )}
      </div>
    </PortalShell>
  );
}
