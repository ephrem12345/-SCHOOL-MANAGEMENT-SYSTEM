'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Search, RotateCcw, Save, Send, Printer, Download,
  CheckCircle2, Clock, AlertTriangle, Eye, Pencil,
  ChevronDown,
} from 'lucide-react';
import { ApiError, apiFetch } from '@/lib/api';
import { EmptyState, LoadingState } from '@/components/StateViews';
import { gradeLabel, sheetStatusStyle, scoreColor } from '@/lib/gradeUtils';

// ─── Types ───────────────────────────────────────────────────────────────────

interface AssignedClass {
  id: string; section_id: string; section_name: string; grade_name: string;
  subject_id: string; subject_name: string; subject_code: string;
}

interface EntryRow {
  student_id: string; student_code: string; full_name: string;
  entry_id?: string;
  classwork: number | null; homework: number | null; quiz: number | null;
  test: number | null; midterm: number | null; total: number | null;
}

interface SheetRow {
  id: string; section_name: string; grade_name: string; subject_name: string;
  teacher_name: string; semester: string; exam_type: string; status: string;
  entry_count: number; submitted_at?: string; reviewed_at?: string; return_reason?: string;
}

type Draft = Record<string, Partial<Record<'classwork'|'homework'|'quiz'|'test'|'midterm', string>>>;

const COMPONENTS: { key: keyof EntryRow; label: string; max: number; pct: number }[] = [
  { key: 'classwork', label: 'Classwork', max: 20, pct: 20 },
  { key: 'homework',  label: 'Homework',  max: 10, pct: 10 },
  { key: 'quiz',      label: 'Quiz',      max: 10, pct: 10 },
  { key: 'test',      label: 'Test',      max: 20, pct: 20 },
  { key: 'midterm',   label: 'Midterm',   max: 40, pct: 40 },
];

const SEMESTER_OPTIONS = ['First Semester', 'Second Semester'];
const EXAM_TYPES       = ['Midterm', 'Final'];
const YEAR_OPTIONS     = ['2019 E.C.', '2018 E.C.', '2020 E.C.'];

function statusLabel(total: number | null): string {
  if (total === null) return '—';
  if (total >= 85) return 'Excellent';
  if (total >= 75) return 'Good';
  if (total >= 65) return 'On Track';
  if (total >= 50) return 'Needs Improvement';
  return 'At Risk';
}

function sheetStatusBadge(status: string) {
  const { bg, text, label } = sheetStatusStyle(status);
  return (
    <span className={`inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-full ${bg} ${text}`}>
      {status === 'APPROVED' && <CheckCircle2 className="w-3 h-3" />}
      {status === 'RETURNED' && <AlertTriangle className="w-3 h-3" />}
      {(status === 'SUBMITTED' || status === 'UNDER_REVIEW') ? <Clock className="w-3 h-3" /> : null}
      {label}
    </span>
  );
}

// ─── Component ───────────────────────────────────────────────────────────────

interface Props {
  assignedClasses: AssignedClass[];
  defaultSemester?: string;
}

