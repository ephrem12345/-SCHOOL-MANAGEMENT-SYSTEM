'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { PortalShell } from '@/components/PortalShell';
import { ErrorState, LoadingState, StatusBadge } from '@/components/StateViews';
import { usePortal } from '@/components/PortalContext';
import { ApiError, apiFetch } from '@/lib/api';
import { useTranslation } from '@/lib/i18n';

interface DisciplineData {
  incidents: Array<{ id: string; incident_code: string; student_code: string; student_name: string; section_name: string; category: string; severity: string; description: string; action_taken: string; guardian_notified: boolean; referred_to_counselor: boolean }>;
  students: Array<{ id: string; student_code: string; full_name: string }>;
}

export default function DisciplinePortalPage() {
  const { hasPermission } = usePortal();
  const { t } = useTranslation('operations');
  const canManage = hasPermission('discipline.manage');
  const [data, setData] = useState<DisciplineData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [studentId, setStudentId] = useState('');
  const [category, setCategory] = useState('CONDUCT_FOLLOWUP');
  const [severity, setSeverity] = useState<'POSITIVE_MERIT' | 'MINOR' | 'MODERATE' | 'MAJOR'>('MINOR');
  const [description, setDescription] = useState('');
  const [actionTaken, setActionTaken] = useState('');
  const [guardianNotified, setGuardianNotified] = useState(true);
  const [referToCounselor, setReferToCounselor] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<DisciplineData>('/discipline/overview');
      setData(res);
      if (res.students[0] && !studentId) setStudentId(res.students[0].id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load discipline portal.');
    } finally {
      setLoading(false);
    }
  }, [studentId]);

  useEffect(() => {
    load();
  }, [load]);

  const logIncident = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice('');
    try {
      await apiFetch('/discipline/incidents', {
        method: 'POST',
        body: JSON.stringify({ studentId, category, severity, description, actionTaken, guardianNotified, referToCounselor }),
      });
      setDescription('');
      setActionTaken('');
      setNotice('Conduct / merit record logged cleanly.');
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to log incident.');
    }
  };

  return (
    <PortalShell>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('navigation:portal.discipline')}</h1>
          <p className="text-xs text-slate-500 mt-1">{t('disciplineIncidentsTitle')}</p>
        </div>

        {loading && <LoadingState />}
        {!loading && error && <ErrorState message={error} onRetry={load} />}
        {notice && <p className="text-xs bg-emerald-50 text-emerald-800 px-4 py-2 rounded-xl">{notice}</p>}

        {!loading && data && (
          <div className="space-y-6">
            {canManage && (
              <form onSubmit={logIncident} className="executive-card p-6 space-y-3 text-xs">
                <h2 className="text-base font-bold text-slate-900">{t('recordIncident')}</h2>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <select value={studentId} onChange={(e) => setStudentId(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2">
                    {data.students.map((st) => <option key={st.id} value={st.id}>{st.student_code} — {st.full_name}</option>)}
                  </select>
                  <input type="text" required value={category} onChange={(e) => setCategory(e.target.value)} placeholder={t('common:category')} className="rounded-xl border border-slate-200 px-3 py-2" />
                  <select value={severity} onChange={(e) => setSeverity(e.target.value as typeof severity)} className="rounded-xl border border-slate-200 px-3 py-2">
                    <option value="POSITIVE_MERIT">POSITIVE MERIT</option>
                    <option value="MINOR">MINOR</option>
                    <option value="MODERATE">MODERATE</option>
                    <option value="MAJOR">MAJOR</option>
                  </select>
                </div>
                <textarea rows={2} required value={description} onChange={(e) => setDescription(e.target.value)} placeholder={t('common:description')} className="w-full rounded-xl border border-slate-200 px-3 py-2" />
                <input type="text" required value={actionTaken} onChange={(e) => setActionTaken(e.target.value)} placeholder={t('common:actions')} className="w-full rounded-xl border border-slate-200 px-3 py-2" />
                <div className="flex flex-wrap gap-4 items-center">
                  <label className="flex items-center gap-1.5"><input type="checkbox" checked={guardianNotified} onChange={(e) => setGuardianNotified(e.target.checked)} /> {t('public:guardianName')}</label>
                  <label className="flex items-center gap-1.5"><input type="checkbox" checked={referToCounselor} onChange={(e) => setReferToCounselor(e.target.checked)} /> {t('navigation:nav.counseling')}</label>
                  <button type="submit" className="ml-auto rounded-xl bg-indigo-600 text-white px-4 py-2 font-semibold hover:bg-indigo-700">{t('common:save')}</button>
                </div>
              </form>
            )}

            <div className="executive-card p-6 space-y-2.5 text-xs">
              <h2 className="text-base font-bold text-slate-900">Recorded Conduct & Merit History</h2>
              {data.incidents.map((inc) => (
                <div key={inc.id} className="rounded-xl bg-slate-50 border border-slate-100 p-3.5 space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono font-bold text-indigo-600">{inc.incident_code} — {inc.student_name} ({inc.section_name})</span>
                    <StatusBadge status={inc.severity} />
                  </div>
                  <p className="text-slate-700">{inc.description}</p>
                  <div className="text-slate-500">Action: {inc.action_taken} {inc.referred_to_counselor ? '• Referred to Counseling' : ''}</div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </PortalShell>
  );
}
