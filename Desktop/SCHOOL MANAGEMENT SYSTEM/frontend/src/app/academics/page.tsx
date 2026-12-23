'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { BookOpen, Building2, CheckCircle2, Plus, Search, UserPlus } from 'lucide-react';
import { PortalShell } from '@/components/PortalShell';
import { usePortal } from '@/components/PortalContext';
import { EmptyState, ErrorState, LoadingState, StatusBadge } from '@/components/StateViews';
import { ApiError, apiFetch } from '@/lib/api';
import { useTranslation } from '@/lib/i18n';

interface AcademicsData {
  grades: Array<{
    id: string;
    level: number;
    name: string;
    stream: string;
    sections_count: number;
    target_pass_rate: string;
    avg_score: string;
  }>;
  subjects: Array<{
    id: string;
    code: string;
    name: string;
    department_name: string;
    grade_level: number;
    pass_rate: string;
    avg_score: string;
    continuous_assessment_progress: string;
    streamCategory?: string;
    streamLabel?: string;
    periodsPerWeek?: number;
  }>;
  sections?: Array<{
    id: string;
    name: string;
    capacity: number;
    enrolled_count: number;
    level: number;
    grade_name: string;
    stream: string;
    homeroom_teacher_name: string | null;
    assigned_subjects_count: number;
  }>;
  departments?: Array<{ id: string; code: string; name: string }>;
  teachers?: Array<{ id: string; employee_code: string; full_name: string }>;
  summary?: { totalClasses: number; totalSubjects: number; totalAssignments: number };
  atRiskStudents: Array<{
    id: string;
    student_code: string;
    full_name: string;
    grade_name: string;
    section_name: string;
    gpa_avg: string;
    attendance_rate: string;
    at_academic_risk: boolean;
    support_required: boolean;
  }>;
  teacherWorkload: Array<{
    id: string;
    employee_code: string;
    full_name: string;
    department_name: string;
    weekly_periods: number;
    max_weekly_periods: number;
    performance_rating: string;
  }>;
}

function pct(value: unknown, fallback = 0): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(100, n));
}

function fmtPct(value: unknown): string {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return '—';
  return n.toFixed(1).replace(/\.0$/, '');
}

function workloadStatus(weekly: number, maxWeekly: number): string {
  if (!maxWeekly || maxWeekly <= 0) return 'ACTIVE';
  const ratio = weekly / maxWeekly;
  if (ratio > 1) return 'CRITICAL';
  if (ratio >= 0.9) return 'ATTENTION';
  return 'ON_TRACK';
}

