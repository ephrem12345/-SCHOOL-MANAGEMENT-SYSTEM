'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  Bell,
  Calendar,
  CheckCircle2,
  ClipboardList,
  Download,
  FileText,
  PieChart,
  RefreshCw,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { ApiError, apiDownloadBlob, apiFetch } from '@/lib/api';
import { formatSchoolDate } from '@/lib/ethiopianCalendar';
import type { LanguageCode } from '@/lib/i18n';

export type HeadSessionFilter = 'ALL' | 'MORNING' | 'AFTERNOON';

export interface PeriodAttendanceMetric {
  present: number;
  absent: number;
  late: number;
  excused: number;
  total: number;
  rate: number;
}

export interface SchoolHeadAttendanceData {
  date: string;
  session: HeadSessionFilter;
  weekStart: string;
  weekEnd: string;
  periods: {
    daily: PeriodAttendanceMetric;
    weekly: PeriodAttendanceMetric;
    monthly: PeriodAttendanceMetric;
    yearly: PeriodAttendanceMetric;
  };
  classComparison: Array<{
    sectionId: string;
    gradeName: string;
    sectionName: string;
    label: string;
    enrolledCount: number;
    present: number;
    absent: number;
    late: number;
    excused: number;
    total: number;
    rate: number;
    todayRate: number;
    weeklyRate: number;
    submissionStatus: 'SUBMITTED' | 'DRAFT' | 'NOT_MARKED';
    submittedBy: string | null;
    submittedAt: string | null;
  }>;
  alerts: {
    students50PctAbsentCount: number;
    classesPendingSubmissionCount: number;
    repeatedAbsencesCount: number;
    students50PctAbsent: Array<{
      studentId: string;
      studentCode: string;
      fullName: string;
      sectionId: string;
      sectionLabel: string;
      absentSessions: number;
      totalSessions: number;
      absencePct: number;
    }>;
    pendingClasses: Array<{
      sectionId: string;
      gradeName: string;
      sectionName: string;
      label: string;
      enrolledCount: number;
      status: 'DRAFT' | 'NOT_MARKED';
    }>;
    repeatedAbsences: Array<{
      studentId: string;
      studentCode: string;
      fullName: string;
      sectionId: string;
      sectionLabel: string;
      absentCount: number;
      totalSessions: number;
    }>;
  };
  schoolSummary: {
    weekStart: string;
    weekEnd: string;
    totalRecords: number;
    present: number;
    absent: number;
    late: number;
    excused: number;
    attendanceRate: number;
  };
  recentActivities: Array<{
    id: string;
    action: string;
    description: string;
    createdAt: string;
  }>;
}

interface SchoolHeadAttendanceDashboardProps {
  initialData?: SchoolHeadAttendanceData | null;
  calendarMode?: 'ETHIOPIAN' | 'GREGORIAN';
  language?: LanguageCode;
  showClassReportsAndActivities?: boolean;
}

