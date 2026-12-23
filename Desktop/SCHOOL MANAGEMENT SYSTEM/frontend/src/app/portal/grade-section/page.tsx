'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { PortalShell } from '@/components/PortalShell';
import { ErrorState, LoadingState, StatusBadge } from '@/components/StateViews';
import { ApiError, apiFetch } from '@/lib/api';
import { useTranslation } from '@/lib/i18n';

interface GradeSectionData {
  grades?: Array<{ id: string; level: number; name: string; stream: string; sections_count: number }>;
  sections: Array<{
    id: string;
    name: string;
    grade_name: string;
    grade_level: number;
    stream: string;
    homeroom_teacher_name: string | null;
    assigned_subjects_count?: number;
    capacity: number;
    enrolled_count: number;
    male_count: number;
    female_count: number;
  }>;
  atRiskStudents: Array<{
    id: string;
    student_code: string;
    full_name: string;
    section_name: string;
    grade_level: number;
    attendance_rate: string;
    gpa_avg: string;
    conduct_status: string;
  }>;
  pagination?: { page: number; limit: number; total: number; totalPages: number };
}

export default function GradeSectionPortalPage() {
  const { t } = useTranslation('academic');
  const [gradeFilter, setGradeFilter] = useState('');
  const [streamFilter, setStreamFilter] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [data, setData] = useState<GradeSectionData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ limit: '100' });
      if (gradeFilter) params.set('gradeLevel', gradeFilter);
      if (streamFilter) params.set('stream', streamFilter);
      if (searchTerm.trim()) params.set('q', searchTerm.trim());
      setData(await apiFetch<GradeSectionData>(`/grades-sections/overview?${params.toString()}`));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load grade & section overview.');
    } finally {
      setLoading(false);
    }
  }, [gradeFilter, streamFilter, searchTerm]);

  useEffect(() => {
    load();
  }, [load]);

  const totalClasses = data?.pagination?.total ?? data?.sections.length ?? 0;

  return (
    <PortalShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">{t('navigation:portal.grade-section')}</h1>
            <p className="text-xs text-slate-500 mt-1">
              {totalClasses} Classes across Grades 9–12 &bull; {t('earlyWarningTitle')}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search class or homeroom teacher..."
              className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium"
            />
            <select
              value={gradeFilter}
              onChange={(e) => setGradeFilter(e.target.value)}
              className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium"
            >
              <option value="">{t('grades912')}</option>
              <option value="9">Grade 9 (26)</option>
              <option value="10">Grade 10 (26)</option>
              <option value="11">Grade 11 (24)</option>
              <option value="12">Grade 12 (24)</option>
            </select>
            <select
              value={streamFilter}
              onChange={(e) => setStreamFilter(e.target.value)}
              className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium"
            >
              <option value="">All Streams</option>
              <option value="General">General Secondary</option>
              <option value="Natural Science">Natural Science</option>
              <option value="Social Science">Social Science</option>
            </select>
          </div>
        </div>

        {loading && <LoadingState />}
        {!loading && error && <ErrorState message={error} onRetry={load} />}

        {!loading && data && (
          <div className="space-y-6">
            {data.grades && data.grades.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                {data.grades.map((g) => (
                  <div key={g.id} className="executive-card p-3.5 text-xs">
                    <div className="font-bold text-slate-900">{g.name}</div>
                    <div className="text-[11px] text-slate-500">{g.stream}</div>
                    <div className="mt-1.5 text-sm font-extrabold text-indigo-700">{g.sections_count} classes</div>
                  </div>
                ))}
              </div>
            )}

            <div className="executive-card p-6">
              <h2 className="text-base font-bold text-slate-900 mb-3">
                {t('section')} ({data.sections.length}{totalClasses > data.sections.length ? ` of ${totalClasses}` : ''})
              </h2>
              <div className="overflow-x-auto max-h-[480px] overflow-y-auto border border-slate-100 rounded-xl">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-700 font-semibold">
                    <tr>
                      <th className="py-2.5 px-3">{t('section')}</th>
                      <th className="py-2.5 px-3">{t('gradeLevel')} / {t('stream')}</th>
                      <th className="py-2.5 px-3">{t('homeroomTeacher')}</th>
                      <th className="py-2.5 px-3">Subjects</th>
                      <th className="py-2.5 px-3">{t('enrolledCapacity')}</th>
                      <th className="py-2.5 px-3">{t('genderSplit')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.sections.map((s) => (
                      <tr key={s.id} className="hover:bg-slate-50/60">
                        <td className="py-2.5 px-3 font-bold text-indigo-700">{s.name}</td>
                        <td className="py-2.5 px-3">{s.grade_name} ({s.stream.replace(/_/g, ' ')})</td>
                        <td className="py-2.5 px-3">{s.homeroom_teacher_name || '—'}</td>
                        <td className="py-2.5 px-3 font-semibold text-emerald-700">
                          {s.assigned_subjects_count ?? '—'} MoE subjects
                        </td>
                        <td className="py-2.5 px-3 font-medium text-slate-800">{s.enrolled_count} / {s.capacity}</td>
                        <td className="py-2.5 px-3 font-medium text-slate-800">
                          {s.male_count} {t('maleShort')} / {s.female_count} {t('femaleShort')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="executive-card p-6 overflow-x-auto">
              <h2 className="text-base font-bold text-slate-900 mb-3">{t('earlyWarningTitle')} ({data.atRiskStudents.length})</h2>
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/80 text-slate-700 font-semibold">
                    <th className="py-2.5 px-3">{t('studentCode')}</th>
                    <th className="py-2.5 px-3">{t('fullName')}</th>
                    <th className="py-2.5 px-3">{t('section')}</th>
                    <th className="py-2.5 px-3">{t('attendancePct')}</th>
                    <th className="py-2.5 px-3">{t('gpa')}</th>
                    <th className="py-2.5 px-3">{t('conductStanding')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.atRiskStudents.map((st) => (
                    <tr key={st.id} className="hover:bg-slate-50/60">
                      <td className="py-2.5 px-3 font-mono">{st.student_code}</td>
                      <td className="py-2.5 px-3 font-semibold">{st.full_name}</td>
                      <td className="py-2.5 px-3">{st.section_name}</td>
                      <td className="py-2.5 px-3">{st.attendance_rate}%</td>
                      <td className="py-2.5 px-3">{st.gpa_avg}%</td>
                      <td className="py-2.5 px-3"><StatusBadge status={st.conduct_status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </PortalShell>
  );
}
