'use client';

import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart2,
  Bell,
  Calendar,
  CalendarCheck,
  Check,
  CheckCircle2,
  Clock,
  Download,
  FileText,
  History,
  PieChart,
  Printer,
  RefreshCw,
  Save,
  ShieldCheck,
  TrendingUp,
  Users,
  WifiOff,
  XCircle,
} from 'lucide-react';
import { formatSchoolDate } from '@/lib/ethiopianCalendar';
import type { LanguageCode } from '@/lib/i18n';

export type AttStatus = 'PRESENT' | 'ABSENT' | 'LATE' | 'EXCUSED';
export type AttSession = 'MORNING' | 'AFTERNOON';
export type AttReportPeriod = 'daily' | 'weekly' | 'monthly' | 'yearly';

export interface AssignedClassItem {
  id: string;
  section_id: string;
  section_name: string;
  grade_name: string;
  subject_id: string;
  subject_name: string;
  subject_code: string;
  is_homeroom: boolean;
  enrolled_count: number;
}

export interface RosterStudentItem {
  student_id: string;
  student_code: string;
  full_name: string;
  gender: string;
  attendance_rate: string;
  marked_status: AttStatus | null;
  remarks: string | null;
  submission_status?: 'DRAFT' | 'SUBMITTED' | null;
}

export interface AttStatsData {
  date: string;
  session?: AttSession;
  submissionStatus?: 'NOT_MARKED' | 'DRAFT' | 'SUBMITTED';
  sectionName?: string;
  gradeName?: string;
  weekStart?: string;
  weekEnd?: string;
  total: number;
  present: number;
  absent: number;
  late: number;
  excused: number;
  attendanceRate: number;
  weekTrend: Array<{
    attendance_date: string;
    total: number;
    present: number;
    absent: number;
    late: number;
    excused: number;
  }>;
  weeklyAbsenceAlerts: Array<{
    student_id: string;
    full_name: string;
    student_code: string;
    section_name?: string;
    grade_name?: string;
    week_start?: string;
    week_end?: string;
    absent_days: string;
    total_days: string;
    absent_sessions?: number;
    total_sessions?: number;
    absence_pct?: number;
  }>;
  recentHistory: Array<{
    attendance_date: string;
    session?: string;
    submission_status?: string;
    total: string;
    present: string;
    submitted_at: string;
  }>;
}

