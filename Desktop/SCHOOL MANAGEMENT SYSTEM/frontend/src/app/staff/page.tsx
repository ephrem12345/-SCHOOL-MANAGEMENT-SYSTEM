'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { PortalShell } from '@/components/PortalShell';
import { ErrorState, LoadingState, StatusBadge } from '@/components/StateViews';
import { ApiError, apiFetch } from '@/lib/api';
import { useTranslation } from '@/lib/i18n';

interface StaffData {
  staff: Array<{
    id: string;
    employee_code: string;
    full_name: string;
    gender: string;
    staff_category: string;
    department_name: string;
    qualification: string;
    weekly_periods: number;
    attendance_rate: string;
    performance_rating: string;
    training_hours: number;
    status: string;
  }>;
  leaveRequests: Array<{
    id: string;
    staff_name: string;
    department_name: string;
    leave_type: string;
    days_count: number;
    reason: string;
    status: string;
  }>;
}

export default function StaffPage() {
  const [data, setData] = useState<StaffData | null>(null);
  const [category, setCategory] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = category ? `?category=${category}` : '';
      setData(await apiFetch<StaffData>(`/director/staff${qs}`));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load staff overview.');
    } finally {
      setLoading(false);
    }
  }, [category]);

  useEffect(() => {
    load();
  }, [load]);

  const { t } = useTranslation('navigation');

  return (
    <PortalShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">{t('nav.staff')}</h1>
            <p className="text-xs text-slate-500 mt-1">
              {t('academic:totalTeachers')} • {t('academic:staffAttendance')} • {t('operations:leaveRequests')}
            </p>
          </div>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700"
          >
            <option value="">{t('common:all')}</option>
            <option value="TEACHER">{t('nav.teachers')}</option>
            <option value="ADMIN_STAFF">{t('academic:totalStaff')}</option>
          </select>
        </div>

        {loading && <LoadingState />}
        {!loading && error && <ErrorState message={error} onRetry={load} />}
        {!loading && data && (
          <div className="space-y-6">
            <div className="executive-card p-6">
              <h2 className="text-base font-bold text-slate-900 mb-4">{t('nav.staff')}</h2>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 text-slate-500">
                      <th className="py-2 pr-4">{t('academic:studentCode')}</th>
                      <th className="py-2 pr-4">{t('academic:fullName')}</th>
                      <th className="py-2 pr-4">{t('common:category')}</th>
                      <th className="py-2 pr-4">{t('common:departmentLabel')}</th>
                      <th className="py-2 pr-4">{t('academic:timetableTitle')}</th>
                      <th className="py-2 pr-4">{t('academic:attendancePct')}</th>
                      <th className="py-2 pr-4">CPD</th>
                      <th className="py-2">{t('common:status')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.staff.map((st) => (
                      <tr key={st.id}>
                        <td className="py-2.5 pr-4 font-mono text-indigo-600">{st.employee_code}</td>
                        <td className="py-2.5 pr-4 font-semibold text-slate-900">{st.full_name}</td>
                        <td className="py-2.5 pr-4">{st.staff_category}</td>
                        <td className="py-2.5 pr-4">{st.department_name}</td>
                        <td className="py-2.5 pr-4">{st.weekly_periods} hrs/wk</td>
                        <td className="py-2.5 pr-4">{st.attendance_rate}%</td>
                        <td className="py-2.5 pr-4">{st.training_hours} hrs</td>
                        <td className="py-2.5">
                          <StatusBadge status={st.status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="executive-card p-6">
              <h2 className="text-base font-bold text-slate-900 mb-3">{t('operations:leaveRequests')}</h2>
              <div className="space-y-2.5">
                {data.leaveRequests.map((lv) => (
                  <div key={lv.id} className="flex flex-wrap items-center justify-between gap-2 p-3.5 rounded-xl bg-slate-50 text-xs">
                    <div>
                      <div className="font-semibold text-slate-900">{lv.staff_name} — {lv.leave_type}</div>
                      <div className="text-slate-500">{lv.department_name} • {lv.days_count} days • {lv.reason}</div>
                    </div>
                    <StatusBadge status={lv.status} />
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </PortalShell>
  );
}
