'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { PortalShell } from '@/components/PortalShell';
import { ErrorState, LoadingState, StatusBadge } from '@/components/StateViews';
import { usePortal } from '@/components/PortalContext';
import { ApiError, apiFetch } from '@/lib/api';
import { formatSchoolDate } from '@/lib/ethiopianCalendar';
import { useTranslation } from '@/lib/i18n';

interface QaData {
  inspections: Array<{ id: string; inspection_code: string; moe_domain: string; department_name: string | null; score_level: number; findings: string; inspector_name: string; inspected_date: string }>;
  correctiveActions: Array<{ id: string; inspection_code: string; action_title: string; department_name: string | null; due_date: string; status: string; evidence_note: string }>;
  departments: Array<{ id: string; name: string }>;
}

export default function QualityAssurancePortalPage() {
  const { hasPermission, calendarMode, language } = usePortal();
  const { t } = useTranslation('operations');
  const canManage = hasPermission('qa.evaluations.manage');
  const [data, setData] = useState<QaData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [moeDomain, setMoeDomain] = useState('Domain 2: Learning & Teaching');
  const [departmentId, setDepartmentId] = useState('');
  const [scoreLevel, setScoreLevel] = useState(3);
  const [findings, setFindings] = useState('');
  const [inspectedDate, setInspectedDate] = useState(new Date().toISOString().slice(0, 10));

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<QaData>('/qa/overview');
      setData(res);
      if (res.departments[0] && !departmentId) setDepartmentId(res.departments[0].id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load QA portal.');
    } finally {
      setLoading(false);
    }
  }, [departmentId]);

  useEffect(() => {
    load();
  }, [load]);

  const recordInspection = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice('');
    try {
      await apiFetch('/qa/inspections', {
        method: 'POST',
        body: JSON.stringify({ moeDomain, departmentId: departmentId || null, scoreLevel: Number(scoreLevel), findings, inspectedDate }),
      });
      setFindings('');
      setNotice('MoE SIP inspection evaluation saved.');
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to record inspection.');
    }
  };

  const advanceCap = async (id: string, status: 'IN_PROGRESS' | 'VERIFIED_CLOSED') => {
    try {
      await apiFetch(`/qa/corrective-actions/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'CAP update failed.');
    }
  };

  return (
    <PortalShell>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('navigation:portal.quality-assurance')}</h1>
          <p className="text-xs text-slate-500 mt-1">{t('qaSubtitle')}</p>
          <p className="text-xs text-slate-500 mt-1">Ministry of Education School Improvement Program (Levels 1–4) evaluations & Corrective Action Plans.</p>
        </div>

        {loading && <LoadingState />}
        {!loading && error && <ErrorState message={error} onRetry={load} />}
        {notice && <p className="text-xs bg-emerald-50 text-emerald-800 px-4 py-2 rounded-xl">{notice}</p>}

        {!loading && data && (
          <div className="space-y-6">
            {canManage && (
              <form onSubmit={recordInspection} className="executive-card p-6 space-y-3 text-xs">
                <h2 className="text-base font-bold text-slate-900">{t('qaRecordInspectionTitle')}</h2>
                <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                  <input type="text" required value={moeDomain} onChange={(e) => setMoeDomain(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2 text-sm" />
                  <select value={departmentId} onChange={(e) => setDepartmentId(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2 text-sm">
                    {data.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                  </select>
                  <select value={scoreLevel} onChange={(e) => setScoreLevel(Number(e.target.value))} className="rounded-xl border border-slate-200 px-3 py-2 text-sm">
                    <option value={4}>Level 4 — Exceeding</option>
                    <option value={3}>Level 3 — Meeting Standard</option>
                    <option value={2}>Level 2 — Improving</option>
                    <option value={1}>Level 1 — Below Standard</option>
                  </select>
                  <input type="date" value={inspectedDate} onChange={(e) => setInspectedDate(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2 text-sm" />
                </div>
                <textarea rows={2} required value={findings} onChange={(e) => setFindings(e.target.value)} placeholder={t('qaFindingsPlaceholder')} className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
                <button type="submit" className="rounded-xl bg-indigo-600 text-white px-4 py-2 font-semibold hover:bg-indigo-700">{t('qaSaveInspection')}</button>
              </form>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="executive-card p-6 space-y-3 text-xs">
                <h2 className="text-base font-bold text-slate-900">{t('qaInspectionsTitle')}</h2>
                {data.inspections.map((qi) => (
                  <div key={qi.id} className="rounded-xl bg-slate-50 border border-slate-100 p-3.5 space-y-1">
                    <div className="flex justify-between items-center">
                      <span className="font-mono font-semibold text-indigo-600">{qi.inspection_code}</span>
                      <StatusBadge status={`LEVEL ${qi.score_level}`} />
                    </div>
                    <div className="font-bold text-slate-900">{qi.moe_domain}</div>
                    <p className="text-slate-600">{qi.findings}</p>
                  </div>
                ))}
              </div>

              <div className="executive-card p-6 space-y-3 text-xs">
                <h2 className="text-base font-bold text-slate-900">{t('correctiveActionsTitle')}</h2>
                {data.correctiveActions.map((c) => (
                  <div key={c.id} className="rounded-xl bg-slate-50 border border-slate-100 p-3.5 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-bold text-slate-900">{c.action_title}</div>
                      <div className="text-slate-500">{t('qaDuePrefix')} {formatSchoolDate(c.due_date, calendarMode, language)} • {c.department_name || 'Campus'}</div>
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusBadge status={c.status} />
                      {canManage && c.status !== 'VERIFIED_CLOSED' && (
                        <button type="button" onClick={() => advanceCap(c.id, 'VERIFIED_CLOSED')} className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-semibold hover:bg-emerald-700">{t('qaVerifyClose')}</button>
                      )}
                    </div>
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
