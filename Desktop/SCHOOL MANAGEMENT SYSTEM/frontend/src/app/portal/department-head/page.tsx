'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { PortalShell } from '@/components/PortalShell';
import { EmptyState, ErrorState, LoadingState, StatusBadge } from '@/components/StateViews';
import { WorkflowInboxPanel } from '@/components/WorkflowInboxPanel';
import { ApiError, apiFetch } from '@/lib/api';
import { useTranslation } from '@/lib/i18n';

interface DeptPortalData {
  department: { id: string; code: string; name: string; head_name: string; performance_score: string; summary: string } | null;
  staff: Array<{ id: string; employee_code: string; full_name: string; qualification: string; weekly_periods: number; max_weekly_periods: number; performance_rating: string; training_hours: number; status: string }>;
  subjects: Array<{ id: string; code: string; name: string; grade_level: number; avg_score: string; pass_rate: string; continuous_assessment_progress: string }>;
  lessonPlans: Array<{ id: string; teacher_name: string; section_name: string; subject_name: string; lesson_topic: string; ethiopian_week: string; status: string }>;
}

export default function DepartmentHeadPortalPage() {
  const { t } = useTranslation('academic');
  const [data, setData] = useState<DeptPortalData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reportTitle, setReportTitle] = useState('');
  const [reportSummary, setReportSummary] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setData(await apiFetch<DeptPortalData>('/departments/portal'));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load department portal.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const submitDeptReport = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice('');
    try {
      await apiFetch('/departments/portal/report', {
        method: 'POST',
        body: JSON.stringify({ title: reportTitle, summary: reportSummary }),
      });
      setReportTitle('');
      setReportSummary('');
      setNotice('Departmental performance report submitted to School Director.');
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Report submission failed.');
    }
  };

  return (
    <PortalShell>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('navigation:portal.department-head')}</h1>
          <p className="text-xs text-slate-500 mt-1">{t('deptScorecard')} • {t('submitDeptReport')}</p>
        </div>

        {loading && <LoadingState />}
        {!loading && error && <ErrorState message={error} onRetry={load} />}
        {notice && <p className="text-xs bg-emerald-50 text-emerald-800 px-4 py-2.5 rounded-xl">{notice}</p>}

        {!loading && data && (
          <div className="space-y-6">
            {data.department && (
              <div className="executive-card p-6 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <span className="font-mono text-xs text-indigo-600 font-semibold">{data.department.code}</span>
                  <h2 className="text-lg font-bold text-slate-900">{data.department.name}</h2>
                  <p className="text-xs text-slate-600 mt-1">{t('common:departmentLabel')}: {data.department.head_name} • {data.department.summary}</p>
                </div>
                <div className="text-right">
                  <div className="text-2xl font-bold text-indigo-700">{data.department.performance_score}%</div>
                  <div className="text-[11px] text-slate-500">{t('deptScorecard')}</div>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="executive-card p-6 space-y-3">
                <h2 className="text-base font-bold text-slate-900">{t('navigation:nav.teachers')} ({data.staff.length})</h2>
                {data.staff.length === 0 ? <EmptyState /> : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-100 text-slate-500">
                          <th className="py-2 pr-3">{t('fullName')}</th>
                          <th className="py-2 pr-3">{t('timetableTitle')}</th>
                          <th className="py-2 pr-3">CPD</th>
                          <th className="py-2">{t('common:status')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {data.staff.map((st) => (
                          <tr key={st.id}>
                            <td className="py-2 pr-3 font-medium">{st.full_name}</td>
                            <td className="py-2 pr-3">{st.weekly_periods} / {st.max_weekly_periods}</td>
                            <td className="py-2 pr-3">{st.training_hours}h</td>
                            <td className="py-2"><StatusBadge status={st.status} /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <form onSubmit={submitDeptReport} className="executive-card p-6 space-y-3 text-xs">
                <h2 className="text-base font-bold text-slate-900">Submit Departmental Report to Director</h2>
                <input type="text" required value={reportTitle} onChange={(e) => setReportTitle(e.target.value)} placeholder="Monthly or term report title..." className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
                <textarea rows={4} required value={reportSummary} onChange={(e) => setReportSummary(e.target.value)} placeholder="Summarize curriculum pacing, exam readiness, and resource requests..." className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
                <button type="submit" className="rounded-xl bg-indigo-600 text-white px-4 py-2 font-semibold hover:bg-indigo-700">Submit to Director</button>
              </form>
            </div>

            <WorkflowInboxPanel allowCreate={false} />
          </div>
        )}
      </div>
    </PortalShell>
  );
}