function formatActivityTime(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

const BAR_COLORS = [
  'bg-blue-600',
  'bg-emerald-600',
  'bg-purple-600',
  'bg-amber-500',
  'bg-sky-600',
  'bg-teal-600',
];

export function SchoolHeadAttendanceDashboard({
  initialData = null,
  calendarMode = 'ETHIOPIAN',
  language = 'en',
  showClassReportsAndActivities = true,
}: SchoolHeadAttendanceDashboardProps) {
  const [date, setDate] = useState(
    () => initialData?.date ?? new Date().toISOString().slice(0, 10)
  );
  const [session, setSession] = useState<HeadSessionFilter>(initialData?.session ?? 'ALL');
  const [dashboard, setDashboard] = useState<SchoolHeadAttendanceData | null>(initialData);
  const [loading, setLoading] = useState(!initialData);
  const [error, setError] = useState('');
  const [exportingSectionId, setExportingSectionId] = useState<string | null>(null);
  const [activeAlertPanel, setActiveAlertPanel] = useState<'50pct' | 'pending' | 'repeated'>('50pct');
  const [classGradeFilter, setClassGradeFilter] = useState('');
  const [classSearch, setClassSearch] = useState('');

  const filteredComparison = React.useMemo(() => {
    const list = dashboard?.classComparison ?? [];
    const q = classSearch.trim().toLowerCase();
    return list.filter((c) => {
      if (classGradeFilter && !c.gradeName.toLowerCase().includes(`grade ${classGradeFilter}`)) return false;
      if (q && !c.label.toLowerCase().includes(q) && !c.sectionName.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [dashboard?.classComparison, classGradeFilter, classSearch]);

  useEffect(() => {
    if (initialData) {
      setDashboard(initialData);
      setLoading(false);
    }
  }, [initialData]);

  const fetchDashboard = useCallback(async (targetDate: string, targetSession: HeadSessionFilter) => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<SchoolHeadAttendanceData>(
        `/director/attendance-dashboard?date=${encodeURIComponent(targetDate)}&session=${encodeURIComponent(targetSession)}`
      );
      setDashboard(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load School Head attendance telemetry.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!initialData) {
      void fetchDashboard(date, session);
    }
  }, [initialData, date, session, fetchDashboard]);

  const handleDateChange = (nextDate: string) => {
    setDate(nextDate);
    void fetchDashboard(nextDate, session);
  };

  const handleSessionChange = (nextSession: HeadSessionFilter) => {
    setSession(nextSession);
    void fetchDashboard(date, nextSession);
  };

  const handleExportSectionPdf = async (sectionId: string) => {
    setExportingSectionId(sectionId);
    setError('');
    try {
      const pdfSession = session === 'AFTERNOON' ? 'AFTERNOON' : 'MORNING';
      const { blob, filename } = await apiDownloadBlob(
        `/academics/attendance/report.pdf?sectionId=${encodeURIComponent(sectionId)}&date=${encodeURIComponent(date)}&session=${pdfSession}&period=daily`
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      void fetchDashboard(date, session);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to export class attendance PDF.');
    } finally {
      setExportingSectionId(null);
    }
  };

  const periodTiles = dashboard
    ? [
        {
          key: 'daily',
          label: 'Daily',
          metric: dashboard.periods.daily,
          cardCls: 'bg-blue-600 text-white',
        },
        {
          key: 'weekly',
          label: 'Weekly',
          metric: dashboard.periods.weekly,
          cardCls: 'bg-emerald-600 text-white',
        },
        {
          key: 'monthly',
          label: 'Monthly',
          metric: dashboard.periods.monthly,
          cardCls: 'bg-purple-600 text-white',
        },
        {
          key: 'yearly',
          label: 'Yearly',
          metric: dashboard.periods.yearly,
          cardCls: 'bg-amber-500 text-white',
        },
      ]
    : [];

  const summary = dashboard?.schoolSummary ?? {
    weekStart: date,
    weekEnd: date,
    totalRecords: 0,
    present: 0,
    absent: 0,
    late: 0,
    excused: 0,
    attendanceRate: 0,
  };

  const donutSegments = (() => {
    if (summary.totalRecords <= 0) return [];
    const parts = [
      { key: 'Present', count: summary.present, color: '#16a34a' },
      { key: 'Absent', count: summary.absent, color: '#dc2626' },
      { key: 'Late', count: summary.late, color: '#f59e0b' },
      { key: 'Excused', count: summary.excused, color: '#2563eb' },
    ];
    let offset = 0;
    return parts.map((p) => {
      const pct = (100 * p.count) / summary.totalRecords;
      const seg = { ...p, pct, offset };
      offset += pct;
      return seg;
    });
  })();

  return (
    <div className="space-y-5">
      {/* Main School Head Attendance Dashboard Card */}
      <div className="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div className="bg-gradient-to-r from-[#11884d] to-[#0c6b3b] text-white px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <Users className="w-5 h-5 text-emerald-100" />
            <div>
              <h2 className="font-bold text-sm sm:text-base leading-tight">
                School Head Attendance Dashboard
              </h2>
              <p className="text-[11px] text-emerald-100/90">
                Synced Live with Teacher Portal Submissions &bull;{' '}
                {formatSchoolDate(date, calendarMode, language)}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <input
              type="date"
              value={date}
              onChange={(e) => handleDateChange(e.target.value)}
              aria-label="Attendance Dashboard Date"
              className="rounded-lg border border-white/25 bg-white/15 px-2.5 py-1.5 text-white font-medium placeholder-white/70 focus:outline-none focus:ring-2 focus:ring-white/40"
            />
            <select
              value={session}
              onChange={(e) => handleSessionChange(e.target.value as HeadSessionFilter)}
              aria-label="Session Filter"
              className="rounded-lg border border-white/25 bg-white/15 px-2.5 py-1.5 text-white font-semibold focus:outline-none focus:ring-2 focus:ring-white/40"
            >
              <option value="ALL" className="text-slate-900">All Sessions</option>
              <option value="MORNING" className="text-slate-900">Morning</option>
              <option value="AFTERNOON" className="text-slate-900">Afternoon</option>
            </select>
            <button
              type="button"
              onClick={() => void fetchDashboard(date, session)}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg bg-white text-[#0c6b3b] hover:bg-emerald-50 px-3 py-1.5 font-bold shadow-sm transition disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        <div className="p-5 space-y-5">
          {error && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-2.5 text-xs text-rose-700 font-medium">
              {error}
            </div>
          )}

          {loading && !dashboard ? (
            <div className="py-8 text-center text-xs text-slate-400">
              Loading live attendance metrics across classes...
            </div>
          ) : dashboard ? (
            <>
              {/* 4 Period Summary Tiles: Daily, Weekly, Monthly, Yearly */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
                {periodTiles.map((tile) => (
                  <div
                    key={tile.key}
                    className={`rounded-xl px-4 py-3.5 text-center shadow-sm ${tile.cardCls}`}
                  >
                    <div className="inline-flex items-center gap-1.5 text-xs font-semibold opacity-95">
                      <Calendar className="w-3.5 h-3.5" />
                      {tile.label}
                    </div>
                    <div className="text-2xl font-extrabold mt-1">
                      {tile.metric.rate.toFixed(1)}%
                    </div>
                    <div className="text-[11px] opacity-90 mt-0.5 font-medium">
                      ({tile.metric.present.toLocaleString()} / {tile.metric.total.toLocaleString()})
                    </div>
                  </div>
                ))}
              </div>

              {/* Class Comparison + Alerts & Monitoring */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                {/* Class Comparison */}
                <div className="lg:col-span-6 rounded-xl border border-slate-200 p-4 space-y-3 bg-slate-50/50">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-slate-900">Class Comparison</h3>
                    <span className="text-[11px] text-slate-500">
                      {dashboard.classComparison.filter((c) => c.submissionStatus === 'SUBMITTED').length} /{' '}
                      {dashboard.classComparison.length} Submitted Today
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-2 text-xs">
                    <input
                      type="text"
                      value={classSearch}
                      onChange={(e) => setClassSearch(e.target.value)}
                      placeholder="Filter class (e.g. 9A, 12N-B)..."
                      className="flex-1 min-w-[140px] rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs"
                    />
                    <select
                      value={classGradeFilter}
                      onChange={(e) => setClassGradeFilter(e.target.value)}
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs"
                    >
                      <option value="">All Grades ({dashboard.classComparison.length})</option>
                      <option value="9">Grade 9</option>
                      <option value="10">Grade 10</option>
                      <option value="11">Grade 11</option>
                      <option value="12">Grade 12</option>
                    </select>
                  </div>

                  <div className="space-y-2.5 max-h-64 overflow-y-auto pr-1">
                    {filteredComparison.map((cls, idx) => {
                      const barColor = BAR_COLORS[idx % BAR_COLORS.length]!;
                      return (
                        <div key={cls.sectionId} className="space-y-1">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="font-semibold text-slate-800 truncate">
                                {cls.label}
                              </span>
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-bold shrink-0 ${
                                  cls.submissionStatus === 'SUBMITTED'
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : cls.submissionStatus === 'DRAFT'
                                      ? 'bg-amber-100 text-amber-800'
                                      : 'bg-slate-200 text-slate-600'
                                }`}
                              >
                                {cls.submissionStatus === 'SUBMITTED'
                                  ? 'Submitted'
                                  : cls.submissionStatus === 'DRAFT'
                                    ? 'Draft'
                                    : 'Pending'}
                              </span>
                            </div>
                            <span className="font-bold text-slate-900 shrink-0">
                              {cls.rate.toFixed(1)}%
                            </span>
                          </div>
                          <div className="w-full h-2.5 rounded-full bg-slate-200 overflow-hidden">
                            <div
                              className={`h-full rounded-full transition-all ${barColor}`}
                              style={{ width: `${Math.min(100, Math.max(0, cls.rate))}%` }}
                            />
                          </div>
                          {cls.submittedBy && (
                            <div className="text-[10px] text-slate-500">
                              Submitted by {cls.submittedBy}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Alerts & Monitoring */}
                <div className="lg:col-span-6 rounded-xl border border-slate-200 p-4 space-y-3 bg-rose-50/30">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-slate-900">Alerts &amp; Monitoring</h3>
                    <Link
                      href="/notifications"
                      className="text-[11px] font-semibold text-indigo-700 hover:underline inline-flex items-center gap-1"
                    >
                      <Bell className="w-3 h-3" /> Open Notifications
                    </Link>
                  </div>

                  {/* Summary Alert Rows matching Mockup */}
                  <div className="space-y-2">
                    <button
                      type="button"
                      onClick={() => setActiveAlertPanel('50pct')}
                      className={`w-full text-left flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs font-semibold transition ${
                        activeAlertPanel === '50pct'
                          ? 'bg-rose-100 border-rose-300 text-rose-900'
                          : 'bg-white border-slate-200 text-slate-800 hover:bg-rose-50'
                      }`}
                    >
                      <span className="inline-flex items-center gap-2">
                        <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
                        {dashboard.alerts.students50PctAbsentCount} Student
                        {dashboard.alerts.students50PctAbsentCount === 1 ? '' : 's'} Absent 50% This Week
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-red-600 text-white text-[10px] font-bold">
                        {dashboard.alerts.students50PctAbsentCount}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveAlertPanel('pending')}
                      className={`w-full text-left flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs font-semibold transition ${
                        activeAlertPanel === 'pending'
                          ? 'bg-amber-100 border-amber-300 text-amber-950'
                          : 'bg-white border-slate-200 text-slate-800 hover:bg-amber-50'
                      }`}
                    >
                      <span className="inline-flex items-center gap-2">
                        <ClipboardList className="w-4 h-4 text-amber-600 shrink-0" />
                        {dashboard.alerts.classesPendingSubmissionCount} Class
                        {dashboard.alerts.classesPendingSubmissionCount === 1 ? '' : 'es'} Pending Submission
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-amber-600 text-white text-[10px] font-bold">
                        {dashboard.alerts.classesPendingSubmissionCount}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveAlertPanel('repeated')}
                      className={`w-full text-left flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs font-semibold transition ${
                        activeAlertPanel === 'repeated'
                          ? 'bg-orange-100 border-orange-300 text-orange-950'
                          : 'bg-white border-slate-200 text-slate-800 hover:bg-orange-50'
                      }`}
                    >
                      <span className="inline-flex items-center gap-2">
                        <Bell className="w-4 h-4 text-orange-600 shrink-0" />
                        {dashboard.alerts.repeatedAbsencesCount} Student
                        {dashboard.alerts.repeatedAbsencesCount === 1 ? '' : 's'} with Repeated Absences
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-orange-600 text-white text-[10px] font-bold">
                        {dashboard.alerts.repeatedAbsencesCount}
                      </span>
                    </button>
                  </div>

                  {/* Drill-down details */}
                  <div className="rounded-lg bg-white border border-slate-200 p-3 text-xs max-h-36 overflow-y-auto">
                    {activeAlertPanel === '50pct' && (
                      dashboard.alerts.students50PctAbsent.length === 0 ? (
                        <p className="text-slate-500">
                          No students triggered the &ge;50% weekly absence threshold during{' '}
                          {dashboard.weekStart} &ndash; {dashboard.weekEnd}.
                        </p>
                      ) : (
                        <div className="space-y-1.5">
                          {dashboard.alerts.students50PctAbsent.map((al) => (
                            <div key={al.studentId} className="flex items-center justify-between gap-2 border-b border-slate-100 pb-1 last:border-b-0">
                              <div>
                                <span className="font-bold text-slate-900">{al.fullName}</span>{' '}
                                <span className="text-slate-500">({al.sectionLabel})</span>
                              </div>
                              <span className="font-bold text-red-700 shrink-0">
                                {al.absencePct}% ({al.absentSessions}/{al.totalSessions})
                              </span>
                            </div>
                          ))}
                        </div>
                      )
                    )}

                    {activeAlertPanel === 'pending' && (
                      dashboard.alerts.pendingClasses.length === 0 ? (
                        <p className="text-emerald-700 font-semibold">
                          All classes submitted attendance for {formatSchoolDate(date, calendarMode, language)}.
                        </p>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {dashboard.alerts.pendingClasses.map((pc) => (
                            <span
                              key={pc.sectionId}
                              className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold ${
                                pc.status === 'DRAFT'
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-slate-100 text-slate-700'
                              }`}
                            >
                              {pc.label} ({pc.status === 'DRAFT' ? 'Draft' : 'Not Marked'})
                            </span>
                          ))}
                        </div>
                      )
                    )}

                    {activeAlertPanel === 'repeated' && (
                      dashboard.alerts.repeatedAbsences.length === 0 ? (
                        <p className="text-slate-500">No students with repeated absences in the last 30 days.</p>
                      ) : (
                        <div className="space-y-1.5">
                          {dashboard.alerts.repeatedAbsences.map((ra) => (
                            <div key={ra.studentId} className="flex items-center justify-between gap-2 border-b border-slate-100 pb-1 last:border-b-0">
                              <div>
                                <span className="font-bold text-slate-900">{ra.fullName}</span>{' '}
                                <span className="text-slate-500">({ra.sectionLabel})</span>
                              </div>
                              <span className="font-semibold text-orange-700 shrink-0">
                                {ra.absentCount} absences / {ra.totalSessions} sessions
                              </span>
                            </div>
                          ))}
                        </div>
                      )
                    )}
                  </div>
                </div>
              </div>
            </>
          ) : null}
        </div>
      </div>

      {/* Bottom Row: Class-Wise Reports + Attendance Summary + Recent Activities */}
      {showClassReportsAndActivities && dashboard && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Class-Wise Reports */}
          <div className="lg:col-span-5 rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden flex flex-col">
            <div className="bg-[#163d7a] text-white px-4 py-3 flex items-center justify-between gap-2">
              <span className="font-bold text-sm flex items-center gap-2">
                <FileText className="w-4 h-4 text-blue-200" /> Class-Wise Reports
              </span>
              <span className="text-[11px] text-blue-100">
                {filteredComparison.length} of {dashboard.classComparison.length} classes
              </span>
            </div>
            <div className="overflow-x-auto max-h-72 overflow-y-auto flex-1">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-slate-50 text-slate-600 font-bold border-b border-slate-200">
                  <tr>
                    <th className="px-3 py-2 text-left">Class</th>
                    <th className="px-2 py-2 text-right">Present</th>
                    <th className="px-2 py-2 text-right">Absent</th>
                    <th className="px-2 py-2 text-right">Late</th>
                    <th className="px-2 py-2 text-right">Rate</th>
                    <th className="px-2.5 py-2 text-right">PDF</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredComparison.map((c) => (
                    <tr key={c.sectionId} className="hover:bg-slate-50">
                      <td className="px-3 py-2 font-semibold text-slate-800">{c.label}</td>
                      <td className="px-2 py-2 text-right text-emerald-700 font-semibold">{c.present}</td>
                      <td className="px-2 py-2 text-right text-red-600 font-semibold">{c.absent}</td>
                      <td className="px-2 py-2 text-right text-amber-600 font-semibold">{c.late}</td>
                      <td className="px-2 py-2 text-right font-bold text-slate-900">{c.rate.toFixed(0)}%</td>
                      <td className="px-2.5 py-2 text-right">
                        <button
                          type="button"
                          disabled={exportingSectionId === c.sectionId}
                          onClick={() => void handleExportSectionPdf(c.sectionId)}
                          title="Export Class Attendance PDF"
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-blue-50 hover:bg-blue-100 text-blue-700 font-semibold disabled:opacity-50"
                        >
                          <Download className="w-3 h-3" />
                          PDF
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* School Attendance Summary Donut */}
          <div className="lg:col-span-3 rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden flex flex-col">
            <div className="bg-[#11884d] text-white px-4 py-3 flex items-center justify-between gap-2">
              <span className="font-bold text-sm flex items-center gap-2">
                <PieChart className="w-4 h-4 text-emerald-100" /> Attendance Summary
              </span>
            </div>
            <div className="p-4 flex-1 flex flex-col justify-between space-y-3">
              <div className="flex items-center gap-4">
                <div className="relative w-24 h-24 shrink-0">
                  <svg viewBox="0 0 36 36" className="w-24 h-24 -rotate-90">
                    <circle cx="18" cy="18" r="15.915" fill="none" stroke="#e2e8f0" strokeWidth="4" />
                    {donutSegments.map((seg) => (
                      <circle
                        key={seg.key}
                        cx="18"
                        cy="18"
                        r="15.915"
                        fill="none"
                        stroke={seg.color}
                        strokeWidth="4"
                        strokeDasharray={`${seg.pct} ${100 - seg.pct}`}
                        strokeDashoffset={-seg.offset}
                      />
                    ))}
                  </svg>
                  <div className="absolute inset-0 flex items-center justify-center">
                    <span className="text-lg font-extrabold text-slate-900">
                      {summary.attendanceRate.toFixed(1)}%
                    </span>
                  </div>
                </div>
                <div className="flex-1 space-y-1.5 text-xs">
                  {[
                    { label: 'Present', count: summary.present, dot: 'bg-emerald-600' },
                    { label: 'Absent', count: summary.absent, dot: 'bg-red-600' },
                    { label: 'Late', count: summary.late, dot: 'bg-amber-400' },
                    { label: 'Excused', count: summary.excused, dot: 'bg-blue-600' },
                  ].map((r) => (
                    <div key={r.label} className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-slate-700 font-medium">
                        <span className={`w-2.5 h-2.5 rounded-full ${r.dot}`} />
                        {r.label} &ndash;
                      </span>
                      <span className="font-bold text-slate-900">{r.count.toLocaleString()}</span>
                    </div>
                  ))}
                </div>
              </div>
              <div className="text-center text-xs font-semibold text-slate-600 pt-2 border-t border-slate-100">
                Total: {summary.totalRecords.toLocaleString()} Records (This Week)
              </div>
            </div>
          </div>

          {/* School-Wide Recent Teacher Activities */}
          <div className="lg:col-span-4 rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden flex flex-col">
            <div className="bg-[#6d35b8] text-white px-4 py-3 flex items-center justify-between gap-2">
              <span className="font-bold text-sm flex items-center gap-2">
                <Bell className="w-4 h-4 text-purple-100" /> Recent Activities
              </span>
              <ShieldCheck className="w-4 h-4 text-emerald-300" />
            </div>
            <div className="p-4 flex-1 space-y-2.5 max-h-72 overflow-y-auto">
              {dashboard.recentActivities.length === 0 ? (
                <p className="text-xs text-slate-400 text-center py-6">
                  No teacher attendance submissions logged yet.
                </p>
              ) : (
                dashboard.recentActivities.slice(0, 6).map((act) => {
                  const isAlert = act.action === 'ATTENDANCE_50PCT_ALERT_TRIGGERED';
                  return (
                    <div key={act.id} className="flex items-start gap-2.5 text-xs">
                      {isAlert ? (
                        <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                      ) : (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0 flex-1">
                        <span className="font-semibold text-slate-800">{formatActivityTime(act.createdAt)}</span>
                        <span className="text-slate-600"> &ndash; {act.description}</span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
