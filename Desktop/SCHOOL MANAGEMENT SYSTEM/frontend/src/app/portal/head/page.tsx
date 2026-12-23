'use client';

/**
 * AMHSMS – Head Portal (Grade Management)
 * Matches the screenshot design: KPI strip, grade tabs, filters,
 * Teacher Submissions table + Final Results table + Performance donut.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Users, CheckCircle2, Clock, Trophy, FileText,
  RefreshCw, Eye, ThumbsUp, CornerDownLeft, Download, FileSpreadsheet,
  BarChart3,
} from 'lucide-react';
import { PortalShell } from '@/components/PortalShell';
import { EmptyState, ErrorState, LoadingState } from '@/components/StateViews';
import { ApiError, apiFetch } from '@/lib/api';
import { gradeLabel, sheetStatusStyle, scoreColor } from '@/lib/gradeUtils';

// ─── Types ───────────────────────────────────────────────────────────────────

interface KPIs {
  totalStudents: number;
  completeResults: number;
  pendingReview: number;
  publishedResults: number;
  gradeSubmissions: number;
}

interface SheetRow {
  id: string;
  teacher_name: string;
  subject_name: string;
  section_name: string;
  grade_name: string;
  grade_level: number;
  status: string;
  submitted_at: string | null;
  return_reason: string | null;
  entry_count: number;
}

interface FinalResult {
  rank: number;
  studentId: string;
  studentCode: string;
  fullName: string;
  subjectScores: Record<string, number>;
  total: number | null;
  average: number | null;
  status: 'PASS' | 'FAIL';
}

interface Performance {
  passRate: number;
  failRate: number;
  avgScore: number;
  topStudents: Array<{ name: string; avg: number | null }>;
}

interface GradeManagementData {
  kpis: KPIs;
  sheets: SheetRow[];
  finalResults: FinalResult[];
  performance: Performance;
}

const GRADES = [9, 10, 11, 12] as const;
const ACADEMIC_YEARS = ['2026/2027', '2025/2026', '2024/2025'];
const SEMESTERS = ['First Semester', 'Second Semester'];

// ─── KPI card ────────────────────────────────────────────────────────────────

function KpiStrip({
  icon, label, value, sub, tone,
}: {
  icon: React.ReactNode;
  label: string;
  value: string | number;
  sub?: string;
  tone: 'blue' | 'green' | 'amber' | 'violet' | 'teal';
}) {
  const tones = {
    blue:   { bg: 'bg-blue-50',   icon: 'bg-blue-100 text-blue-600',   val: 'text-blue-700' },
    green:  { bg: 'bg-emerald-50',icon: 'bg-emerald-100 text-emerald-600', val: 'text-emerald-700' },
    amber:  { bg: 'bg-amber-50',  icon: 'bg-amber-100 text-amber-600',  val: 'text-amber-700' },
    violet: { bg: 'bg-violet-50', icon: 'bg-violet-100 text-violet-600',val: 'text-violet-700' },
    teal:   { bg: 'bg-teal-50',   icon: 'bg-teal-100 text-teal-600',    val: 'text-teal-700' },
  };
  const t = tones[tone];
  return (
    <div className={`rounded-2xl ${t.bg} border border-white shadow-sm p-4 flex items-center gap-3`}>
      <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${t.icon}`}>
        {icon}
      </div>
      <div>
        <p className="text-xs font-medium text-slate-500">{label}</p>
        <p className={`text-2xl font-extrabold leading-none mt-0.5 ${t.val}`}>{value}</p>
        {sub && <p className="text-[11px] text-slate-400 mt-0.5">{sub}</p>}
      </div>
    </div>
  );
}

// ─── Status badge ─────────────────────────────────────────────────────────────

function SheetBadge({ status }: { status: string }) {
  const { bg, text, label } = sheetStatusStyle(status);
  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${bg} ${text}`}>
      {label}
    </span>
  );
}

// ─── Donut chart (pure CSS/SVG) ───────────────────────────────────────────────

function DonutChart({ passRate, avgScore }: { passRate: number; avgScore: number }) {
  const r = 54;
  const circ = 2 * Math.PI * r;
  const passArc = (passRate / 100) * circ;
  return (
    <div className="flex flex-col items-center gap-2">
      <div className="relative w-36 h-36">
        <svg viewBox="0 0 128 128" className="w-full h-full -rotate-90">
          <circle cx="64" cy="64" r={r} fill="none" stroke="#f1f5f9" strokeWidth="14" />
          <circle
            cx="64" cy="64" r={r} fill="none"
            stroke="#f59e0b"
            strokeWidth="14"
            strokeDasharray={circ}
            strokeDashoffset={passArc}
            strokeLinecap="round"
          />
          <circle
            cx="64" cy="64" r={r} fill="none"
            stroke="#10b981"
            strokeWidth="14"
            strokeDasharray={circ}
            strokeDashoffset={circ - passArc}
            strokeLinecap="round"
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-xl font-extrabold text-slate-900">{avgScore}%</span>
          <span className="text-[10px] text-slate-500 font-medium">Average</span>
        </div>
      </div>
      <div className="flex gap-3 text-xs font-medium">
        <span className="flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 inline-block" />
          Pass (≥50%) {passRate}%
        </span>
        <span className="flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-full bg-amber-400 inline-block" />
          Fail (&lt;50%) {100 - passRate}%
        </span>
      </div>
    </div>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────

export default function HeadPortalPage() {
  const [activeGrade, setActiveGrade] = useState<9 | 10 | 11 | 12>(9);
  const [academicYear, setAcademicYear] = useState(ACADEMIC_YEARS[0]);
  const [semester, setSemester] = useState(SEMESTERS[1]);
  const [section, setSection] = useState('');

  const [data, setData] = useState<GradeManagementData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [acting, setActing] = useState<string | null>(null);
  const [returnTarget, setReturnTarget] = useState<SheetRow | null>(null);
  const [returnReason, setReturnReason] = useState('');
  const returnRef = useRef<HTMLTextAreaElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({
        gradeLevel: String(activeGrade),
        academicYear,
        semester,
      });
      if (section) params.set('section', section);
      setData(await apiFetch<GradeManagementData>(`/academics/grade-management?${params}`));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load grade management data.');
    } finally {
      setLoading(false);
    }
  }, [activeGrade, academicYear, semester, section]);

  useEffect(() => { void load(); }, [load]);

  const handleApprove = async (sheetId: string) => {
    setActing(sheetId);
    setNotice('');
    setError('');
    try {
      await apiFetch(`/academics/semester-marks/${sheetId}/review`, {
        method: 'POST',
        body: JSON.stringify({ action: 'APPROVE' }),
      });
      setNotice('Grade sheet approved.');
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Approve failed.');
    } finally {
      setActing(null);
    }
  };

  const handleReturn = async () => {
    if (!returnTarget) return;
    if (!returnReason.trim()) {
      setError('Please enter a return reason.');
      returnRef.current?.focus();
      return;
    }
    setActing(returnTarget.id);
    setNotice('');
    setError('');
    try {
      await apiFetch(`/academics/semester-marks/${returnTarget.id}/review`, {
        method: 'POST',
        body: JSON.stringify({ action: 'RETURN', reason: returnReason }),
      });
      setNotice('Sheet returned to teacher.');
      setReturnTarget(null);
      setReturnReason('');
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Return failed.');
    } finally {
      setActing(null);
    }
  };

  const reviewableStatuses = new Set(['SUBMITTED', 'UNDER_REVIEW', 'ENDORSED']);

  // Unique subject names for the results table header
  const subjectCols = data
    ? Array.from(new Set(data.finalResults.flatMap((r) => Object.keys(r.subjectScores)))).slice(0, 6)
    : [];

  return (
    <PortalShell>
      <div className="space-y-5">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">AMHSMS – Head Portal</h1>
            <p className="text-xs text-slate-500 mt-0.5">Academic Grade Management System</p>
          </div>
        </div>

        {/* KPI strip */}
        {data && (
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
            <KpiStrip icon={<Users className="w-5 h-5" />}        label="Total Students"    value={data.kpis.totalStudents.toLocaleString()}  tone="blue" />
            <KpiStrip icon={<CheckCircle2 className="w-5 h-5" />} label="Complete Results"  value={data.kpis.completeResults.toLocaleString()} sub={`(${data.kpis.totalStudents > 0 ? Math.round(data.kpis.completeResults / data.kpis.totalStudents * 100) : 0}%)`} tone="green" />
            <KpiStrip icon={<Clock className="w-5 h-5" />}        label="Pending Review"    value={data.kpis.pendingReview}                    sub={`(${data.kpis.totalStudents > 0 ? Math.round(data.kpis.pendingReview / data.kpis.totalStudents * 100) : 0}%)`} tone="amber" />
            <KpiStrip icon={<Trophy className="w-5 h-5" />}       label="Published Results" value={data.kpis.publishedResults.toLocaleString()} sub={`(${data.kpis.totalStudents > 0 ? Math.round(data.kpis.publishedResults / data.kpis.totalStudents * 100) : 0}%)`} tone="violet" />
            <KpiStrip icon={<FileText className="w-5 h-5" />}     label="Grade Submissions" value={data.kpis.gradeSubmissions}                 sub="This Year"  tone="teal" />
          </div>
        )}

        {/* Grade tabs + filters */}
        <div className="flex flex-wrap items-center gap-3">
          {GRADES.map((g) => (
            <button
              key={g}
              type="button"
              onClick={() => setActiveGrade(g)}
              className={`px-5 py-2.5 rounded-xl text-sm font-bold transition-colors ${
                activeGrade === g
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              Grade {g}
            </button>
          ))}

          <div className="ml-auto flex flex-wrap items-center gap-2 text-xs">
            <div className="flex flex-col gap-0.5">
              <span className="text-slate-400 text-[10px]">Academic Year:</span>
              <select
                value={academicYear}
                onChange={(e) => setAcademicYear(e.target.value)}
                className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium"
              >
                {ACADEMIC_YEARS.map((y) => <option key={y} value={y}>{y}</option>)}
              </select>
            </div>
            <div className="flex flex-col gap-0.5">
              <span className="text-slate-400 text-[10px]">Semester:</span>
              <select
                value={semester}
                onChange={(e) => setSemester(e.target.value)}
                className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium"
              >
                {SEMESTERS.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            <div className="flex flex-col gap-0.5">
              <span className="text-slate-400 text-[10px]">Section:</span>
              <input
                type="text"
                placeholder="All Sections"
                value={section}
                onChange={(e) => setSection(e.target.value)}
                className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium w-28"
              />
            </div>
            <button
              type="button"
              onClick={() => void load()}
              className="mt-4 inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 transition-colors"
            >
              <BarChart3 className="w-3.5 h-3.5" /> View Report
            </button>
          </div>
        </div>

        {/* Notices */}
        {notice && (
          <div className="flex items-center gap-2 p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm">
            <CheckCircle2 className="w-4 h-4 shrink-0" /> {notice}
          </div>
        )}

        {error && <ErrorState message={error} onRetry={load} />}
        {loading && <LoadingState />}

        {!loading && data && (
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">

            {/* Left: submissions + results (2 cols) */}
            <div className="xl:col-span-2 space-y-5">

              {/* Teacher Grade Submissions */}
              <div className="executive-card p-5">
                <div className="flex items-center justify-between mb-3">
                  <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <Users className="w-4 h-4 text-indigo-500" />
                    Teacher Grade Submissions
                  </h2>
                  <button
                    type="button"
                    onClick={() => void load()}
                    className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-indigo-600 font-medium transition-colors"
                  >
                    <RefreshCw className="w-3.5 h-3.5" /> Refresh
                  </button>
                </div>

                {data.sheets.length === 0 ? (
                  <EmptyState message="No submissions for this grade / semester." />
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 font-semibold">
                        <tr>
                          <th className="py-2.5 px-3">#</th>
                          <th className="py-2.5 px-3">Teacher</th>
                          <th className="py-2.5 px-3">Subject</th>
                          <th className="py-2.5 px-3">Class</th>
                          <th className="py-2.5 px-3">Students</th>
                          <th className="py-2.5 px-3">Status</th>
                          <th className="py-2.5 px-3">Submitted On</th>
                          <th className="py-2.5 px-3">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {data.sheets.map((s, i) => (
                          <tr key={s.id} className="hover:bg-slate-50/60 transition-colors">
                            <td className="py-2.5 px-3 text-slate-400">{i + 1}</td>
                            <td className="py-2.5 px-3 font-medium text-slate-900">{s.teacher_name}</td>
                            <td className="py-2.5 px-3 text-slate-700">{s.subject_name}</td>
                            <td className="py-2.5 px-3 text-slate-600">{s.section_name}</td>
                            <td className="py-2.5 px-3 font-semibold text-slate-800">{s.entry_count}</td>
                            <td className="py-2.5 px-3"><SheetBadge status={s.status} /></td>
                            <td className="py-2.5 px-3 text-slate-500 whitespace-nowrap">
                              {s.submitted_at
                                ? new Date(s.submitted_at).toLocaleString('en-GB', {
                                    day: '2-digit', month: 'short', year: 'numeric',
                                    hour: '2-digit', minute: '2-digit',
                                  })
                                : '—'}
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="flex items-center gap-1.5">
                                <a
                                  href={`/portal/grade-section`}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-blue-50 text-blue-700 font-semibold hover:bg-blue-100 transition-colors text-[11px]"
                                >
                                  <Eye className="w-3 h-3" /> View
                                </a>
                                {reviewableStatuses.has(s.status) && (
                                  <>
                                    <button
                                      type="button"
                                      disabled={acting === s.id}
                                      onClick={() => void handleApprove(s.id)}
                                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-50 text-emerald-700 font-semibold hover:bg-emerald-100 disabled:opacity-50 transition-colors text-[11px]"
                                    >
                                      <ThumbsUp className="w-3 h-3" /> Approve
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => { setReturnTarget(s); setReturnReason(''); setError(''); }}
                                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-50 text-rose-700 font-semibold hover:bg-rose-100 transition-colors text-[11px]"
                                    >
                                      <CornerDownLeft className="w-3 h-3" /> Return
                                    </button>
                                  </>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* Return reason form */}
                {returnTarget && (
                  <div className="mt-4 p-4 rounded-xl bg-rose-50 border border-rose-200 space-y-2">
                    <p className="text-xs font-semibold text-rose-800">
                      Return "{returnTarget.subject_name}" by {returnTarget.teacher_name}
                    </p>
                    <textarea
                      ref={returnRef}
                      rows={2}
                      value={returnReason}
                      onChange={(e) => setReturnReason(e.target.value)}
                      placeholder="Explain what needs to be corrected…"
                      className="w-full rounded-xl border border-rose-200 bg-white p-2.5 text-xs resize-none"
                    />
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={acting === returnTarget.id}
                        onClick={() => void handleReturn()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 disabled:opacity-50"
                      >
                        <CornerDownLeft className="w-3.5 h-3.5" />
                        {acting === returnTarget.id ? 'Returning…' : 'Confirm Return'}
                      </button>
                      <button
                        type="button"
                        onClick={() => { setReturnTarget(null); setReturnReason(''); }}
                        className="px-3 py-1.5 rounded-xl border border-slate-200 text-slate-600 text-xs font-semibold hover:bg-slate-50"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Final Results */}
              <div className="executive-card p-5">
                <div className="flex items-center justify-between mb-3">
                  <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <Trophy className="w-4 h-4 text-amber-500" />
                    Grade {activeGrade} – Final Results
                  </h2>
                  <div className="flex gap-2">
                    <button type="button" className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700">
                      <Download className="w-3.5 h-3.5" /> Export PDF
                    </button>
                    <button type="button" className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700">
                      <FileSpreadsheet className="w-3.5 h-3.5" /> Export Excel
                    </button>
                  </div>
                </div>

                {data.finalResults.length === 0 ? (
                  <EmptyState message="No approved results yet for this grade / semester." />
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 font-semibold">
                        <tr>
                          <th className="py-2.5 px-3">Rank</th>
                          <th className="py-2.5 px-3">Student ID</th>
                          <th className="py-2.5 px-3">Student Name</th>
                          {subjectCols.map((col) => (
                            <th key={col} className="py-2.5 px-3 text-center">{col}</th>
                          ))}
                          <th className="py-2.5 px-3 text-center font-bold text-slate-700">Total</th>
                          <th className="py-2.5 px-3 text-center font-bold text-slate-700">Average</th>
                          <th className="py-2.5 px-3 text-center">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {data.finalResults.map((r) => (
                          <tr key={r.studentId} className="hover:bg-slate-50/60">
                            <td className="py-2.5 px-3 font-bold text-slate-700">{r.rank}</td>
                            <td className="py-2.5 px-3 font-mono text-indigo-600">{r.studentCode}</td>
                            <td className="py-2.5 px-3 font-semibold text-slate-900">{r.fullName}</td>
                            {subjectCols.map((col) => (
                              <td key={col} className={`py-2.5 px-3 text-center font-mono ${scoreColor(r.subjectScores[col] ?? null)}`}>
                                {r.subjectScores[col] ?? '—'}
                              </td>
                            ))}
                            <td className="py-2.5 px-3 text-center font-bold text-slate-900">
                              {r.total != null ? r.total.toFixed(0) : '—'}
                            </td>
                            <td className={`py-2.5 px-3 text-center font-bold ${scoreColor(r.average)}`}>
                              {r.average != null ? r.average.toFixed(1) : '—'}
                            </td>
                            <td className="py-2.5 px-3 text-center">
                              <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                                r.status === 'PASS'
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  : 'bg-rose-50 text-rose-700 border border-rose-200'
                              }`}>
                                {r.status === 'PASS' ? '✓ Passed' : '✗ Failed'}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>

            {/* Right: Performance panel */}
            <div className="xl:col-span-1">
              <div className="executive-card p-5 space-y-4 sticky top-4">
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <BarChart3 className="w-4 h-4 text-indigo-500" />
                  Grade {activeGrade} Performance
                </h2>
                <DonutChart
                  passRate={data.performance.passRate}
                  avgScore={data.performance.avgScore}
                />
                {data.performance.topStudents.length > 0 && (
                  <div className="space-y-2 pt-2 border-t border-slate-100 text-xs">
                    {data.performance.topStudents[0] && (
                      <div className="flex items-center gap-2">
                        <span className="text-lg">🏆</span>
                        <div>
                          <p className="font-semibold text-slate-900">Top Student</p>
                          <p className="text-slate-600">{data.performance.topStudents[0].name}</p>
                        </div>
                      </div>
                    )}
                    {data.performance.topStudents[1] && (
                      <div className="flex items-center gap-2">
                        <span className="text-lg">⭐</span>
                        <div>
                          <p className="font-semibold text-slate-900">Second Place</p>
                          <p className="text-slate-600">
                            {data.performance.topStudents[1].name}
                            {data.performance.topStudents[1].avg != null && (
                              <span className="ml-1 text-indigo-600 font-bold">
                                {data.performance.topStudents[1].avg.toFixed(1)}%
                              </span>
                            )}
                          </p>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

          </div>
        )}
      </div>
    </PortalShell>
  );
}
