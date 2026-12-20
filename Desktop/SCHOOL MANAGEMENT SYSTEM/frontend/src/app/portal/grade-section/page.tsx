'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { PortalShell } from '@/components/PortalShell';
import { ErrorState, LoadingState, StatusBadge } from '@/components/StateViews';
import { ApiError, apiFetch } from '@/lib/api';
import { useTranslation } from '@/lib/i18n';

interface GradeSectionData {
  sections: Array<{ id: string; name: string; grade_name: string; grade_level: number; stream: string; homeroom_teacher_name: string | null; capacity: number; enrolled_count: number; male_count: number; female_count: number }>;
  atRiskStudents: Array<{ id: string; student_code: string; full_name: string; section_name: string; grade_level: number; attendance_rate: string; gpa_avg: string; conduct_status: string }>;
}

export default function GradeSectionPortalPage() {
  const { t } = useTranslation('academic');
  const [gradeFilter, setGradeFilter] = useState('');
  const [data, setData] = useState<GradeSectionData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = gradeFilter ? `?gradeLevel=${gradeFilter}` : '';
      setData(await apiFetch<GradeSectionData>(`/grades-sections/overview${qs}`));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load grade & section overview.');
    } finally {
      setLoading(false);
    }
  }, [gradeFilter]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <PortalShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">{t('navigation:portal.grade-section')}</h1>
            <p className="text-xs text-slate-500 mt-1">{t('earlyWarningTitle')} • {t('gradeLevel')}</p>
          </div>
          <select value={gradeFilter} onChange={(e) => setGradeFilter(e.target.value)} className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium">
            <option value="">{t('grades912')}</option>
            <option value="9">Grade 9</option>
            <option value="10">Grade 10</option>
            <option value="11">Grade 11</option>
            <option value="12">Grade 12</option>
          </select>
        </div>

        {loading && <LoadingState />}
        {!loading && error && <ErrorState message={error} onRetry={load} />}

        {!loading && data && (
          <div className="space-y-6">
            <div className="executive-card p-6 overflow-x-auto">
              <h2 className="text-base font-bold text-slate-900 mb-3">{t('section')} ({data.sections.length})</h2>
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 text-slate-500">
                    <th className="py-2 pr-4">{t('section')}</th>
                    <th className="py-2 pr-4">{t('gradeLevel')} / {t('stream')}</th>
                    <th className="py-2 pr-4">{t('navigation:nav.teachers')}</th>
                    <th className="py-2 pr-4">{t('common:total')}</th>
                    <th className="py-2">{t('public:gender')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.sections.map((s) => (
                    <tr key={s.id}>
                      <td className="py-2.5 pr-4 font-bold text-indigo-700">{s.name}</td>
                      <td className="py-2.5 pr-4">{s.grade_name} ({s.stream.replace(/_/g, ' ')})</td>
                      <td className="py-2.5 pr-4">{s.homeroom_teacher_name || '—'}</td>
                      <td className="py-2.5 pr-4">{s.enrolled_count} / {s.capacity}</td>
                      <td className="py-2.5">{s.male_count}M / {s.female_count}F</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="executive-card p-6 overflow-x-auto">
              <h2 className="text-base font-bold text-slate-900 mb-3">{t('earlyWarningTitle')} ({data.atRiskStudents.length})</h2>
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 text-slate-500">
                    <th className="py-2 pr-4">{t('studentCode')}</th>
                    <th className="py-2 pr-4">{t('fullName')}</th>
                    <th className="py-2 pr-4">{t('section')}</th>
                    <th className="py-2 pr-4">{t('attendancePct')}</th>
                    <th className="py-2 pr-4">{t('gpa')}</th>
                    <th className="py-2">{t('conductStanding')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.atRiskStudents.map((st) => (
                    <tr key={st.id}>
                      <td className="py-2 pr-4 font-mono">{st.student_code}</td>
                      <td className="py-2 pr-4 font-semibold">{st.full_name}</td>
                      <td className="py-2 pr-4">{st.section_name}</td>
                      <td className="py-2 pr-4">{st.attendance_rate}%</td>
                      <td className="py-2 pr-4">{st.gpa_avg}%</td>
                      <td className="py-2"><StatusBadge status={st.conduct_status} /></td>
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