export default function AcademicsPage() {
  const { hasPermission } = usePortal();
  const canManageCurriculum = hasPermission('academics.curriculum.manage');
  const [data, setData] = useState<AcademicsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Curriculum & Class filters
  const [subjGradeFilter, setSubjGradeFilter] = useState('');
  const [subjStreamFilter, setSubjStreamFilter] = useState('');
  const [subjSearch, setSubjSearch] = useState('');
  const [classGradeFilter, setClassGradeFilter] = useState('');
  const [classSearch, setClassSearch] = useState('');

  // Head Portal Subject Creation form state
  const [newSubjCode, setNewSubjCode] = useState('');
  const [newSubjName, setNewSubjName] = useState('');
  const [newSubjGrade, setNewSubjGrade] = useState('9');
  const [newSubjDeptId, setNewSubjDeptId] = useState('');
  const [savingSubject, setSavingSubject] = useState(false);

  // Head Portal Class-Subject-Teacher assignment form state
  const [assignSectionId, setAssignSectionId] = useState('');
  const [assignSubjectId, setAssignSubjectId] = useState('');
  const [assignTeacherId, setAssignTeacherId] = useState('');
  const [assignPeriods, setAssignPeriods] = useState('4');
  const [assignHomeroom, setAssignHomeroom] = useState(false);
  const [savingAssign, setSavingAssign] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<AcademicsData>('/director/academics');
      setData(res);
      if (res.departments?.[0]) setNewSubjDeptId((prev) => prev || res.departments![0]!.id);
      if (res.sections?.[0]) setAssignSectionId((prev) => prev || res.sections![0]!.id);
      if (res.subjects?.[0]) setAssignSubjectId((prev) => prev || res.subjects![0]!.id);
      if (res.teachers?.[0]) setAssignTeacherId((prev) => prev || res.teachers![0]!.id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load academic reports.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleAddSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSubjCode.trim() || !newSubjName.trim() || !newSubjDeptId) return;
    setSavingSubject(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{ name: string; code: string }>('/director/subjects', {
        method: 'POST',
        body: JSON.stringify({
          code: newSubjCode.trim().toUpperCase(),
          name: newSubjName.trim(),
          departmentId: newSubjDeptId,
          gradeLevel: Number(newSubjGrade),
        }),
      });
      setNotice(`Subject "${res.name}" (${res.code}) saved in Ethiopian MoE curriculum.`);
      setNewSubjCode('');
      setNewSubjName('');
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.detail || err.message : 'Failed to save subject.');
    } finally {
      setSavingSubject(false);
    }
  };

  const handleAssignClassSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignSectionId || !assignSubjectId || !assignTeacherId) return;
    setSavingAssign(true);
    setError('');
    setNotice('');
    try {
      await apiFetch('/director/sections/assign', {
        method: 'POST',
        body: JSON.stringify({
          sectionId: assignSectionId,
          subjectId: assignSubjectId,
          teacherId: assignTeacherId,
          periodsPerWeek: Number(assignPeriods),
          isHomeroom: assignHomeroom,
        }),
      });
      setNotice('Teacher, subject, and class allocation updated for both Head & Teacher portals.');
      setAssignHomeroom(false);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.detail || err.message : 'Failed to assign subject/teacher.');
    } finally {
      setSavingAssign(false);
    }
  };

  const { t } = useTranslation('academic');
  const grades = data?.grades ?? [];
  const subjects = useMemo(() => data?.subjects ?? [], [data?.subjects]);
  const sections = useMemo(() => data?.sections ?? [], [data?.sections]);
  const atRiskStudents = data?.atRiskStudents ?? [];
  const teacherWorkload = data?.teacherWorkload ?? [];

  const filteredSubjects = useMemo(() => {
    const q = subjSearch.trim().toLowerCase();
    return subjects.filter((s) => {
      if (subjGradeFilter && String(s.grade_level) !== subjGradeFilter) return false;
      if (subjStreamFilter && s.streamCategory !== subjStreamFilter) return false;
      if (q && !s.name.toLowerCase().includes(q) && !s.code.toLowerCase().includes(q) && !s.department_name.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [subjects, subjGradeFilter, subjStreamFilter, subjSearch]);

  const filteredSections = useMemo(() => {
    const q = classSearch.trim().toLowerCase();
    return sections.filter((sec) => {
      if (classGradeFilter && String(sec.level) !== classGradeFilter) return false;
      if (
        q &&
        !sec.name.toLowerCase().includes(q) &&
        !sec.grade_name.toLowerCase().includes(q) &&
        !(sec.homeroom_teacher_name || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [sections, classGradeFilter, classSearch]);

  return (
    <PortalShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">{t('navigation:nav.academics')}</h1>
            <p className="text-xs text-slate-500 mt-1">
              {t('grades912')} • Ethiopian MoE Curriculum &amp; {data?.summary?.totalClasses ?? sections.length}-Class Management
            </p>
          </div>
          {data?.summary && (
            <div className="flex flex-wrap gap-2 text-xs">
              <span className="px-3 py-1.5 rounded-xl bg-indigo-50 text-indigo-800 font-bold">
                {data.summary.totalClasses} Classes
              </span>
              <span className="px-3 py-1.5 rounded-xl bg-emerald-50 text-emerald-800 font-bold">
                {data.summary.totalSubjects} Ethiopian MoE Subjects
              </span>
              <span className="px-3 py-1.5 rounded-xl bg-amber-50 text-amber-800 font-bold">
                {data.summary.totalAssignments.toLocaleString()} Class-Subject Links
              </span>
            </div>
          )}
        </div>

        {notice && (
          <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{notice}</span>
          </div>
        )}
        {loading && <LoadingState />}
        {!loading && error && <ErrorState message={error} onRetry={load} />}
        {!loading && !error && data && (
          <div className="space-y-6">
            {/* Grades 9-12 & Streams (100 Classes total) */}
            <div className="executive-card p-6">
              <h2 className="text-base font-bold text-slate-900 mb-4">{t('grades912')} — Ethiopian Secondary Structure</h2>
              {grades.length === 0 ? (
                <EmptyState />
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
                  {grades.map((g) => (
                    <div key={g.id} className="rounded-xl border border-slate-100 bg-slate-50 p-4">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-bold text-slate-900">{g.name}</div>
                          <div className="text-[11px] text-slate-500">{g.stream} • {g.sections_count} classes</div>
                        </div>
                        <div className="text-right">
                          <div className="text-sm font-bold text-indigo-700">{fmtPct(g.avg_score)}%</div>
                          <div className="text-[11px] text-slate-500">{t('gpa')}</div>
                        </div>
                      </div>
                      <div className="mt-3 h-2 rounded-full bg-slate-200 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-violet-500"
                          style={{ width: `${pct(g.avg_score)}%` }}
                        />
                      </div>
                      <div className="mt-2 text-[11px] text-slate-500">
                        {t('examPerformance')}: <span className="font-semibold text-slate-700">{fmtPct(g.target_pass_rate)}%</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Ethiopian MoE Curriculum Subjects (All Grade Offerings) */}
            <div className="executive-card p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <BookOpen className="w-4 h-4 text-indigo-600" />
                  Ethiopian Curriculum Subjects ({filteredSubjects.length} of {subjects.length})
                </h2>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                    <input
                      type="text"
                      value={subjSearch}
                      onChange={(e) => setSubjSearch(e.target.value)}
                      placeholder="Search subject or code..."
                      className="pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs"
                    />
                  </div>
                  <select
                    value={subjGradeFilter}
                    onChange={(e) => setSubjGradeFilter(e.target.value)}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                  >
                    <option value="">All Grades (9–12)</option>
                    <option value="9">Grade 9</option>
                    <option value="10">Grade 10</option>
                    <option value="11">Grade 11</option>
                    <option value="12">Grade 12</option>
                  </select>
                  <select
                    value={subjStreamFilter}
                    onChange={(e) => setSubjStreamFilter(e.target.value)}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                  >
                    <option value="">All Ethiopian Streams</option>
                    <option value="COMMON">Common Core (MoE)</option>
                    <option value="NATURAL_SCIENCE">Natural Science Stream</option>
                    <option value="SOCIAL_SCIENCE">Social Science Stream</option>
                    <option value="GENERAL_SECONDARY">General Secondary (G9–G10)</option>
                  </select>
                </div>
              </div>
              {filteredSubjects.length === 0 ? (
                <EmptyState />
              ) : (
                <div className="overflow-x-auto max-h-96 overflow-y-auto border border-slate-100 rounded-xl">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-slate-50 border-b border-slate-100 text-slate-600 font-semibold">
                      <tr>
                        <th className="py-2.5 px-3">{t('subject')}</th>
                        <th className="py-2.5 px-3">Code</th>
                        <th className="py-2.5 px-3">MoE Stream</th>
                        <th className="py-2.5 px-3">{t('common:departmentLabel')}</th>
                        <th className="py-2.5 px-3">{t('gpa')}</th>
                        <th className="py-2.5 px-3">{t('examPerformance')}</th>
                        <th className="py-2.5 px-3">{t('assessmentScore')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredSubjects.map((s) => {
                        const ca = pct(s.continuous_assessment_progress);
                        return (
                          <tr key={s.id} className="hover:bg-slate-50/70">
                            <td className="py-2.5 px-3 font-semibold text-slate-900">
                              {s.name}
                              <span className="ml-2 text-[11px] font-normal text-slate-400">G{s.grade_level}</span>
                            </td>
                            <td className="py-2.5 px-3 font-mono text-indigo-700 font-semibold">{s.code}</td>
                            <td className="py-2.5 px-3">
                              <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 font-medium text-[10px]">
                                {s.streamLabel || 'Common Core (MoE)'}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-slate-600">{s.department_name}</td>
                            <td className="py-2.5 px-3">{fmtPct(s.avg_score)}%</td>
                            <td className="py-2.5 px-3 font-semibold text-emerald-700">{fmtPct(s.pass_rate)}%</td>
                            <td className="py-2.5 px-3">
                              <div className="flex items-center gap-2">
                                <div className="w-20 h-2 bg-slate-100 rounded-full overflow-hidden">
                                  <div className="h-full bg-indigo-600" style={{ width: `${ca}%` }} />
                                </div>
                                <span>{fmtPct(ca)}%</span>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Head Portal Interactive Management: Add Subject & Assign to 100 Classes */}
            {canManageCurriculum && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <form onSubmit={handleAddSubject} className="executive-card p-6 space-y-3 text-xs">
                  <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <Plus className="w-4 h-4 text-emerald-600" /> Add / Update Ethiopian Curriculum Subject
                  </h2>
                  <p className="text-slate-500">
                    Registers a subject per Ethiopian Ministry of Education grade level (Grades 9–12) across Head and Teacher portals.
                  </p>
                  <div className="grid grid-cols-2 gap-2.5">
                    <input
                      type="text"
                      required
                      minLength={2}
                      maxLength={20}
                      value={newSubjCode}
                      onChange={(e) => setNewSubjCode(e.target.value)}
                      placeholder="Code (e.g. GEO, AGR, TD)"
                      className="rounded-xl border border-slate-200 px-3 py-2 uppercase"
                    />
                    <input
                      type="text"
                      required
                      minLength={2}
                      maxLength={80}
                      value={newSubjName}
                      onChange={(e) => setNewSubjName(e.target.value)}
                      placeholder="Subject name (e.g. Geography)"
                      className="rounded-xl border border-slate-200 px-3 py-2"
                    />
                    <select
                      value={newSubjGrade}
                      onChange={(e) => setNewSubjGrade(e.target.value)}
                      className="rounded-xl border border-slate-200 px-3 py-2 bg-white"
                    >
                      <option value="9">Grade 9</option>
                      <option value="10">Grade 10</option>
                      <option value="11">Grade 11</option>
                      <option value="12">Grade 12</option>
                    </select>
                    <select
                      value={newSubjDeptId}
                      onChange={(e) => setNewSubjDeptId(e.target.value)}
                      className="rounded-xl border border-slate-200 px-3 py-2 bg-white"
                    >
                      {(data.departments ?? []).map((d) => (
                        <option key={d.id} value={d.id}>{d.name}</option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="submit"
                    disabled={savingSubject}
                    className="px-4 py-2 rounded-xl bg-emerald-600 text-white font-semibold hover:bg-emerald-700 disabled:opacity-50"
                  >
                    {savingSubject ? 'Saving Subject…' : 'Save Subject to Curriculum'}
                  </button>
                </form>

                <form onSubmit={handleAssignClassSubject} className="executive-card p-6 space-y-3 text-xs">
                  <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <UserPlus className="w-4 h-4 text-indigo-600" /> Assign Subject &amp; Teacher to Any Class (100 Classes)
                  </h2>
                  <p className="text-slate-500">
                    Links any teacher to a class section and Ethiopian subject so it appears immediately in their Teacher Portal.
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <select
                      value={assignSectionId}
                      onChange={(e) => setAssignSectionId(e.target.value)}
                      className="rounded-xl border border-slate-200 px-3 py-2 bg-white"
                    >
                      {sections.map((sec) => (
                        <option key={sec.id} value={sec.id}>{sec.grade_name} • {sec.name}</option>
                      ))}
                    </select>
                    <select
                      value={assignSubjectId}
                      onChange={(e) => setAssignSubjectId(e.target.value)}
                      className="rounded-xl border border-slate-200 px-3 py-2 bg-white"
                    >
                      {subjects.map((sub) => (
                        <option key={sub.id} value={sub.id}>{sub.name} ({sub.code})</option>
                      ))}
                    </select>
                    <select
                      value={assignTeacherId}
                      onChange={(e) => setAssignTeacherId(e.target.value)}
                      className="rounded-xl border border-slate-200 px-3 py-2 bg-white"
                    >
                      {(data.teachers ?? []).map((tr) => (
                        <option key={tr.id} value={tr.id}>{tr.full_name} ({tr.employee_code})</option>
                      ))}
                    </select>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min={1}
                        max={12}
                        value={assignPeriods}
                        onChange={(e) => setAssignPeriods(e.target.value)}
                        className="w-20 rounded-xl border border-slate-200 px-2.5 py-2"
                        title="Weekly Periods"
                      />
                      <label className="inline-flex items-center gap-1.5 text-slate-700 font-medium cursor-pointer">
                        <input
                          type="checkbox"
                          checked={assignHomeroom}
                          onChange={(e) => setAssignHomeroom(e.target.checked)}
                        />
                        Homeroom
                      </label>
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={savingAssign}
                    className="px-4 py-2 rounded-xl bg-indigo-600 text-white font-semibold hover:bg-indigo-700 disabled:opacity-50"
                  >
                    {savingAssign ? 'Assigning…' : 'Assign Class & Subject'}
                  </button>
                </form>
              </div>
            )}

            {/* All 100 Classes Directory */}
            {sections.length > 0 && (
              <div className="executive-card p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-sky-600" />
                    Classes / Sections Directory ({filteredSections.length} of {sections.length})
                  </h2>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <input
                      type="text"
                      value={classSearch}
                      onChange={(e) => setClassSearch(e.target.value)}
                      placeholder="Filter class (e.g. 11N-C, 9Z) or teacher..."
                      className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs"
                    />
                    <select
                      value={classGradeFilter}
                      onChange={(e) => setClassGradeFilter(e.target.value)}
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                    >
                      <option value="">All Grades (100 Classes)</option>
                      <option value="9">Grade 9 (26)</option>
                      <option value="10">Grade 10 (26)</option>
                      <option value="11">Grade 11 (24)</option>
                      <option value="12">Grade 12 (24)</option>
                    </select>
                  </div>
                </div>
                <div className="overflow-x-auto max-h-80 overflow-y-auto border border-slate-100 rounded-xl">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-slate-50 border-b border-slate-100 text-slate-600 font-semibold">
                      <tr>
                        <th className="py-2 px-3">Class</th>
                        <th className="py-2 px-3">Grade / Stream</th>
                        <th className="py-2 px-3">Homeroom Teacher</th>
                        <th className="py-2 px-3">Subjects Assigned</th>
                        <th className="py-2 px-3">Enrolled / Cap</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredSections.map((sec) => (
                        <tr key={sec.id} className="hover:bg-slate-50/70">
                          <td className="py-2 px-3 font-bold text-indigo-700">{sec.name}</td>
                          <td className="py-2 px-3">{sec.grade_name} ({sec.stream})</td>
                          <td className="py-2 px-3 text-slate-700">{sec.homeroom_teacher_name || '—'}</td>
                          <td className="py-2 px-3 font-semibold text-emerald-700">{sec.assigned_subjects_count} subjects</td>
                          <td className="py-2 px-3">{sec.enrolled_count} / {sec.capacity}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="executive-card p-6">
                <h2 className="text-base font-bold text-slate-900 mb-4">{t('earlyWarningTitle')}</h2>
                {atRiskStudents.length === 0 ? (
                  <EmptyState />
                ) : (
                  <div className="space-y-2.5">
                    {atRiskStudents.slice(0, 8).map((st) => (
                      <div key={st.id} className="flex items-center justify-between p-3 rounded-xl bg-slate-50 text-xs">
                        <div>
                          <div className="font-semibold text-slate-900">{st.full_name}</div>
                          <div className="text-slate-500">{st.student_code} • {st.section_name}</div>
                        </div>
                        <div className="text-right">
                          <div className="font-semibold text-rose-600">{t('gpa')} {fmtPct(st.gpa_avg)}%</div>
                          <div className="text-[11px] text-slate-500">{t('attendancePct')} {fmtPct(st.attendance_rate)}%</div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="executive-card p-6">
                <h2 className="text-base font-bold text-slate-900 mb-4">{t('navigation:nav.teachers')}</h2>
                {teacherWorkload.length === 0 ? (
                  <EmptyState />
                ) : (
                  <div className="space-y-2.5">
                    {teacherWorkload.slice(0, 8).map((tw) => (
                      <div key={tw.id} className="flex items-center justify-between p-3 rounded-xl bg-slate-50 text-xs">
                        <div>
                          <div className="font-semibold text-slate-900">{tw.full_name}</div>
                          <div className="text-slate-500">{tw.department_name}</div>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-slate-800">{tw.weekly_periods}/{tw.max_weekly_periods} periods</span>
                          <StatusBadge status={workloadStatus(Number(tw.weekly_periods), Number(tw.max_weekly_periods))} />
                        </div>
                      </div>
                    ))}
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
