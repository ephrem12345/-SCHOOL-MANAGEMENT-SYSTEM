'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { PortalShell } from '@/components/PortalShell';
import { ErrorState, LoadingState, StatusBadge } from '@/components/StateViews';
import { usePortal } from '@/components/PortalContext';
import { ApiError, apiFetch } from '@/lib/api';
import { formatEtbCurrency } from '@/lib/ethiopianCalendar';
import { useTranslation } from '@/lib/i18n';

interface HrData {
  staff: Array<{ id: string; employee_code: string; full_name: string; staff_category: string; department_name: string; performance_rating: string; training_hours: number; status: string }>;
  contracts: Array<{ id: string; full_name: string; employee_code: string; contract_type: string; base_salary_etb: string; taxable_allowance_etb: string; status: string }>;
  appraisals: Array<{ id: string; staff_name: string; period_label: string; rating_score: string; cpd_hours_completed: number; strengths: string }>;
  leaveTypes: Array<{ code: string; name: string; annual_days: number }>;
  leaveRequests: Array<{ id: string; staff_name: string; department_name: string; leave_type: string; days_count: number; reason: string; status: string }>;
}

export default function HrPortalPage() {
  const { hasPermission, language } = usePortal();
  const { t } = useTranslation('operations');
  const canManageHr = hasPermission('hr.records.manage');
  const canDecideLeave = hasPermission('staff.leave.manage');
  const [data, setData] = useState<HrData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [staffId, setStaffId] = useState('');
  const [periodLabel, setPeriodLabel] = useState('2018 E.C. Semester 2');
  const [ratingScore, setRatingScore] = useState('4.5');
  const [cpdHoursCompleted, setCpdHoursCompleted] = useState('12');
  const [strengths, setStrengths] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<HrData>('/hr/overview');
      setData(res);
      if (res.staff[0] && !staffId) setStaffId(res.staff[0].id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load HR portal.');
    } finally {
      setLoading(false);
    }
  }, [staffId]);

  useEffect(() => {
    load();
  }, [load]);

  const submitAppraisal = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice('');
    try {
      await apiFetch('/hr/appraisals', {
        method: 'POST',
        body: JSON.stringify({
          staffId,
          periodLabel,
          ratingScore: Number(ratingScore),
          cpdHoursCompleted: Number(cpdHoursCompleted),
          strengths,
        }),
      });
      setStrengths('');
      setNotice('Staff appraisal and CPD training hours recorded.');
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to save appraisal.');
    }
  };

  const decideLeave = async (id: string, decision: 'APPROVED' | 'REJECTED') => {
    setNotice('');
    try {
      await apiFetch(`/hr/leaves/${id}/decision`, { method: 'POST', body: JSON.stringify({ decision }) });
      setNotice(`Leave request ${decision}.`);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Leave decision blocked or failed.');
    }
  };

  return (
    <PortalShell>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('navigation:portal.hr')}</h1>
          <p className="text-xs text-slate-500 mt-1">MoE employment contracts, CPD training hours, performance appraisals, and SoD-enforced leave approvals.</p>
        </div>

        {loading && <LoadingState />}
        {!loading && error && <ErrorState message={error} onRetry={load} />}
        {notice && <p className="text-xs bg-emerald-50 text-emerald-800 px-4 py-2 rounded-xl">{notice}</p>}

        {!loading && data && (
          <div className="space-y-6">
            {canManageHr && (
              <form onSubmit={submitAppraisal} className="executive-card p-6 space-y-3 text-xs">
                <h2 className="text-base font-bold text-slate-900">{t('hrAppraisalTitle')}</h2>
                <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                  <select value={staffId} onChange={(e) => setStaffId(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2">
                    {data.staff.map((st) => <option key={st.id} value={st.id}>{st.full_name} ({st.employee_code})</option>)}
                  </select>
                  <input type="text" value={periodLabel} onChange={(e) => setPeriodLabel(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2" />
                  <input type="number" min={1} max={5} step="0.05" value={ratingScore} onChange={(e) => setRatingScore(e.target.value)} placeholder={t('hrRatingPlaceholder')} className="rounded-xl border border-slate-200 px-3 py-2" />
                  <input type="number" min={0} max={500} value={cpdHoursCompleted} onChange={(e) => setCpdHoursCompleted(e.target.value)} placeholder={t('hrCpdPlaceholder')} className="rounded-xl border border-slate-200 px-3 py-2" />
                </div>
                <textarea rows={2} required value={strengths} onChange={(e) => setStrengths(e.target.value)} placeholder={t('hrStrengthsPlaceholder')} className="w-full rounded-xl border border-slate-200 px-3 py-2" />
                <button type="submit" className="rounded-xl bg-indigo-600 text-white px-4 py-2 font-semibold hover:bg-indigo-700">{t('hrSaveAppraisal')}</button>
              </form>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="executive-card p-6 space-y-3 text-xs">
                <h2 className="text-base font-bold text-slate-900">{t('leaveRequests')}</h2>
                {data.leaveRequests.map((lr) => (
                  <div key={lr.id} className="rounded-xl bg-slate-50 border border-slate-100 p-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-bold text-slate-900">{lr.staff_name} — {lr.leave_type} ({lr.days_count}d)</div>
                      <div className="text-slate-500">{lr.department_name} • {lr.reason}</div>
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusBadge status={lr.status} />
                      {canDecideLeave && lr.status === 'PENDING' && (
                        <>
                          <button type="button" onClick={() => decideLeave(lr.id, 'APPROVED')} className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-semibold">{t('common:approve')}</button>
                          <button type="button" onClick={() => decideLeave(lr.id, 'REJECTED')} className="px-2.5 py-1 rounded-lg bg-rose-600 text-white font-semibold">{t('common:reject')}</button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              <div className="executive-card p-6 overflow-x-auto text-xs">
                <h2 className="text-base font-bold text-slate-900 mb-3">{t('hrContracts')} ({data.contracts.length})</h2>
                <table className="w-full text-left">
                  <thead>
                    <tr className="border-b border-slate-100 text-slate-500">
                      <th className="py-2 pr-3">{t('hrEmployeeCol')}</th>
                      <th className="py-2 pr-3">{t('hrTypeCol')}</th>
                      <th className="py-2 pr-3">{t('hrBaseSalaryCol')}</th>
                      <th className="py-2">{t('common:status')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.contracts.map((c) => (
                      <tr key={c.id}>
                        <td className="py-2 pr-3 font-semibold">{c.full_name}</td>
                        <td className="py-2 pr-3">{c.contract_type}</td>
                        <td className="py-2 pr-3">{formatEtbCurrency(c.base_salary_etb, language)}</td>
                        <td className="py-2"><StatusBadge status={c.status} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </div>
    </PortalShell>
  );
}
