'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { PortalShell } from '@/components/PortalShell';
import { ErrorState, LoadingState, StatusBadge } from '@/components/StateViews';
import { ApiError, apiFetch } from '@/lib/api';
import { useTranslation } from '@/lib/i18n';

interface StudentsResponse {
  summary: {
    enrolled: string;
    new_admissions: string;
    transferred_in: string;
    transferred_out: string;
    withdrawn: string;
    graduated: string;
    avg_attendance: string;
  };
  students: Array<{
    id: string;
    student_code: string;
    full_name: string;
    gender: string;
    enrollment_status: string;
    attendance_rate: string;
    gpa_avg: string;
    at_academic_risk: boolean;
    conduct_status: string;
    grade_name: string;
    section_name: string;
  }>;
  pagination: { page: number; limit: number; total: number };
}

export default function StudentsPage() {
  const [data, setData] = useState<StudentsResponse | null>(null);
  const [statusFilter, setStatusFilter] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({ page: String(page), limit: '15' });
      if (statusFilter) qs.set('status', statusFilter);
      if (search.trim()) qs.set('search', search.trim());
      setData(await apiFetch<StudentsResponse>(`/director/students?${qs.toString()}`));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load student overview.');
    } finally {
      setLoading(false);
    }
  }, [page, statusFilter, search]);

  useEffect(() => {
    load();
  }, [load]);

  const { t } = useTranslation('academic');

  return (
    <PortalShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">{t('navigation:nav.students')}</h1>
            <p className="text-xs text-slate-500 mt-1">
              {t('totalStudents')} • {t('attendancePct')} • {t('gpa')}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setPage(1);
                setSearch(e.target.value);
              }}
              placeholder={t('common:searchPlaceholder')}
              className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-indigo-500"
            />
            <select
              value={statusFilter}
              onChange={(e) => {
                setPage(1);
                setStatusFilter(e.target.value);
              }}
              className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700"
            >
              <option value="">{t('common:allStatuses')}</option>
              <option value="ENROLLED">{t('common:active')}</option>
              <option value="NEW_ADMISSION">{t('navigation:nav.admissions')}</option>
              <option value="TRANSFERRED_IN">Transferred In</option>
              <option value="TRANSFERRED_OUT">Transferred Out</option>
              <option value="WITHDRAWN">Withdrawn</option>
              <option value="GRADUATED">{t('common:completed')}</option>
            </select>
          </div>
        </div>

        {loading && <LoadingState />}
        {!loading && error && <ErrorState message={error} onRetry={load} />}
        {!loading && data && (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              {[
                [t('common:active'), data.summary.enrolled],
                [t('navigation:nav.admissions'), data.summary.new_admissions],
                ['Transferred In', data.summary.transferred_in],
                ['Transferred Out', data.summary.transferred_out],
                ['Withdrawn', data.summary.withdrawn],
                [t('common:completed'), data.summary.graduated],
              ].map(([lbl, val]) => (
                <div key={String(lbl)} className="executive-card p-4">
                  <div className="text-xs text-slate-500">{lbl}</div>
                  <div className="text-xl font-bold text-slate-900 mt-1">{val}</div>
                </div>
              ))}
            </div>

            <div className="executive-card p-6">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 text-slate-500">
                      <th className="py-2 pr-4">{t('studentCode')}</th>
                      <th className="py-2 pr-4">{t('fullName')}</th>
                      <th className="py-2 pr-4">{t('gradeLevel')} / {t('section')}</th>
                      <th className="py-2 pr-4">{t('public:gender')}</th>
                      <th className="py-2 pr-4">{t('gpa')}</th>
                      <th className="py-2 pr-4">{t('attendancePct')}</th>
                      <th className="py-2">{t('common:status')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.students.map((st) => (
                      <tr key={st.id}>
                        <td className="py-2.5 pr-4 font-mono text-indigo-600">{st.student_code}</td>
                        <td className="py-2.5 pr-4 font-semibold text-slate-900">{st.full_name}</td>
                        <td className="py-2.5 pr-4">{st.grade_name} • {st.section_name}</td>
                        <td className="py-2.5 pr-4">
                          {st.gender === 'M' ? t('public:genderMale') : st.gender === 'F' ? t('public:genderFemale') : st.gender}
                        </td>
                        <td className="py-2.5 pr-4">{st.gpa_avg}%</td>
                        <td className="py-2.5 pr-4">{st.attendance_rate}%</td>
                        <td className="py-2.5">
                          <StatusBadge status={st.enrollment_status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="mt-4 flex items-center justify-between text-xs text-slate-500">
                <span>
                  #{data.pagination.page} • {t('common:total')}: {data.pagination.total}
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => p - 1)}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 disabled:opacity-40"
                  >
                    {t('common:previous')}
                  </button>
                  <button
                    type="button"
                    disabled={page * data.pagination.limit >= data.pagination.total}
                    onClick={() => setPage((p) => p + 1)}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 disabled:opacity-40"
                  >
                    {t('common:next')}
                  </button>
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </PortalShell>
  );
}
