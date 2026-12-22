'use client';

/**
 * GradeReviewPanel – used by School Head / Director / Vice-Director portals.
 * Shows all submitted semester grade sheets with Approve / Return actions.
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  Search, CheckCircle2, RotateCcw, Eye, ThumbsUp, CornerDownLeft,
  Clock, ChevronDown, AlertTriangle,
} from 'lucide-react';
import { ApiError, apiFetch } from '@/lib/api';
import { EmptyState, LoadingState } from '@/components/StateViews';

interface SheetRow {
  id: string;
  section_name: string; grade_name: string;
  subject_name: string; teacher_name: string;
  semester: string; exam_type: string; academic_year: string;
  status: string; entry_count: number;
  submitted_at?: string; reviewed_at?: string; return_reason?: string;
}

interface EntryRow {
  student_id: string; student_code: string; full_name: string;
  classwork: string | null; homework: string | null; quiz: string | null;
  test: string | null; midterm: string | null; total: string | null;
}

function gradeLabel(total: number): string {
  if (total >= 90) return 'A+';
  if (total >= 85) return 'A';
  if (total >= 80) return 'B+';
  if (total >= 75) return 'B';
  if (total >= 65) return 'C';
  if (total >= 50) return 'D';
  return 'F';
}

function statusBadge(status: string) {
  const map: Record<string, { bg: string; text: string; label: string }> = {
    DRAFT:        { bg: 'bg-slate-100',   text: 'text-slate-600',   label: 'Draft' },
    SUBMITTED:    { bg: 'bg-blue-100',    text: 'text-blue-700',    label: 'Submitted' },
    UNDER_REVIEW: { bg: 'bg-amber-100',   text: 'text-amber-700',   label: 'Under Review' },
    APPROVED:     { bg: 'bg-emerald-100', text: 'text-emerald-700', label: 'Approved' },
    RETURNED:     { bg: 'bg-rose-100',    text: 'text-rose-700',    label: 'Returned' },
  };
  const s = map[status] ?? map['DRAFT']!;
  return (
    <span className={`inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-full ${s.bg} ${s.text}`}>
      {s.label}
    </span>
  );
}

export function GradeReviewPanel() {
  const [sheets, setSheets]       = useState<SheetRow[]>([]);
  const [loading, setLoading]     = useState(true);
  const [entries, setEntries]     = useState<EntryRow[]>([]);
  const [viewSheet, setViewSheet] = useState<SheetRow | null>(null);
  const [entLoading, setEntLoading] = useState(false);
  const [notice, setNotice]       = useState('');
  const [error, setError]         = useState('');
  const [returnReason, setReturnReason] = useState('');
  const [showReturnForm, setShowReturnForm] = useState(false);
  const [acting, setActing]       = useState(false);

  // Filters
  const [filterYear,    setFilterYear]    = useState('');
  const [filterSemester,setFilterSemester]= useState('');
  const [filterGrade,   setFilterGrade]   = useState('');
  const [filterSubject, setFilterSubject] = useState('');
  const [filterStatus,  setFilterStatus]  = useState('SUBMITTED');

  const loadSheets = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ sheets: SheetRow[] }>('/academics/semester-marks');
      setSheets(res.sheets);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load grade sheets');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void loadSheets(); }, [loadSheets]);

  const viewEntries = async (sheet: SheetRow) => {
    setViewSheet(sheet);
    setEntries([]);
    setEntLoading(true);
    setShowReturnForm(false);
    try {
      const res = await apiFetch<{ entries: EntryRow[] }>(
        `/academics/semester-marks/${sheet.id}/entries`
      );
      setEntries(res.entries);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load entries');
    } finally {
      setEntLoading(false);
    }
  };

  const handleReview = async (action: 'APPROVE' | 'RETURN') => {
    if (!viewSheet) return;
    if (action === 'RETURN' && !returnReason.trim()) {
      setError('Please provide a reason for returning the sheet.');
      return;
    }
    setActing(true); setError(''); setNotice('');
    try {
      await apiFetch(`/academics/semester-marks/${viewSheet.id}/review`, {
        method: 'POST',
        body: JSON.stringify({ action, reason: returnReason || undefined }),
      });
      setNotice(action === 'APPROVE' ? 'Grade sheet approved.' : 'Sheet returned to teacher.');
      setShowReturnForm(false);
      setReturnReason('');
      setViewSheet(null);
      setEntries([]);
      await loadSheets();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Review action failed');
    } finally {
      setActing(false);
    }
  };

  // Filtered list
  const filtered = sheets.filter((s) => {
    if (filterYear     && s.academic_year  !== filterYear)    return false;
    if (filterSemester && s.semester       !== filterSemester) return false;
    if (filterGrade    && s.grade_name     !== filterGrade)   return false;
    if (filterSubject  && s.subject_name   !== filterSubject) return false;
    if (filterStatus   && s.status         !== filterStatus)  return false;
    return true;
  });

  const uniqueYears    = Array.from(new Set(sheets.map((s) => s.academic_year)));
  const uniqueSemesters= Array.from(new Set(sheets.map((s) => s.semester)));
  const uniqueGrades   = Array.from(new Set(sheets.map((s) => s.grade_name)));
  const uniqueSubjects = Array.from(new Set(sheets.map((s) => s.subject_name)));

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <span className="w-8 h-8 rounded-xl bg-indigo-600 flex items-center justify-center">
              <CheckCircle2 className="w-4 h-4 text-white" />
            </span>
            Review Teacher Submitted Grades
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Review and approve submitted grade reports or return them for correction with a reason.
          </p>
        </div>
      </div>

      {/* Notices */}
      {notice && (
        <div className="flex items-center gap-2 p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm">
          <CheckCircle2 className="w-4 h-4 shrink-0" /> {notice}
        </div>
      )}
      {error && (
        <div className="flex items-center gap-2 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-sm">
          <AlertTriangle className="w-4 h-4 shrink-0" /> {error}
        </div>
      )}

      {/* Filter bar */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          {[
            { label: 'Academic Year', value: filterYear,     set: setFilterYear,     options: uniqueYears },
            { label: 'Semester',      value: filterSemester, set: setFilterSemester, options: uniqueSemesters },
            { label: 'Grade',         value: filterGrade,    set: setFilterGrade,    options: uniqueGrades },
            { label: 'Subject',       value: filterSubject,  set: setFilterSubject,  options: uniqueSubjects },
          ].map(({ label, value, set, options }) => (
            <div key={label}>
              <label className="text-xs font-medium text-slate-500 block mb-1">{label}</label>
              <div className="relative">
                <select value={value} onChange={(e) => set(e.target.value)}
                  className="w-full appearance-none rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm pr-7">
                  <option value="">All</option>
                  {options.map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
                <ChevronDown className="absolute right-2 top-2.5 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
              </div>
            </div>
          ))}
          <div>
            <label className="text-xs font-medium text-slate-500 block mb-1">Status</label>
            <div className="relative">
              <select value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)}
                className="w-full appearance-none rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm pr-7">
                <option value="">All</option>
                {['SUBMITTED','UNDER_REVIEW','APPROVED','RETURNED','DRAFT'].map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
              <ChevronDown className="absolute right-2 top-2.5 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
            </div>
          </div>
        </div>
        <div className="mt-3">
          <button type="button" onClick={() => void loadSheets()}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 transition-colors">
            <Search className="w-4 h-4" /> Search
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-5">
        {/* Table */}
        <div className={viewSheet ? 'lg:col-span-2' : 'lg:col-span-5'}>
          {loading ? (
            <LoadingState />
          ) : filtered.length === 0 ? (
            <EmptyState message="No grade sheets match the current filters." />
          ) : (
            <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-xs text-slate-500">
                    <tr>
                      <th className="px-4 py-3 text-left">#</th>
                      <th className="px-4 py-3 text-left">Teacher</th>
                      <th className="px-4 py-3 text-left">Class</th>
                      <th className="px-4 py-3 text-left">Subject</th>
                      <th className="px-4 py-3 text-left">Semester</th>
                      <th className="px-4 py-3 text-center">Status</th>
                      <th className="px-4 py-3 text-center">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filtered.map((s, i) => (
                      <tr key={s.id}
                        className={`hover:bg-slate-50 transition-colors ${viewSheet?.id === s.id ? 'bg-indigo-50' : ''}`}>
                        <td className="px-4 py-3 text-slate-500 text-xs">{i + 1}</td>
                        <td className="px-4 py-3 font-medium text-slate-900">{s.teacher_name}</td>
                        <td className="px-4 py-3 text-slate-600">{s.grade_name}-{s.section_name}</td>
                        <td className="px-4 py-3 text-slate-600">{s.subject_name}</td>
                        <td className="px-4 py-3 text-slate-500 text-xs whitespace-nowrap">{s.semester}</td>
                        <td className="px-4 py-3 text-center">{statusBadge(s.status)}</td>
                        <td className="px-4 py-3 text-center">
                          <div className="flex items-center justify-center gap-1.5">
                            <button type="button" onClick={() => void viewEntries(s)}
                              className="inline-flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-lg bg-blue-50 text-blue-700 font-semibold hover:bg-blue-100 transition-colors">
                              <Eye className="w-3.5 h-3.5" /> View
                            </button>
                            {s.status === 'SUBMITTED' || s.status === 'UNDER_REVIEW' ? (
                              <>
                                <button type="button"
                                  onClick={async () => { await viewEntries(s); void handleReview('APPROVE'); }}
                                  disabled={acting}
                                  className="inline-flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 font-semibold hover:bg-emerald-100 disabled:opacity-50 transition-colors">
                                  <ThumbsUp className="w-3.5 h-3.5" /> Approve
                                </button>
                                <button type="button"
                                  onClick={() => { void viewEntries(s); setShowReturnForm(true); }}
                                  className="inline-flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-lg bg-rose-50 text-rose-700 font-semibold hover:bg-rose-100 transition-colors">
                                  <CornerDownLeft className="w-3.5 h-3.5" /> Return
                                </button>
                              </>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Detail panel */}
        {viewSheet && (
          <div className="lg:col-span-3 space-y-4">
            <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden">
              <div className="bg-indigo-600 text-white px-5 py-3 flex items-center justify-between gap-2">
                <div>
                  <div className="font-bold">{viewSheet.subject_name} — {viewSheet.grade_name}-{viewSheet.section_name}</div>
                  <div className="text-xs text-indigo-200">{viewSheet.semester} · {viewSheet.teacher_name}</div>
                </div>
                <div className="flex items-center gap-2">
                  {statusBadge(viewSheet.status)}
                  <button type="button" onClick={() => { setViewSheet(null); setEntries([]); setShowReturnForm(false); }}
                    className="text-indigo-200 hover:text-white transition-colors text-lg font-bold leading-none">×</button>
                </div>
              </div>

              {entLoading ? (
                <div className="p-8"><LoadingState /></div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 text-slate-500">
                      <tr>
                        <th className="px-3 py-2 text-left">#</th>
                        <th className="px-3 py-2 text-left">Student</th>
                        <th className="px-3 py-2 text-center">CW</th>
                        <th className="px-3 py-2 text-center">HW</th>
                        <th className="px-3 py-2 text-center">Quiz</th>
                        <th className="px-3 py-2 text-center">Test</th>
                        <th className="px-3 py-2 text-center">Mid</th>
                        <th className="px-3 py-2 text-center font-bold">Total</th>
                        <th className="px-3 py-2 text-center">Grade</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {entries.map((e, i) => {
                        const total = parseFloat(e.total ?? '0');
                        return (
                          <tr key={e.student_id} className={i % 2 === 0 ? 'bg-white' : 'bg-slate-50/50'}>
                            <td className="px-3 py-2 text-slate-400">{i + 1}</td>
                            <td className="px-3 py-2">
                              <div className="font-medium text-slate-900">{e.full_name}</div>
                              <div className="text-[10px] font-mono text-indigo-500">{e.student_code}</div>
                            </td>
                            <td className="px-3 py-2 text-center font-mono">{e.classwork ?? '—'}</td>
                            <td className="px-3 py-2 text-center font-mono">{e.homework ?? '—'}</td>
                            <td className="px-3 py-2 text-center font-mono">{e.quiz ?? '—'}</td>
                            <td className="px-3 py-2 text-center font-mono">{e.test ?? '—'}</td>
                            <td className="px-3 py-2 text-center font-mono">{e.midterm ?? '—'}</td>
                            <td className="px-3 py-2 text-center font-bold text-slate-900">
                              {e.total ? parseFloat(e.total).toFixed(1) : '—'}
                            </td>
                            <td className="px-3 py-2 text-center font-bold text-indigo-700">
                              {e.total ? gradeLabel(total) : '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Review actions */}
              {(viewSheet.status === 'SUBMITTED' || viewSheet.status === 'UNDER_REVIEW') && (
                <div className="px-5 py-4 border-t border-slate-100 space-y-3">
                  {showReturnForm ? (
                    <div className="space-y-2">
                      <label className="text-xs font-medium text-slate-600">Return reason (required)</label>
                      <textarea
                        rows={2}
                        value={returnReason}
                        onChange={(e) => setReturnReason(e.target.value)}
                        placeholder="Explain what needs to be corrected…"
                        className="w-full rounded-xl border border-slate-200 p-3 text-sm resize-none"
                      />
                      <div className="flex gap-2">
                        <button type="button" onClick={() => void handleReview('RETURN')} disabled={acting}
                          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-rose-600 text-white text-sm font-semibold hover:bg-rose-700 disabled:opacity-50">
                          <CornerDownLeft className="w-4 h-4" /> {acting ? 'Returning…' : 'Return to Teacher'}
                        </button>
                        <button type="button" onClick={() => setShowReturnForm(false)}
                          className="px-4 py-2 rounded-xl bg-white border border-slate-200 text-slate-600 text-sm font-semibold hover:bg-slate-50">
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex gap-2">
                      <button type="button" onClick={() => void handleReview('APPROVE')} disabled={acting}
                        className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 disabled:opacity-50">
                        <ThumbsUp className="w-4 h-4" /> {acting ? 'Approving…' : 'Approve'}
                      </button>
                      <button type="button" onClick={() => setShowReturnForm(true)}
                        className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white border border-slate-200 text-rose-600 text-sm font-semibold hover:bg-rose-50">
                        <CornerDownLeft className="w-4 h-4" /> Return
                      </button>
                    </div>
                  )}
                </div>
              )}

              {viewSheet.status === 'APPROVED' && (
                <div className="px-5 py-3 bg-emerald-50 border-t border-emerald-100 text-xs text-emerald-700 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4" /> This grade sheet has been approved.
                </div>
              )}
              {viewSheet.status === 'RETURNED' && viewSheet.return_reason && (
                <div className="px-5 py-3 bg-rose-50 border-t border-rose-100 text-xs text-rose-700 flex items-center gap-2">
                  <CornerDownLeft className="w-4 h-4" /> Returned: {viewSheet.return_reason}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