export interface AttReportsPayload {
  section: { id: string; name: string; gradeName: string; enrolledCount: number } | null;
  period: AttReportPeriod;
  date: string;
  session: AttSession;
  reportRows: Array<{
    label: string;
    sublabel: string;
    total: number;
    present: number;
    absent: number;
    late: number;
    excused: number;
    rate: number;
    submissionStatus: string;
  }>;
  classWiseReports: Array<{
    sectionId: string;
    gradeName: string;
    sectionName: string;
    enrolledCount: number;
    total: number;
    present: number;
    absent: number;
    late: number;
    excused: number;
    rate: number;
  }>;
  weeklySummary: {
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
  historyEntries: Array<{
    attendanceDate: string;
    ethiopianDate: string;
    session: string;
    submissionStatus: string;
    total: number;
    present: number;
    absent: number;
    late: number;
    excused: number;
    rate: number;
    conflictsCount: number;
    recordedAt: string;
  }>;
}

interface TeacherAttendanceViewProps {
  activeTab: 'attendance' | 'att-history' | 'att-reports';
  onChangeTab: (tab: 'attendance' | 'att-history' | 'att-reports') => void;
  sections: AssignedClassItem[];
  teacherName: string;
  calendarMode: 'ETHIOPIAN' | 'GREGORIAN';
  language: LanguageCode;
  attSectionId: string;
  onChangeSectionId: (id: string) => void;
  attDate: string;
  onChangeDate: (d: string) => void;
  attSession: AttSession;
  onChangeSession: (s: AttSession) => void;
  roster: RosterStudentItem[];
  rosterLoading: boolean;
  attDraft: Record<string, AttStatus>;
  onChangeStatus: (studentId: string, status: AttStatus) => void;
  attRemarks: Record<string, string>;
  onChangeRemark: (studentId: string, remark: string) => void;
  attSubmissionStatus: 'NOT_MARKED' | 'DRAFT' | 'SUBMITTED';
  attStats: AttStatsData | null;
  statsLoading: boolean;
  attReports: AttReportsPayload | null;
  attReportsLoading: boolean;
  attReportPeriod: AttReportPeriod;
  onChangeReportPeriod: (p: AttReportPeriod) => void;
  offlineQueuedCount: number;
  savingMode: 'DRAFT' | 'SUBMITTED' | null;
  exportingPdf: boolean;
  onLoadStudents: () => void;
  onSubmitAttendance: (mode: 'DRAFT' | 'SUBMITTED') => void;
  onSyncOffline: () => void;
  onViewClassReport: () => void;
  onExportPdf: () => void;
  onMarkAllPresent: () => void;
}

function formatShortDate(dateStr?: string): string {
  if (!dateStr) return '';
  const m = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return dateStr;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

function formatWeekRange(start?: string, end?: string): string {
  if (!start || !end) return '';
  const s = new Date(`${start}T00:00:00Z`);
  const e = new Date(`${end}T00:00:00Z`);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return `${start} – ${end}`;
  const sPart = s.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const ePart = e.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  return `${sPart} – ${ePart}`;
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

const STATUS_CONFIG: Array<{
  code: AttStatus;
  label: string;
  activeClass: string;
  inactiveClass: string;
}> = [
  {
    code: 'PRESENT',
    label: 'Present',
    activeClass: 'bg-emerald-600 text-white shadow-sm ring-1 ring-emerald-700/20',
    inactiveClass: 'bg-slate-100 text-slate-500 hover:bg-emerald-50 hover:text-emerald-700',
  },
  {
    code: 'ABSENT',
    label: 'Absent',
    activeClass: 'bg-red-600 text-white shadow-sm ring-1 ring-red-700/20',
    inactiveClass: 'bg-slate-100 text-slate-500 hover:bg-red-50 hover:text-red-700',
  },
  {
    code: 'LATE',
    label: 'Late',
    activeClass: 'bg-amber-400 text-slate-900 shadow-sm ring-1 ring-amber-500/30',
    inactiveClass: 'bg-slate-100 text-slate-500 hover:bg-amber-50 hover:text-amber-700',
  },
  {
    code: 'EXCUSED',
    label: 'Excused',
    activeClass: 'bg-sky-500 text-white shadow-sm ring-1 ring-sky-600/20',
    inactiveClass: 'bg-slate-100 text-slate-500 hover:bg-sky-50 hover:text-sky-700',
  },
];

export function TeacherAttendanceView(props: TeacherAttendanceViewProps) {
  const {
    activeTab,
    onChangeTab,
    sections,
    teacherName,
    calendarMode,
    language,
    attSectionId,
    onChangeSectionId,
    attDate,
    onChangeDate,
    attSession,
    onChangeSession,
    roster,
    rosterLoading,
    attDraft,
    onChangeStatus,
    attRemarks,
    onChangeRemark,
    attSubmissionStatus,
    attStats,
    statsLoading,
    attReports,
    attReportsLoading,
    attReportPeriod,
    onChangeReportPeriod,
    offlineQueuedCount,
    savingMode,
    exportingPdf,
    onLoadStudents,
    onSubmitAttendance,
    onSyncOffline,
    onViewClassReport,
    onExportPdf,
    onMarkAllPresent,
  } = props;

  const classReportRef = useRef<HTMLDivElement>(null);
  const [hoveredDayIdx, setHoveredDayIdx] = useState<number | null>(null);
  const [reportBannerVisible, setReportBannerVisible] = useState(true);

  const selectedSection = sections.find((s) => s.section_id === attSectionId);
  const sectionTitle = selectedSection
    ? `${selectedSection.grade_name} – ${selectedSection.section_name}`
    : 'Select a class';

  // Live class statistics reflecting current register selections when roster is loaded
  const liveStats = useMemo(() => {
    if (roster.length > 0) {
      let present = 0;
      let absent = 0;
      let late = 0;
      let excused = 0;
      for (const st of roster) {
        const cur = attDraft[st.student_id] || 'PRESENT';
        if (cur === 'PRESENT') present++;
        else if (cur === 'ABSENT') absent++;
        else if (cur === 'LATE') late++;
        else if (cur === 'EXCUSED') excused++;
      }
      const total = roster.length;
      const rate = total > 0 ? Math.round((100 * present) / total) : 0;
      return { total, present, absent, late, excused, rate };
    }
    return {
      total: attStats?.total ?? 0,
      present: attStats?.present ?? 0,
      absent: attStats?.absent ?? 0,
      late: attStats?.late ?? 0,
      excused: attStats?.excused ?? 0,
      rate: attStats?.attendanceRate ?? 0,
    };
  }, [roster, attDraft, attStats]);

  // Build Mon-Fri trend series from attStats.weekTrend
  const trendDays = useMemo(() => {
    const labels = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
    const mapByDate = new Map((attStats?.weekTrend ?? []).map((w) => [w.attendance_date.slice(0, 10), w]));
    let startIso = attStats?.weekStart;
    if (!startIso) {
      const [y, m, d] = attDate.split('-').map(Number);
      const dt = new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1));
      const isoDay = dt.getUTCDay() === 0 ? 7 : dt.getUTCDay();
      dt.setUTCDate(dt.getUTCDate() - (isoDay - 1));
      startIso = dt.toISOString().slice(0, 10);
    }
    const base = new Date(`${startIso}T00:00:00Z`);
    return labels.map((dayLabel, idx) => {
      const d = new Date(base);
      d.setUTCDate(base.getUTCDate() + idx);
      const iso = d.toISOString().slice(0, 10);
      const row = mapByDate.get(iso);
      const total = row?.total ?? 0;
      const pct = (val: number) => (total > 0 ? Math.round((100 * val) / total) : null);
      return {
        dayLabel,
        iso,
        total,
        present: row?.present ?? 0,
        absent: row?.absent ?? 0,
        late: row?.late ?? 0,
        excused: row?.excused ?? 0,
        presentPct: pct(row?.present ?? 0),
        absentPct: pct(row?.absent ?? 0),
        latePct: pct(row?.late ?? 0),
        excusedPct: pct(row?.excused ?? 0),
      };
    });
  }, [attStats, attDate]);

  const handleViewReportClick = () => {
    onViewClassReport();
    setReportBannerVisible(true);
    if (activeTab !== 'attendance' && activeTab !== 'att-reports') {
      onChangeTab('att-reports');
    } else {
      classReportRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const handlePrint = () => {
    if (typeof window !== 'undefined') window.print();
  };

  // Donut segments for Attendance Summary (Weekly across teacher's classes)
  const summaryData = attReports?.weeklySummary ?? {
    weekStart: attStats?.weekStart ?? attDate,
    weekEnd: attStats?.weekEnd ?? attDate,
    totalRecords: 0,
    present: 0,
    absent: 0,
    late: 0,
    excused: 0,
    attendanceRate: 0,
  };
  const summarySegments = useMemo(() => {
    const total = summaryData.totalRecords;
    if (total <= 0) return [];
    const items = [
      { key: 'Present', count: summaryData.present, color: '#16a34a' },
      { key: 'Absent', count: summaryData.absent, color: '#dc2626' },
      { key: 'Late', count: summaryData.late, color: '#f59e0b' },
      { key: 'Excused', count: summaryData.excused, color: '#2563eb' },
    ];
    let offset = 0;
    return items.map((it) => {
      const pct = (100 * it.count) / total;
      const seg = { ...it, pct, offset };
      offset += pct;
      return seg;
    });
  }, [summaryData]);

  const alerts = attStats?.weeklyAbsenceAlerts ?? [];
  const periodLabel =
    attReportPeriod.charAt(0).toUpperCase() + attReportPeriod.slice(1);

  const renderClassReportsCard = () => (
    <div ref={classReportRef} className="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden flex flex-col">
      <div className="bg-[#163d7a] text-white px-4 py-3 flex items-center justify-between gap-2">
        <span className="font-bold text-sm flex items-center gap-2">
          <BarChart2 className="w-4 h-4 text-blue-200" /> Class Attendance Reports
        </span>
        <span className="text-[11px] text-blue-200 font-medium">{sectionTitle}</span>
      </div>

      <div className="p-4 space-y-3 flex-1 flex flex-col">
        <div className="hidden print:block border-b border-slate-300 pb-2 mb-2 text-xs text-slate-700">
          <div className="font-bold text-sm text-slate-900">AYKEL MESENADO HIGH SCHOOL — AMHSMS</div>
          <div>
            Teacher: {teacherName} · Date: {formatSchoolDate(attDate, calendarMode, language)} · Session:{' '}
            {attSession === 'AFTERNOON' ? 'Afternoon' : 'Morning'}
          </div>
        </div>
        {/* Period Tabs */}
        <div className="grid grid-cols-4 gap-1 rounded-xl bg-slate-100 p-1 print:hidden">
          {(['daily', 'weekly', 'monthly', 'yearly'] as const).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => {
                onChangeReportPeriod(p);
                setReportBannerVisible(true);
              }}
              className={`py-1.5 px-2 rounded-lg text-xs font-bold capitalize transition ${
                attReportPeriod === p
                  ? 'bg-[#1d5bd6] text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
              }`}
            >
              {p}
            </button>
          ))}
        </div>

        <div className="text-center text-sm font-bold text-slate-800">
          {periodLabel} Attendance Report – {sectionTitle}
        </div>

        {/* Report Table */}
        <div className="rounded-xl border border-slate-200 overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200">
              <tr>
                <th className="px-3 py-2 text-left">
                  {attReportPeriod === 'daily' ? 'Date' : 'Period'}
                </th>
                <th className="px-2.5 py-2 text-right">Total</th>
                <th className="px-2.5 py-2 text-right">Present</th>
                <th className="px-2.5 py-2 text-right">Absent</th>
                <th className="px-2.5 py-2 text-right">Late</th>
                <th className="px-2.5 py-2 text-right">Excused</th>
                <th className="px-3 py-2 text-right">Rate</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {attReportsLoading ? (
                <tr>
                  <td colSpan={7} className="px-3 py-5 text-center text-slate-400">
                    Generating {attReportPeriod} report...
                  </td>
                </tr>
              ) : !attReports || attReports.reportRows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 py-5 text-center text-slate-400">
                    No attendance records found for this {attReportPeriod} period yet.
                  </td>
                </tr>
              ) : (
                attReports.reportRows.slice(0, 5).map((row, idx) => (
                  <tr
                    key={`${row.label}-${idx}`}
                    className={idx === 0 ? 'bg-blue-50/40 font-semibold' : 'hover:bg-slate-50'}
                  >
                    <td className="px-3 py-2 text-slate-800 whitespace-nowrap">
                      {attReportPeriod === 'daily' ? formatShortDate(row.label) : row.label}
                    </td>
                    <td className="px-2.5 py-2 text-right text-slate-700">{row.total}</td>
                    <td className="px-2.5 py-2 text-right text-emerald-700 font-semibold">{row.present}</td>
                    <td className="px-2.5 py-2 text-right text-red-600 font-semibold">{row.absent}</td>
                    <td className="px-2.5 py-2 text-right text-amber-600 font-semibold">{row.late}</td>
                    <td className="px-2.5 py-2 text-right text-sky-600 font-semibold">{row.excused}</td>
                    <td className="px-3 py-2 text-right font-bold text-slate-900">{row.rate}%</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Status + Actions */}
        {reportBannerVisible && attReports && attReports.reportRows.length > 0 && (
          <div className="flex items-center justify-center gap-1.5 text-xs text-emerald-700 font-medium">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            <span>
              Report generated{' '}
              <span className="bg-emerald-100 text-emerald-800 px-1.5 py-0.5 rounded font-semibold">
                successfully
              </span>
            </span>
          </div>
        )}

        <div className="mt-auto pt-1 flex items-center justify-center gap-2.5 print:hidden">
          <button
            type="button"
            onClick={handlePrint}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#1d5bd6] hover:bg-[#174ab3] text-white text-xs font-bold shadow-sm transition"
          >
            <Printer className="w-3.5 h-3.5" /> Print
          </button>
          <button
            type="button"
            onClick={onExportPdf}
            disabled={exportingPdf || !attSectionId}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#163d7a] hover:bg-[#102d5c] disabled:opacity-50 text-white text-xs font-bold shadow-sm transition"
          >
            <Download className="w-3.5 h-3.5" /> {exportingPdf ? 'Exporting...' : 'Export PDF'}
          </button>
        </div>
      </div>
    </div>
  );

  const renderTrendCard = () => {
    const hasAnyTrendData = trendDays.some((d) => d.total > 0);
    const chartW = 340;
    const chartH = 148;
    const padL = 34;
    const padR = 14;
    const padT = 10;
    const padB = 24;
    const plotW = chartW - padL - padR;
    const plotH = chartH - padT - padB;
    const xAt = (idx: number) => padL + (idx / 4) * plotW;
    const yAt = (pct: number) => padT + plotH - (Math.max(0, Math.min(100, pct)) / 100) * plotH;

    const buildPath = (getter: (d: (typeof trendDays)[number]) => number | null) => {
      const pts = trendDays
        .map((d, idx) => {
          const v = getter(d);
          return v === null ? null : { x: xAt(idx), y: yAt(v) };
        })
        .filter((p): p is { x: number; y: number } => p !== null);
      if (pts.length === 0) return '';
      return pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
    };

    const series = [
      { key: 'present', label: 'Present', color: '#16a34a', getter: (d: (typeof trendDays)[number]) => d.presentPct },
      { key: 'absent', label: 'Absent', color: '#dc2626', getter: (d: (typeof trendDays)[number]) => d.absentPct },
      { key: 'late', label: 'Late', color: '#f59e0b', getter: (d: (typeof trendDays)[number]) => d.latePct },
      { key: 'excused', label: 'Excused', color: '#2563eb', getter: (d: (typeof trendDays)[number]) => d.excusedPct },
    ];

    const hoveredDay = hoveredDayIdx !== null ? trendDays[hoveredDayIdx] : null;

    return (
      <div className="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden flex flex-col">
        <div className="bg-[#1c64d1] text-white px-4 py-3 flex items-center justify-between gap-2">
          <span className="font-bold text-sm flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-blue-100" /> Attendance Trend
          </span>
          <span className="text-[11px] text-blue-100">Mon – Fri</span>
        </div>

        <div className="p-4 flex-1 flex flex-col justify-between space-y-2">
          <div className="text-center">
            <div className="text-xs font-bold text-slate-800">Attendance Trend – {sectionTitle}</div>
            <div className="mt-1.5 flex flex-wrap items-center justify-center gap-3 text-[11px] font-medium text-slate-600">
              {series.map((s) => (
                <span key={s.key} className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: s.color }} />
                  {s.label}
                </span>
              ))}
            </div>
          </div>

          <div className="relative">
            <svg viewBox={`0 0 ${chartW} ${chartH}`} className="w-full h-44 overflow-visible">
              {[0, 25, 50, 75, 100].map((tick) => {
                const y = yAt(tick);
                return (
                  <g key={tick}>
                    <line
                      x1={padL}
                      y1={y}
                      x2={chartW - padR}
                      y2={y}
                      stroke="#e2e8f0"
                      strokeWidth="1"
                    />
                    <text x={padL - 5} y={y + 3} textAnchor="end" fontSize="9" fill="#64748b">
                      {tick}%
                    </text>
                  </g>
                );
              })}

              {trendDays.map((d, idx) => (
                <g key={d.iso}>
                  <line
                    x1={xAt(idx)}
                    y1={padT}
                    x2={xAt(idx)}
                    y2={padT + plotH}
                    stroke={hoveredDayIdx === idx ? '#94a3b8' : '#f1f5f9'}
                    strokeWidth={hoveredDayIdx === idx ? '1.5' : '1'}
                    strokeDasharray={hoveredDayIdx === idx ? '3 2' : undefined}
                  />
                  <text
                    x={xAt(idx)}
                    y={chartH - 6}
                    textAnchor="middle"
                    fontSize="9.5"
                    fontWeight={hoveredDayIdx === idx ? '700' : '600'}
                    fill="#475569"
                  >
                    {d.dayLabel}
                  </text>
                </g>
              ))}

              {series.map((s) => {
                const pathD = buildPath(s.getter);
                if (!pathD) return null;
                return (
                  <g key={s.key}>
                    <path d={pathD} fill="none" stroke={s.color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                    {trendDays.map((d, idx) => {
                      const val = s.getter(d);
                      if (val === null) return null;
                      return (
                        <circle
                          key={`${s.key}-${d.iso}`}
                          cx={xAt(idx)}
                          cy={yAt(val)}
                          r={hoveredDayIdx === idx ? 4.5 : 3.2}
                          fill={s.color}
                          stroke="#ffffff"
                          strokeWidth="1.2"
                        />
                      );
                    })}
                  </g>
                );
              })}

              {/* Interactive hover bands */}
              {trendDays.map((d, idx) => (
                <rect
                  key={`hover-${d.iso}`}
                  x={xAt(idx) - plotW / 10}
                  y={padT}
                  width={plotW / 5}
                  height={plotH}
                  fill="transparent"
                  className="cursor-pointer"
                  onMouseEnter={() => setHoveredDayIdx(idx)}
                  onMouseLeave={() => setHoveredDayIdx(null)}
                />
              ))}
            </svg>

            {!hasAnyTrendData && (
              <div className="text-[11px] text-slate-400 text-center -mt-2">
                No attendance logged for this week yet.
              </div>
            )}

            {hoveredDay && (
              <div className="mt-1 rounded-lg bg-slate-900 text-white px-2.5 py-1.5 text-[11px] flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold">{hoveredDay.dayLabel} ({hoveredDay.iso})</span>
                {hoveredDay.total > 0 ? (
                  <span>
                    P: {hoveredDay.presentPct}% · A: {hoveredDay.absentPct}% · L: {hoveredDay.latePct}% · E: {hoveredDay.excusedPct}%
                  </span>
                ) : (
                  <span className="text-slate-300">No records</span>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  };

  const renderClassWiseCard = () => (
    <div className="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden flex flex-col">
      <div className="bg-[#163d7a] text-white px-4 py-3 flex items-center justify-between gap-2">
        <span className="font-bold text-sm flex items-center gap-2">
          <FileText className="w-4 h-4 text-blue-200" /> Class-Wise Reports
        </span>
        <span className="text-[11px] text-blue-200">
          {attSession === 'AFTERNOON' ? 'Afternoon' : 'Morning'} · {formatShortDate(attDate)}
        </span>
      </div>
      <div className="overflow-x-auto flex-1">
        <table className="w-full text-xs">
          <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200">
            <tr>
              <th className="px-3 py-2 text-left">Class</th>
              <th className="px-2 py-2 text-right">Present</th>
              <th className="px-2 py-2 text-right">Absent</th>
              <th className="px-2 py-2 text-right">Late</th>
              <th className="px-2 py-2 text-right">Excused</th>
              <th className="px-3 py-2 text-right">Rate</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {!attReports || attReports.classWiseReports.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-slate-400">
                  No assigned classes loaded.
                </td>
              </tr>
            ) : (
              attReports.classWiseReports.map((cw) => {
                const isSelected = cw.sectionId === attSectionId;
                return (
                  <tr
                    key={cw.sectionId}
                    onClick={() => onChangeSectionId(cw.sectionId)}
                    className={`cursor-pointer transition ${
                      isSelected ? 'bg-blue-50/80 font-semibold' : 'hover:bg-slate-50'
                    }`}
                  >
                    <td className="px-3 py-2.5 text-slate-800 whitespace-nowrap">
                      {cw.gradeName} – {cw.sectionName}
                    </td>
                    <td className="px-2 py-2.5 text-right text-emerald-700 font-semibold">{cw.present}</td>
                    <td className="px-2 py-2.5 text-right text-red-600 font-semibold">{cw.absent}</td>
                    <td className="px-2 py-2.5 text-right text-amber-600 font-semibold">{cw.late}</td>
                    <td className="px-2 py-2.5 text-right text-sky-600 font-semibold">{cw.excused}</td>
                    <td className="px-3 py-2.5 text-right font-bold text-slate-900">
                      {cw.total > 0 ? `${cw.rate}%` : '—'}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );

  const renderSummaryCard = () => (
    <div className="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden flex flex-col">
      <div className="bg-[#168a52] text-white px-4 py-3 flex items-center justify-between gap-2">
        <span className="font-bold text-sm flex items-center gap-2">
          <PieChart className="w-4 h-4 text-emerald-100" /> Attendance Summary
        </span>
      </div>
      <div className="p-4 flex-1 flex flex-col justify-between space-y-3">
        <div className="flex items-center gap-4">
          <div className="relative w-24 h-24 shrink-0">
            <svg viewBox="0 0 36 36" className="w-24 h-24 -rotate-90">
              <circle cx="18" cy="18" r="15.915" fill="none" stroke="#e2e8f0" strokeWidth="3.8" />
              {summarySegments.map((seg) => (
                <circle
                  key={seg.key}
                  cx="18"
                  cy="18"
                  r="15.915"
                  fill="none"
                  stroke={seg.color}
                  strokeWidth="3.8"
                  strokeDasharray={`${seg.pct} ${100 - seg.pct}`}
                  strokeDashoffset={-seg.offset}
                />
              ))}
            </svg>
            <div className="absolute inset-0 flex items-center justify-center">
              <span className="text-base font-extrabold text-slate-900">
                {summaryData.attendanceRate}%
              </span>
            </div>
          </div>

          <div className="flex-1 space-y-1.5 text-xs">
            {[
              { label: 'Present', count: summaryData.present, dot: 'bg-emerald-600' },
              { label: 'Absent', count: summaryData.absent, dot: 'bg-red-600' },
              { label: 'Late', count: summaryData.late, dot: 'bg-amber-400' },
              { label: 'Excused', count: summaryData.excused, dot: 'bg-blue-600' },
            ].map((row) => (
              <div key={row.label} className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-slate-700 font-medium">
                  <span className={`w-2.5 h-2.5 rounded-full ${row.dot}`} />
                  {row.label} –
                </span>
                <span className="font-bold text-slate-900">{row.count.toLocaleString()}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="text-center text-xs font-semibold text-slate-600 pt-2 border-t border-slate-100">
          Total: {summaryData.totalRecords.toLocaleString()} Records (This Week)
        </div>
      </div>
    </div>
  );

  const renderRecentActivitiesCard = () => (
    <div className="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden flex flex-col">
      <div className="bg-[#6d35b8] text-white px-4 py-3 flex items-center justify-between gap-2">
        <span className="font-bold text-sm flex items-center gap-2">
          <Bell className="w-4 h-4 text-purple-100" /> Recent Activities
        </span>
      </div>
      <div className="p-4 flex-1 space-y-2.5">
        {!attReports || attReports.recentActivities.length === 0 ? (
          <div className="text-xs text-slate-400 text-center py-6">
            No attendance activities logged yet. Save or submit a register to start the audit trail.
          </div>
        ) : (
          attReports.recentActivities.slice(0, 5).map((act) => {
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
                  <span className="text-slate-600"> – {act.description}</span>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );

  return (
    <div className="space-y-5">
      {/* AMHSMS Attendance System Banner */}
      <div className="rounded-2xl bg-gradient-to-r from-[#0b2a66] via-[#123d8f] to-[#1a52b8] text-white px-5 py-4 shadow-md print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <CalendarCheck className="w-5 h-5 text-blue-200" />
              <h1 className="font-bold text-base sm:text-lg tracking-tight">
                Advanced Attendance Management System
              </h1>
            </div>
            <p className="text-xs text-blue-100/90 mt-1">
              Class-Based • Automatic Reports • 50% Absence Alert • Secure &amp; Reliable
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1.5 rounded-xl bg-white/10 border border-white/15 px-3 py-1.5 text-xs font-medium">
              <Calendar className="w-3.5 h-3.5 text-blue-200" />
              <span>Academic Year 2026/2027</span>
            </div>
            <div className="inline-flex items-center gap-1 rounded-xl bg-white/10 p-1 text-xs">
              {(
                [
                  ['attendance', 'Take Attendance'],
                  ['att-history', 'History'],
                  ['att-reports', 'Reports'],
                ] as const
              ).map(([tabKey, label]) => (
                <button
                  key={tabKey}
                  type="button"
                  onClick={() => onChangeTab(tabKey)}
                  className={`px-2.5 py-1 rounded-lg font-semibold transition ${
                    activeTab === tabKey ? 'bg-white text-[#123d8f] shadow-sm' : 'text-white/80 hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Controls Bar */}
      <div className="rounded-2xl bg-white border border-slate-200 shadow-sm p-4 print:hidden">
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
            <span>Class:</span>
            <select
              value={attSectionId}
              onChange={(e) => onChangeSectionId(e.target.value)}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-semibold bg-white min-w-[200px] focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            >
              {sections.map((c) => (
                <option key={c.section_id} value={c.section_id}>
                  {c.grade_name} – {c.section_name}
                </option>
              ))}
            </select>
          </label>

          <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
            <span>Date:</span>
            <input
              type="date"
              value={attDate}
              onChange={(e) => onChangeDate(e.target.value)}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            />
          </label>

          <span className="text-xs font-medium text-slate-500 bg-slate-100 px-2.5 py-1 rounded-lg">
            {formatSchoolDate(attDate, calendarMode, language)}
          </span>

          <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
            <span>Session:</span>
            <select
              value={attSession}
              onChange={(e) => onChangeSession(e.target.value as AttSession)}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-semibold bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            >
              <option value="MORNING">Morning</option>
              <option value="AFTERNOON">Afternoon</option>
            </select>
          </label>

          <button
            type="button"
            onClick={onLoadStudents}
            disabled={rosterLoading || !attSectionId}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#1d5bd6] hover:bg-[#174ab3] disabled:opacity-60 text-white text-sm font-bold shadow-sm transition ml-auto"
          >
            <RefreshCw className={`w-4 h-4 ${rosterLoading ? 'animate-spin' : ''}`} />
            Load Students
          </button>
        </div>
      </div>

      {/* Offline Queue Notice */}
      {offlineQueuedCount > 0 && (
        <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-sm text-amber-900 flex items-center justify-between print:hidden">
          <span className="flex items-center gap-2 font-semibold">
            <WifiOff className="w-4 h-4" /> {offlineQueuedCount} offline attendance batch(es) waiting to sync
          </span>
          <button
            type="button"
            onClick={onSyncOffline}
            className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold text-xs"
          >
            Sync Now
          </button>
        </div>
      )}

      {/* TAB: TAKE CLASS ATTENDANCE (Full Dashboard Layout matching design) */}
      {activeTab === 'attendance' && (
        <>
          {/* Row 1: Take Attendance + Class Statistics (left 8 cols) & Automatic Alert (right 4 cols) */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 print:hidden">
            <div className="xl:col-span-8 rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden flex flex-col">
              <div className="bg-[#124596] text-white px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-bold text-sm">
                  <Users className="w-4 h-4 text-blue-200" />
                  <span>Teacher Attendance Portal – Take Attendance</span>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                      attSubmissionStatus === 'SUBMITTED'
                        ? 'bg-emerald-500 text-white'
                        : attSubmissionStatus === 'DRAFT'
                          ? 'bg-amber-400 text-slate-900'
                          : 'bg-white/15 text-blue-100'
                    }`}
                  >
                    {attSubmissionStatus === 'SUBMITTED'
                      ? '✓ Synced to School Head Dashboard'
                      : attSubmissionStatus === 'DRAFT'
                        ? 'Draft Saved (Not Sent to Head)'
                        : 'Pending Submission to Head'}
                  </span>
                  {roster.length > 0 && (
                    <button
                      type="button"
                      onClick={onMarkAllPresent}
                      className="px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-white text-[11px] font-semibold transition"
                    >
                      Mark All Present
                    </button>
                  )}
                </div>
              </div>

              <div className="p-4 grid grid-cols-1 lg:grid-cols-12 gap-4 flex-1">
                {/* Register Table + Bottom Action Buttons */}
                <div className="lg:col-span-8 flex flex-col justify-between space-y-4">
                  <div className="rounded-xl border border-slate-200 overflow-x-auto">
                    {roster.length === 0 ? (
                      <div className="p-8 text-center text-slate-400 text-sm">
                        {rosterLoading
                          ? 'Loading class roster...'
                          : 'Select a class, date, and session, then click Load Students.'}
                      </div>
                    ) : (
                      <table className="w-full text-sm">
                        <thead className="bg-slate-100 text-slate-700 text-xs font-bold border-b border-slate-200">
                          <tr>
                            <th className="px-3 py-2.5 text-left w-8">#</th>
                            <th className="px-3 py-2.5 text-left">Student Name</th>
                            <th className="px-3 py-2.5 text-center">Status</th>
                            <th className="px-3 py-2.5 text-left">Remarks</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {roster.map((st, idx) => {
                            const cur = attDraft[st.student_id] || 'PRESENT';
                            return (
                              <tr key={st.student_id} className="hover:bg-slate-50/80">
                                <td className="px-3 py-2 text-slate-500 text-xs font-semibold">{idx + 1}</td>
                                <td className="px-3 py-2">
                                  <div className="font-semibold text-slate-900 leading-tight">{st.full_name}</div>
                                  <div className="text-[10px] font-mono text-slate-400">{st.student_code}</div>
                                </td>
                                <td className="px-3 py-2">
                                  <div className="flex flex-wrap items-center justify-center gap-1">
                                    {STATUS_CONFIG.map((opt) => {
                                      const isActive = cur === opt.code;
                                      return (
                                        <button
                                          key={opt.code}
                                          type="button"
                                          onClick={() => onChangeStatus(st.student_id, opt.code)}
                                          className={`inline-flex items-center gap-1 px-2 py-1 rounded-full text-[11px] font-bold transition whitespace-nowrap ${
                                            isActive ? opt.activeClass : opt.inactiveClass
                                          }`}
                                        >
                                          {isActive && opt.code === 'PRESENT' && <Check className="w-3 h-3" />}
                                          {isActive && opt.code === 'ABSENT' && <XCircle className="w-3 h-3" />}
                                          {isActive && opt.code === 'LATE' && <Clock className="w-3 h-3" />}
                                          {isActive && opt.code === 'EXCUSED' && <Check className="w-3 h-3" />}
                                          {opt.label}
                                        </button>
                                      );
                                    })}
                                  </div>
                                </td>
                                <td className="px-3 py-2">
                                  <input
                                    type="text"
                                    value={attRemarks[st.student_id] || ''}
                                    onChange={(e) => onChangeRemark(st.student_id, e.target.value)}
                                    placeholder="-"
                                    className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs w-24 sm:w-28 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                                  />
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    )}
                  </div>

                  {/* Bottom Buttons: Save Draft, Submit to Head, View Class Report */}
                  <div className="flex flex-wrap items-center gap-2.5 pt-1">
                    <button
                      type="button"
                      disabled={roster.length === 0 || savingMode !== null}
                      onClick={() => onSubmitAttendance('DRAFT')}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#1d5bd6] hover:bg-[#174ab3] disabled:opacity-50 text-white text-xs font-bold shadow-sm transition"
                    >
                      <Save className="w-3.5 h-3.5" />
                      {savingMode === 'DRAFT' ? 'Saving Draft...' : 'Save Draft'}
                    </button>

                    <button
                      type="button"
                      disabled={roster.length === 0 || savingMode !== null}
                      onClick={() => onSubmitAttendance('SUBMITTED')}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold shadow-sm transition"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {savingMode === 'SUBMITTED' ? 'Submitting...' : 'Submit to Head'}
                    </button>

                    <button
                      type="button"
                      disabled={!attSectionId}
                      onClick={handleViewReportClick}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-purple-600 hover:bg-purple-700 disabled:opacity-50 text-white text-xs font-bold shadow-sm transition"
                    >
                      <BarChart2 className="w-3.5 h-3.5" />
                      View Class Report
                    </button>
                  </div>
                </div>

                {/* Inner Class Statistics Panel */}
                <div className="lg:col-span-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4 flex flex-col justify-between">
                  <div>
                    <div className="font-bold text-[#124596] text-sm mb-3 flex items-center gap-2">
                      <Users className="w-4 h-4" /> Class Statistics
                    </div>

                    {statsLoading && roster.length === 0 ? (
                      <div className="text-xs text-slate-400 text-center py-6">Loading stats...</div>
                    ) : (
                      <div className="space-y-2 text-xs">
                        {[
                          { label: 'Total Students', val: String(liveStats.total), cls: 'text-slate-900' },
                          {
                            label: 'Present',
                            val: `${liveStats.present} (${liveStats.total > 0 ? Math.round((100 * liveStats.present) / liveStats.total) : 0}%)`,
                            cls: 'text-emerald-700',
                          },
                          {
                            label: 'Absent',
                            val: `${liveStats.absent} (${liveStats.total > 0 ? Math.round((100 * liveStats.absent) / liveStats.total) : 0}%)`,
                            cls: 'text-red-600',
                          },
                          {
                            label: 'Late',
                            val: `${liveStats.late} (${liveStats.total > 0 ? Math.round((100 * liveStats.late) / liveStats.total) : 0}%)`,
                            cls: 'text-amber-600',
                          },
                          {
                            label: 'Excused',
                            val: `${liveStats.excused} (${liveStats.total > 0 ? Math.round((100 * liveStats.excused) / liveStats.total) : 0}%)`,
                            cls: 'text-sky-600',
                          },
                        ].map((row) => (
                          <div key={row.label} className="flex items-center justify-between border-b border-slate-200/70 pb-1">
                            <span className="text-slate-600 font-medium">{row.label} :</span>
                            <span className={`font-bold ${row.cls}`}>{row.val}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Donut Rate */}
                  <div className="mt-4 flex flex-col items-center">
                    <div className="relative w-24 h-24">
                      <svg viewBox="0 0 36 36" className="w-24 h-24 -rotate-90">
                        <circle cx="18" cy="18" r="15.915" fill="none" stroke="#cbd5e1" strokeWidth="3.5" />
                        <circle
                          cx="18"
                          cy="18"
                          r="15.915"
                          fill="none"
                          stroke="#16a34a"
                          strokeWidth="3.5"
                          strokeDasharray={`${liveStats.rate} ${100 - liveStats.rate}`}
                          strokeDashoffset="0"
                          strokeLinecap="round"
                        />
                      </svg>
                      <div className="absolute inset-0 flex flex-col items-center justify-center">
                        <span className="text-xl font-extrabold text-slate-900">{liveStats.rate}%</span>
                      </div>
                    </div>
                    <div className="text-xs font-bold text-slate-700 mt-1">Attendance Rate</div>
                    <div className="text-[10px] text-slate-400 mt-0.5">
                      {attSession === 'AFTERNOON' ? 'Afternoon' : 'Morning'} Session
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Automatic Alert Triggered Card */}
            <div className="xl:col-span-4 rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden flex flex-col">
              <div className="bg-red-600 text-white px-4 py-3 flex items-center justify-between gap-2">
                <span className="font-bold text-sm flex items-center gap-2">
                  <Bell className="w-4 h-4" />
                  {alerts.length > 0 ? 'Automatic Alert Triggered!' : '50% Absence Alert Monitor'}
                </span>
                {alerts.length > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-white text-red-700 text-[11px] font-extrabold">
                    {alerts.length} Alert{alerts.length > 1 ? 's' : ''}
                  </span>
                )}
              </div>

              <div className="p-4 flex-1 flex flex-col justify-between space-y-3">
                {alerts.length > 0 ? (
                  <>
                    <div className="space-y-3 max-h-72 overflow-y-auto pr-1">
                      {alerts.map((al) => {
                        const totalSess = al.total_sessions ?? Number(al.total_days);
                        const absentSess = al.absent_sessions ?? Number(al.absent_days);
                        const pct = al.absence_pct ?? (totalSess > 0 ? Math.round((100 * absentSess) / totalSess) : 0);
                        const weekLabel = formatWeekRange(al.week_start ?? attStats?.weekStart, al.week_end ?? attStats?.weekEnd);
                        const classLabel =
                          al.grade_name && al.section_name
                            ? `${al.grade_name} – ${al.section_name}`
                            : sectionTitle;
                        return (
                          <div key={al.student_id} className="rounded-xl bg-rose-50 border border-rose-200 p-3.5 space-y-2">
                            <div className="flex items-center gap-2 text-red-700 font-bold text-sm">
                              <AlertTriangle className="w-5 h-5 text-red-600 shrink-0" />
                              <span>Student Absent {pct}% This Week</span>
                            </div>
                            <div className="text-xs text-slate-800 space-y-1">
                              <div className="flex gap-2">
                                <span className="text-slate-500 w-16 shrink-0">Student:</span>
                                <span className="font-bold">{al.full_name}</span>
                              </div>
                              <div className="flex gap-2">
                                <span className="text-slate-500 w-16 shrink-0">Class:</span>
                                <span className="font-semibold">{classLabel}</span>
                              </div>
                              {weekLabel && (
                                <div className="flex gap-2">
                                  <span className="text-slate-500 w-16 shrink-0">Week:</span>
                                  <span className="font-semibold">{weekLabel}</span>
                                </div>
                              )}
                              <div className="flex gap-2">
                                <span className="text-slate-500 w-16 shrink-0">Absence:</span>
                                <span className="font-bold text-red-700">
                                  {pct}% ({absentSess} of {totalSess} sessions)
                                </span>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <div className="rounded-xl bg-rose-100/80 border border-rose-200 px-3 py-2 text-xs text-red-700 font-medium flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                      <span>Notification sent to School Head and logged in audit trail.</span>
                    </div>
                  </>
                ) : (
                  <div className="flex-1 flex flex-col justify-between space-y-3">
                    <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-4 space-y-2">
                      <div className="flex items-center gap-2 text-emerald-800 font-bold text-sm">
                        <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                        <span>No 50% Absence Alerts This Week</span>
                      </div>
                      <p className="text-xs text-emerald-700 leading-relaxed">
                        All students in <strong>{sectionTitle}</strong> are currently below the 50% weekly absence threshold.
                      </p>
                      {attStats?.weekStart && attStats?.weekEnd && (
                        <p className="text-[11px] font-semibold text-emerald-800">
                          Monitored Week: {formatWeekRange(attStats.weekStart, attStats.weekEnd)}
                        </p>
                      )}
                    </div>

                    <div className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2.5 text-[11px] text-slate-600 flex items-start gap-2">
                      <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-blue-600" />
                      <span>
                        When any student reaches ≥50% absence across sessions in a week on submission, an automatic alert is sent to the School Head and logged in the audit trail.
                      </span>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Row 2 (Teacher Portal Only): Class Attendance Reports + Attendance Trend */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-7">{renderClassReportsCard()}</div>
            <div className="lg:col-span-5 print:hidden">{renderTrendCard()}</div>
          </div>

          {/* Row 3 (Teacher Portal Only): Class-Wise Reports + Attendance Summary + Recent Activities */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 print:hidden">
            <div className="lg:col-span-5">{renderClassWiseCard()}</div>
            <div className="lg:col-span-3">{renderSummaryCard()}</div>
            <div className="lg:col-span-4">{renderRecentActivitiesCard()}</div>
          </div>
        </>
      )}

      {/* TAB: ATTENDANCE HISTORY */}
      {activeTab === 'att-history' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-8 rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden">
            <div className="bg-[#163d7a] text-white px-4 py-3 flex items-center justify-between">
              <span className="font-bold text-sm flex items-center gap-2">
                <History className="w-4 h-4 text-blue-200" /> Attendance Submission History — {sectionTitle}
              </span>
              <button
                type="button"
                onClick={() => onChangeTab('attendance')}
                className="px-3 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-white text-xs font-semibold"
              >
                Back to Take Attendance
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200">
                  <tr>
                    <th className="px-3 py-2.5 text-left">Date</th>
                    <th className="px-3 py-2.5 text-left">Session</th>
                    <th className="px-2 py-2.5 text-right">Present</th>
                    <th className="px-2 py-2.5 text-right">Absent</th>
                    <th className="px-2 py-2.5 text-right">Late</th>
                    <th className="px-2 py-2.5 text-right">Excused</th>
                    <th className="px-2 py-2.5 text-right">Rate</th>
                    <th className="px-3 py-2.5 text-center">Status</th>
                    <th className="px-3 py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {!attReports || attReports.historyEntries.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="px-4 py-8 text-center text-slate-400">
                        No attendance history recorded yet for {sectionTitle}.
                      </td>
                    </tr>
                  ) : (
                    attReports.historyEntries.map((h) => (
                      <tr key={`${h.attendanceDate}-${h.session}`} className="hover:bg-slate-50">
                        <td className="px-3 py-2.5">
                          <div className="font-semibold text-slate-900">{formatShortDate(h.attendanceDate)}</div>
                          <div className="text-[10px] text-slate-400">{h.ethiopianDate}</div>
                        </td>
                        <td className="px-3 py-2.5 font-medium text-slate-700">
                          {h.session === 'AFTERNOON' ? 'Afternoon' : 'Morning'}
                        </td>
                        <td className="px-2 py-2.5 text-right font-semibold text-emerald-700">{h.present}</td>
                        <td className="px-2 py-2.5 text-right font-semibold text-red-600">{h.absent}</td>
                        <td className="px-2 py-2.5 text-right font-semibold text-amber-600">{h.late}</td>
                        <td className="px-2 py-2.5 text-right font-semibold text-sky-600">{h.excused}</td>
                        <td className="px-2 py-2.5 text-right font-bold text-slate-900">{h.rate}%</td>
                        <td className="px-3 py-2.5 text-center">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              h.submissionStatus === 'DRAFT'
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            {h.submissionStatus === 'DRAFT' ? 'DRAFT' : 'SUBMITTED'}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              onChangeDate(h.attendanceDate.slice(0, 10));
                              onChangeSession(h.session === 'AFTERNOON' ? 'AFTERNOON' : 'MORNING');
                              onChangeTab('attendance');
                            }}
                            className="px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 font-semibold"
                          >
                            Open
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="lg:col-span-4">{renderRecentActivitiesCard()}</div>
        </div>
      )}

      {/* TAB: ATTENDANCE REPORTS */}
      {activeTab === 'att-reports' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-7">{renderClassReportsCard()}</div>
            <div className="lg:col-span-5 print:hidden">{renderTrendCard()}</div>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 print:hidden">
            <div className="lg:col-span-7">{renderClassWiseCard()}</div>
            <div className="lg:col-span-5">{renderSummaryCard()}</div>
          </div>
        </div>
      )}

      {/* Footer Strip */}
      <div className="rounded-xl bg-[#0b2a66] text-white/90 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs print:hidden">
        <span className="font-semibold italic">
          AMHSMS – Smart Attendance Management for a Better Education
        </span>
        <span className="text-[11px] text-blue-200 flex items-center gap-2">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
          RBAC + ABAC • Synced with School Head Attendance Dashboard • Full Audit Trail ({teacherName})
        </span>
      </div>
    </div>
  );
}