export function SemesterMarksView({ assignedClasses, defaultSemester = 'First Semester' }: Props) {
  // Filter controls
  const [grade,     setGrade]     = useState('');
  const [section,   setSection]   = useState('');
  const [subject,   setSubject]   = useState('');
  const [semester,  setSemester]  = useState(defaultSemester);
  const [examType,  setExamType]  = useState('Midterm');
  const [acYear,    setAcYear]    = useState('2019 E.C.');

  // Sheet & entries
  const [sheets,  setSheets]  = useState<SheetRow[]>([]);
  const [entries, setEntries] = useState<EntryRow[]>([]);
  const [currentSheet, setCurrentSheet] = useState<SheetRow | null>(null);
  const [draft, setDraft] = useState<Draft>({});

  // UI state
  const [loading,  setLoading]  = useState(false);
  const [saving,   setSaving]   = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [notice,   setNotice]   = useState('');
  const [error,    setError]    = useState('');
  const [view,     setView]     = useState<'sheet' | 'history'>('sheet');

  // Derive filter options from assigned classes
  const grades = Array.from(new Map(assignedClasses.map((c) => [c.grade_name, c.grade_name])).values())
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const sections = Array.from(
    new Map(assignedClasses.filter((c) => !grade || c.grade_name === grade)
      .map((c) => [c.section_id, { id: c.section_id, name: c.section_name }])).values()
  ).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const subjects = Array.from(
    new Map(assignedClasses
      .filter((c) => (!grade || c.grade_name === grade) && (!section || c.section_id === section))
      .map((c) => [c.subject_id, { id: c.subject_id, name: c.subject_name, code: c.subject_code }])).values()
  ).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

  // Load sheets history
  const loadSheets = useCallback(async () => {
    try {
      const res = await apiFetch<{ sheets: SheetRow[] }>('/academics/semester-marks');
      setSheets(res.sheets);
    } catch { /* non-critical */ }
  }, []);

  useEffect(() => { void loadSheets(); }, [loadSheets]);

  // Load entries for current selection
  const loadStudents = useCallback(async () => {
    if (!section || !subject) return;
    setLoading(true); setError(''); setEntries([]); setCurrentSheet(null);
    try {
      // Look for existing sheet
      const sheetsRes = await apiFetch<{ sheets: SheetRow[] }>(
        `/academics/semester-marks?sectionId=${section}&subjectId=${subject}&semester=${encodeURIComponent(semester)}&examType=${examType}`
      );
      const existing = sheetsRes.sheets[0] ?? null;
      setCurrentSheet(existing);

      if (existing) {
        const entRes = await apiFetch<{ entries: EntryRow[] }>(
          `/academics/semester-marks/${existing.id}/entries`
        );
        setEntries(entRes.entries);
        // Pre-fill draft with saved values
        const d: Draft = {};
        for (const e of entRes.entries) {
          d[e.student_id] = {
            classwork: e.classwork?.toString() ?? '',
            homework:  e.homework?.toString()  ?? '',
            quiz:      e.quiz?.toString()      ?? '',
            test:      e.test?.toString()      ?? '',
            midterm:   e.midterm?.toString()   ?? '',
          };
        }
        setDraft(d);
      } else {
        // No sheet yet — still load the section roster
        // We POST a DRAFT with empty entries just to seed the roster
        const cls = assignedClasses.find((c) => c.section_id === section && c.subject_id === subject);
        if (cls) {
          // Just fetch entries via a temp call after first save, or use a roster endpoint
          // We'll POST a minimal save to create the sheet and get the roster back
          const saveRes = await apiFetch<{ sheetId: string }>('/academics/semester-marks', {
            method: 'POST',
            body: JSON.stringify({
              sectionId: section, subjectId: subject, semester, examType, academicYear: acYear,
              status: 'DRAFT', entries: [],
            }),
          });
          const entRes = await apiFetch<{ sheet: SheetRow; entries: EntryRow[] }>(
            `/academics/semester-marks/${saveRes.sheetId}/entries`
          );
          setCurrentSheet(entRes.sheet as unknown as SheetRow);
          setEntries(entRes.entries);
          setDraft({});
          await loadSheets();
        }
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load students');
    } finally {
      setLoading(false);
    }
  }, [section, subject, semester, examType, acYear, assignedClasses, loadSheets]);

  const handleReset = () => {
    setSection(''); setSubject(''); setGrade('');
    setEntries([]); setCurrentSheet(null); setDraft({});
    setNotice(''); setError('');
  };

  const setCell = (studentId: string, field: string, value: string) => {
    setDraft((prev) => ({
      ...prev,
      [studentId]: { ...prev[studentId], [field]: value },
    }));
  };

  const getComponentLabel = (c: (typeof COMPONENTS)[number]) =>
    c.key === 'midterm' && examType === 'Final' ? 'Final Exam' : c.label;

  const getCellError = (studentId: string, key: string, max: number): string | null => {
    const raw = (draft[studentId] as Record<string, string> | undefined)?.[key];
    if (raw === undefined || raw.trim() === '') return null;
    const v = Number(raw);
    if (!Number.isFinite(v) || v < 0 || v > max) {
      return `0–${max}`;
    }
    return null;
  };

  const computeTotal = (studentId: string): number | null => {
    const d = draft[studentId];
    if (!d) return null;
    const hasAnyValue = COMPONENTS.some((c) => {
      const raw = (d as Record<string, string>)[c.key];
      return raw !== undefined && raw.trim() !== '';
    });
    if (!hasAnyValue) return null;
    const vals = COMPONENTS.map((c) => {
      const n = parseFloat((d as Record<string, string>)[c.key] ?? '');
      return Number.isFinite(n) ? n : 0;
    });
    return vals.reduce((a, b) => a + b, 0);
  };

  const buildEntries = () =>
    entries.map((e) => ({
      studentId: e.student_id,
      ...Object.fromEntries(
        COMPONENTS.map((c) => {
          const raw = draft[e.student_id]?.[c.key as keyof typeof draft[string]];
          const v = raw !== undefined && raw.trim() !== '' ? Number(raw) : NaN;
          return [c.key, Number.isFinite(v) ? v : null];
        })
      ),
    }));

  const handleSave = async (submitNow = false) => {
    if (!section || !subject) return;
    setError('');
    setNotice('');

    // Client-side validation per student & component before hitting API
    const invalidMessages: string[] = [];
    let hasAnyMark = false;
    for (const e of entries) {
      for (const c of COMPONENTS) {
        const raw = (draft[e.student_id] as Record<string, string> | undefined)?.[c.key];
        if (raw !== undefined && raw.trim() !== '') {
          hasAnyMark = true;
          const v = Number(raw);
          if (!Number.isFinite(v) || v < 0 || v > c.max) {
            invalidMessages.push(
              `${e.full_name} — ${getComponentLabel(c)} must be between 0 and ${c.max} (entered "${raw}")`
            );
          }
        }
      }
    }

    if (invalidMessages.length > 0) {
      const preview = invalidMessages.slice(0, 3).join('; ');
      const extra = invalidMessages.length > 3 ? ` (+${invalidMessages.length - 3} more)` : '';
      setError(`Please review highlighted red cells: ${preview}${extra}`);
      return;
    }

    if (submitNow && !hasAnyMark) {
      setError('Please enter at least one student mark before submitting to School Head.');
      return;
    }

    setSaving(!submitNow);
    setSubmitting(submitNow);
    try {
      await apiFetch('/academics/semester-marks', {
        method: 'POST',
        body: JSON.stringify({
          sectionId: section, subjectId: subject, semester, examType, academicYear: acYear,
          status: submitNow ? 'SUBMITTED' : 'DRAFT',
          entries: buildEntries(),
        }),
      });
      setNotice(submitNow ? 'Marks submitted to School Head for review.' : 'Draft saved successfully.');
      await loadStudents();
      await loadSheets();
    } catch (err) {
      setError(err instanceof ApiError ? (err.detail || err.message) : 'Save failed');
    } finally {
      setSaving(false); setSubmitting(false);
    }
  };

  // Stats
  const totals = entries.map((e) => computeTotal(e.student_id)).filter((t) => t !== null) as number[];
  const totalStudents = entries.length;
  const completed = totals.length;
  const classAvg = completed > 0 ? (totals.reduce((a, b) => a + b, 0) / completed).toFixed(2) : '—';
  const locked = currentSheet?.status === 'APPROVED' || currentSheet?.status === 'SUBMITTED';

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <span className="w-9 h-9 rounded-xl bg-indigo-600 flex items-center justify-center">
              <svg className="w-5 h-5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 17v-2m3 2v-4m3 4v-6M5 20h14a2 2 0 002-2V6a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"/></svg>
            </span>
            {semester} Marks
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">Enter and manage semester grades for your assigned classes</p>
        </div>
        <div className="flex items-center gap-2">
          <div className="text-xs font-semibold px-3 py-1.5 bg-slate-100 rounded-lg text-slate-600">
            Academic Year: <span className="text-slate-900">{acYear}</span>
          </div>
          <div className="text-xs font-semibold px-3 py-1.5 bg-indigo-50 rounded-lg text-indigo-700">
            {semester}
          </div>
          {currentSheet && sheetStatusBadge(currentSheet.status)}
        </div>
      </div>

      {/* Tab switcher */}
      <div className="flex gap-1 p-1 bg-slate-100 rounded-xl w-fit">
        {(['sheet', 'history'] as const).map((v) => (
          <button key={v} type="button" onClick={() => setView(v)}
            className={`px-4 py-1.5 rounded-lg text-sm font-medium transition-colors ${view === v ? 'bg-white shadow text-slate-900' : 'text-slate-500 hover:text-slate-700'}`}>
            {v === 'sheet' ? 'Grade Entry' : 'Submission History'}
          </button>
        ))}
      </div>

      {view === 'history' ? (
        <SheetHistoryPanel sheets={sheets} />
      ) : (
        <>
          {/* Filter bar */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
              {/* Grade */}
              <div>
                <label className="text-xs font-medium text-slate-500 block mb-1">Grade</label>
                <div className="relative">
                  <select value={grade} onChange={(e) => { setGrade(e.target.value); setSection(''); setSubject(''); }}
                    className="w-full appearance-none rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm pr-7">
                    <option value="">All</option>
                    {grades.map((g) => <option key={g} value={g}>{g}</option>)}
                  </select>
                  <ChevronDown className="absolute right-2 top-2.5 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
                </div>
              </div>

              {/* Section */}
              <div>
                <label className="text-xs font-medium text-slate-500 block mb-1">Section</label>
                <div className="relative">
                  <select value={section} onChange={(e) => { setSection(e.target.value); setSubject(''); }}
                    className="w-full appearance-none rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm pr-7">
                    <option value="">Select…</option>
                    {sections.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                  <ChevronDown className="absolute right-2 top-2.5 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
                </div>
              </div>

              {/* Subject */}
              <div>
                <label className="text-xs font-medium text-slate-500 block mb-1">Subject</label>
                <div className="relative">
                  <select value={subject} onChange={(e) => setSubject(e.target.value)}
                    className="w-full appearance-none rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm pr-7">
                    <option value="">Select…</option>
                    {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                  <ChevronDown className="absolute right-2 top-2.5 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
                </div>
              </div>

              {/* Exam type */}
              <div>
                <label className="text-xs font-medium text-slate-500 block mb-1">Examination Type</label>
                <div className="relative">
                  <select value={examType} onChange={(e) => setExamType(e.target.value)}
                    className="w-full appearance-none rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm pr-7">
                    {EXAM_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                  </select>
                  <ChevronDown className="absolute right-2 top-2.5 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
                </div>
              </div>

              {/* Date / Year */}
              <div>
                <label className="text-xs font-medium text-slate-500 block mb-1">Date</label>
                <input type="date" defaultValue="2026-12-21"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
              </div>
            </div>

            {/* Semester selector */}
            <div className="mt-3 flex items-center gap-3 flex-wrap">
              <div className="flex gap-2">
                {SEMESTER_OPTIONS.map((s) => (
                  <button key={s} type="button"
                    onClick={() => setSemester(s)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${semester === s ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-600 border-slate-200 hover:border-indigo-300'}`}>
                    {s}
                  </button>
                ))}
              </div>
              <div className="flex gap-2 ml-auto">
                {YEAR_OPTIONS.map((y) => (
                  <button key={y} type="button" onClick={() => setAcYear(y)}
                    className={`px-3 py-1 rounded-lg text-xs font-semibold border transition-colors ${acYear === y ? 'bg-slate-700 text-white border-slate-700' : 'bg-white text-slate-500 border-slate-200'}`}>
                    {y}
                  </button>
                ))}
              </div>
            </div>

            {/* Action buttons */}
            <div className="mt-3 flex gap-2 flex-wrap">
              <button type="button" onClick={() => void loadStudents()}
                disabled={!section || !subject || loading}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 disabled:opacity-50 transition-colors">
                <Search className="w-4 h-4" /> Load Students
              </button>
              <button type="button" onClick={handleReset}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white border border-slate-200 text-slate-600 text-sm font-semibold hover:bg-slate-50 transition-colors">
                <RotateCcw className="w-4 h-4" /> Reset
              </button>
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

          {currentSheet?.status === 'RETURNED' && currentSheet.return_reason && (
            <div className="flex items-start gap-2 p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-sm">
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
              <span><strong>Returned by School Head:</strong> {currentSheet.return_reason}</span>
            </div>
          )}

          {/* KPI strip */}
          {entries.length > 0 && (
            <div className="grid grid-cols-4 gap-3">
              {[
                { label: 'Total Students', value: totalStudents, color: 'bg-blue-500' },
                { label: 'Completed', value: `${completed} (${totalStudents ? Math.round((completed / totalStudents) * 100) : 0}%)`, color: 'bg-emerald-500' },
                { label: 'Pending', value: totalStudents - completed, color: 'bg-amber-500' },
                { label: 'Class Average', value: classAvg !== '—' ? `${classAvg} / 100` : '—', color: 'bg-purple-600' },
              ].map((kpi) => (
                <div key={kpi.label} className="rounded-xl bg-white border border-slate-100 shadow-sm p-4 flex items-center gap-3">
                  <div className={`w-10 h-10 rounded-xl ${kpi.color} flex items-center justify-center shrink-0`}>
                    <span className="text-white text-xs font-bold">{typeof kpi.value === 'number' ? kpi.value : '★'}</span>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">{kpi.label}</div>
                    <div className="font-bold text-slate-900 text-sm">{kpi.value}</div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Marks table */}
          {loading ? (
            <LoadingState />
          ) : entries.length === 0 && !loading ? (
            <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-12 text-center">
              <EmptyState message="Select a class and subject then click Load Students." />
            </div>
          ) : (
            <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-sm border-collapse">
                  <thead>
                    <tr className="bg-slate-800 text-white text-xs">
                      <th className="px-3 py-3 text-left w-10">No.</th>
                      <th className="px-3 py-3 text-left w-24">Student ID</th>
                      <th className="px-3 py-3 text-left min-w-[160px]">Student Name</th>
                      {COMPONENTS.map((c) => (
                        <th key={c.key} className="px-3 py-3 text-center w-24">
                          <div>{getComponentLabel(c)}</div>
                          <div className="text-slate-300 font-normal">({c.pct}%)</div>
                        </th>
                      ))}
                      <th className="px-3 py-3 text-center w-20">Total</th>
                      <th className="px-3 py-3 text-center w-16">Grade</th>
                      <th className="px-3 py-3 text-center w-32">Status</th>
                      <th className="px-3 py-3 text-center w-20">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {entries.map((e, idx) => {
                      const total = computeTotal(e.student_id);
                      const isLocked = locked;
                      return (
                        <tr key={e.student_id} className={idx % 2 === 0 ? 'bg-white' : 'bg-slate-50'}>
                          <td className="px-3 py-2.5 text-slate-500 text-xs">{idx + 1}</td>
                          <td className="px-3 py-2.5 font-mono text-indigo-600 text-xs">{e.student_code}</td>
                          <td className="px-3 py-2.5 font-semibold text-slate-900">{e.full_name}</td>
                          {COMPONENTS.map((c) => {
                            const cellErr = getCellError(e.student_id, c.key, c.max);
                            return (
                              <td key={c.key} className="px-2 py-2 align-top">
                                <input
                                  type="number"
                                  min={0}
                                  max={c.max}
                                  step="0.5"
                                  disabled={isLocked}
                                  value={(draft[e.student_id] as Record<string, string> | undefined)?.[c.key] ?? ''}
                                  onChange={(ev) => setCell(e.student_id, c.key, ev.target.value)}
                                  placeholder={`0–${c.max}`}
                                  aria-invalid={Boolean(cellErr)}
                                  className={`w-full rounded-lg border text-center text-sm py-1.5 px-2 font-mono transition
                                    ${isLocked
                                      ? 'bg-slate-50 border-slate-100 text-slate-400 cursor-not-allowed'
                                      : cellErr
                                        ? 'border-rose-500 bg-rose-50 text-rose-900 ring-2 ring-rose-200 focus:border-rose-600 focus:outline-none'
                                        : 'border-slate-200 bg-white hover:border-indigo-300 focus:border-indigo-500 focus:outline-none'}`}
                                />
                                {cellErr && (
                                  <div className="text-[10px] font-bold text-rose-600 text-center mt-0.5">
                                    Max {c.max} ({cellErr})
                                  </div>
                                )}
                              </td>
                            );
                          })}
                          <td className="px-3 py-2.5 text-center font-bold text-slate-900">
                            {total !== null ? total.toFixed(1) : '—'}
                          </td>
                          <td className="px-3 py-2.5 text-center">
                            <span className={`font-bold text-sm ${total !== null ? 'text-indigo-700' : 'text-slate-400'}`}>
                              {gradeLabel(total)}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-center">
                            {total !== null ? (
                              <span className={`text-xs font-semibold ${scoreColor(total)}`}>
                                {total >= 85 ? '● ' : total >= 65 ? '● ' : '● '}{statusLabel(total)}
                              </span>
                            ) : <span className="text-slate-300 text-xs">Not entered</span>}
                          </td>
                          <td className="px-3 py-2.5 text-center">
                            <div className="flex items-center justify-center gap-1">
                              <button type="button" title="View" className="p-1.5 rounded-lg bg-blue-50 text-blue-600 hover:bg-blue-100">
                                <Eye className="w-3.5 h-3.5" />
                              </button>
                              {!isLocked && (
                                <button type="button" title="Edit" className="p-1.5 rounded-lg bg-slate-100 text-slate-500 hover:bg-slate-200">
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Calculation note */}
              <div className="px-4 py-3 bg-amber-50 border-t border-amber-100 text-xs text-amber-800">
                <strong>Calculation Formula:</strong> Total = (Classwork 20% + Homework 10% + Quiz 10% + Test 20% + {examType === 'Final' ? 'Final Exam' : 'Midterm'} 40%)
                &nbsp;·&nbsp; Each component accepts scores from 0 up to its percentage max.
              </div>

              {/* Action bar */}
              {!locked && entries.length > 0 && (
                <div className="px-4 py-3 border-t border-slate-100 flex items-center gap-3 flex-wrap">
                  <button type="button" onClick={() => void handleSave(false)} disabled={saving}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white border border-slate-300 text-slate-700 text-sm font-semibold hover:bg-slate-50 disabled:opacity-50 transition-colors">
                    <Save className="w-4 h-4" /> {saving ? 'Saving…' : 'Save Draft'}
                  </button>
                  <button type="button" onClick={() => void handleSave(true)} disabled={submitting}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 disabled:opacity-50 transition-colors">
                    <Send className="w-4 h-4" /> {submitting ? 'Submitting…' : 'Submit to Head'}
                  </button>
                  <button type="button" onClick={() => window.print()}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white border border-slate-300 text-slate-700 text-sm font-semibold hover:bg-slate-50 transition-colors">
                    <Printer className="w-4 h-4" /> Print Report
                  </button>
                  <button type="button"
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white border border-slate-300 text-slate-700 text-sm font-semibold hover:bg-slate-50 transition-colors">
                    <Download className="w-4 h-4" /> Export PDF
                  </button>
                </div>
              )}

              {locked && (
                <div className="px-4 py-3 bg-blue-50 border-t border-blue-100 text-sm text-blue-700 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  {currentSheet?.status === 'APPROVED'
                    ? 'All marks are approved. Contact School Head to unlock for changes.'
                    : 'Marks submitted to School Head and awaiting review.'}
                </div>
              )}
            </div>
          )}

          {/* Grade summary tabs */}
          {entries.length > 0 && (
            <GradeSummaryPanel entries={entries} draft={draft} />
          )}
        </>
      )}
    </div>
  );
}

// ─── Grade Summary Panel ──────────────────────────────────────────────────────

function GradeSummaryPanel({ entries, draft }: { entries: EntryRow[]; draft: Draft }) {
  const [tab, setTab] = useState<'summary' | 'chart' | 'remarks' | 'history'>('summary');

  const totals = entries.map((e) => {
    const d = draft[e.student_id];
    if (!d) return null;
    return COMPONENTS.reduce((sum, c) => sum + (parseFloat(d[c.key as keyof typeof d] ?? '') || 0), 0);
  });

  const gradeCount: Record<string, number> = {};
  for (const t of totals) {
    if (t === null) continue;
    const g = gradeLabel(t);
    gradeCount[g] = (gradeCount[g] ?? 0) + 1;
  }

  return (
    <div className="bg-white rounded-2xl border border-slate-100 shadow-sm">
      <div className="flex border-b border-slate-100">
        {(['summary', 'chart', 'remarks', 'history'] as const).map((t) => (
          <button key={t} type="button" onClick={() => setTab(t)}
            className={`px-5 py-3 text-sm font-medium capitalize border-b-2 transition-colors ${tab === t ? 'border-indigo-600 text-indigo-600' : 'border-transparent text-slate-500 hover:text-slate-700'}`}>
            {t === 'summary' ? 'Grade Summary' : t === 'chart' ? 'Performance Chart' : t === 'remarks' ? 'Remarks' : 'Submission History'}
          </button>
        ))}
      </div>
      <div className="p-5">
        {tab === 'summary' && (
          <div className="grid grid-cols-3 sm:grid-cols-6 gap-3">
            {Object.entries(gradeCount).sort().map(([grade, count]) => (
              <div key={grade} className="text-center p-3 rounded-xl bg-slate-50 border border-slate-100">
                <div className="text-2xl font-black text-indigo-700">{grade}</div>
                <div className="text-xs text-slate-500 mt-1">{count} student{count !== 1 ? 's' : ''}</div>
              </div>
            ))}
            {Object.keys(gradeCount).length === 0 && (
              <div className="col-span-6 text-sm text-slate-400 text-center py-4">No grades entered yet.</div>
            )}
          </div>
        )}
        {tab === 'chart' && (
          <div className="space-y-2">
            {entries.map((e, i) => {
              const t = totals[i] ?? 0;
              return (
                <div key={e.student_id} className="flex items-center gap-3">
                  <div className="text-xs text-slate-600 w-32 truncate">{e.full_name}</div>
                  <div className="flex-1 bg-slate-100 rounded-full h-3 overflow-hidden">
                    <div className={`h-full rounded-full transition-all ${t >= 85 ? 'bg-emerald-500' : t >= 65 ? 'bg-blue-500' : t >= 50 ? 'bg-amber-500' : 'bg-rose-500'}`}
                      style={{ width: `${Math.min(t, 100)}%` }} />
                  </div>
                  <div className="text-xs font-mono text-slate-700 w-10 text-right">{t.toFixed(1)}</div>
                </div>
              );
            })}
          </div>
        )}
        {tab === 'remarks' && (
          <p className="text-sm text-slate-500">Teacher remarks will be shown here after marks are submitted.</p>
        )}
        {tab === 'history' && (
          <p className="text-sm text-slate-500">Submission history will appear here once you submit marks.</p>
        )}
      </div>
    </div>
  );
}

// ─── Sheet History Panel ──────────────────────────────────────────────────────

function SheetHistoryPanel({ sheets }: { sheets: SheetRow[] }) {
  if (sheets.length === 0) return <EmptyState message="No grade sheets submitted yet." />;
  return (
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
            {sheets.map((s, i) => (
              <tr key={s.id} className="hover:bg-slate-50 transition-colors">
                <td className="px-4 py-3 text-slate-500 text-xs">{i + 1}</td>
                <td className="px-4 py-3 font-medium text-slate-900">{s.teacher_name}</td>
                <td className="px-4 py-3 text-slate-600">{s.grade_name}-{s.section_name}</td>
                <td className="px-4 py-3 text-slate-600">{s.subject_name}</td>
                <td className="px-4 py-3 text-slate-500 text-xs">{s.semester}</td>
                <td className="px-4 py-3 text-center">{sheetStatusBadge(s.status)}</td>
                <td className="px-4 py-3 text-center">
                  <button type="button" className="inline-flex items-center gap-1 text-xs px-3 py-1 rounded-lg bg-indigo-50 text-indigo-700 font-semibold hover:bg-indigo-100">
                    <Eye className="w-3 h-3" /> View
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
