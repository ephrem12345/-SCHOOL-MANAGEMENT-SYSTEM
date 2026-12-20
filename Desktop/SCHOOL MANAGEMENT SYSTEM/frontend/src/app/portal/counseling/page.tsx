'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { PortalShell } from '@/components/PortalShell';
import { ErrorState, LoadingState, StatusBadge } from '@/components/StateViews';
import { ApiError, apiFetch } from '@/lib/api';
import { useTranslation } from '@/lib/i18n';

interface CounselingData {
  sessions: Array<{ id: string; student_code: string; student_name: string; ethiopian_date: string; referral_source: string; session_notes: string; follow_up_plan: string }>;
  interventions: Array<{ id: string; student_code: string; student_name: string; risk_level: string; action_plan: string; status: string }>;
  accommodations: Array<{ id: string; student_code: string; student_name: string; category: string; plan_summary: string; active: boolean }>;
  students: Array<{ id: string; student_code: string; full_name: string }>;
}

export default function CounselingPortalPage() {
  const { t } = useTranslation('operations');
  const [data, setData] = useState<CounselingData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [studentId, setStudentId] = useState('');
  const [referralSource, setReferralSource] = useState('EARLY_WARNING_REFERRAL');
  const [sessionNotes, setSessionNotes] = useState('');
  const [followUpPlan, setFollowUpPlan] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<CounselingData>('/counseling/overview');
      setData(res);
      if (res.students[0] && !studentId) setStudentId(res.students[0].id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load Counseling portal.');
    } finally {
      setLoading(false);
    }
  }, [studentId]);

  useEffect(() => {
    load();
  }, [load]);

  const recordSession = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice('');
    try {
      await apiFetch('/counseling/sessions', {
        method: 'POST',
        body: JSON.stringify({ studentId, referralSource, sessionNotes, followUpPlan }),
      });
      setSessionNotes('');
      setFollowUpPlan('');
      setNotice('Confidential counseling session note stored under RLS isolation.');
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to save counseling note.');
    }
  };

  return (
    <PortalShell>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('navigation:portal.counseling')}</h1>
          <p className="text-xs text-slate-500 mt-1">{t('counselingRlsBanner')}</p>
        </div>

        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900 font-medium">
          {t('counseling.safeguardingProtocol')}
        </div>

        {loading && <LoadingState />}
        {!loading && error && <ErrorState message={error} onRetry={load} />}
        {notice && <p className="text-xs bg-emerald-50 text-emerald-800 px-4 py-2 rounded-xl">{notice}</p>}

        {!loading && data && (
          <div className="space-y-6">
            <form onSubmit={recordSession} className="executive-card p-6 space-y-3 text-xs">
              <h2 className="text-base font-bold text-slate-900">{t('counselingSessionsTitle')}</h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <select value={studentId} onChange={(e) => setStudentId(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2">
                  {data.students.map((st) => <option key={st.id} value={st.id}>{st.student_code} — {st.full_name}</option>)}
                </select>
                <input type="text" value={referralSource} onChange={(e) => setReferralSource(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2" />
              </div>
              <textarea rows={2} required value={sessionNotes} onChange={(e) => setSessionNotes(e.target.value)} placeholder={t('common:notes')} className="w-full rounded-xl border border-slate-200 px-3 py-2" />
              <input type="text" value={followUpPlan} onChange={(e) => setFollowUpPlan(e.target.value)} placeholder={t('common:summary')} className="w-full rounded-xl border border-slate-200 px-3 py-2" />
              <button type="submit" className="rounded-xl bg-indigo-600 text-white px-4 py-2 font-semibold hover:bg-indigo-700">{t('common:save')}</button>
            </form>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="executive-card p-6 space-y-2.5 text-xs">
                <h2 className="text-base font-bold text-slate-900">{t('counselingSessionsTitle')} ({data.sessions.length})</h2>
                {data.sessions.map((s) => (
                  <div key={s.id} className="rounded-xl bg-slate-50 border border-slate-100 p-3 space-y-1">
                    <div className="flex justify-between font-bold">
                      <span>{s.student_name} ({s.student_code})</span>
                      <span className="text-[11px] text-indigo-600">{s.ethiopian_date}</span>
                    </div>
                    <p className="text-slate-700">{s.session_notes}</p>
                    {s.follow_up_plan && <div className="text-[11px] text-slate-500">Follow-up: {s.follow_up_plan}</div>}
                  </div>
                ))}
              </div>
              <div className="executive-card p-6 space-y-2.5 text-xs">
                <h2 className="text-base font-bold text-slate-900">Early-Warning Referrals & SEN Accommodations</h2>
                {data.interventions.map((i) => (
                  <div key={i.id} className="rounded-xl bg-slate-50 border border-slate-100 p-3 flex justify-between items-center">
                    <div>
                      <div className="font-bold">{i.student_name}</div>
                      <div className="text-slate-600">{i.action_plan}</div>
                    </div>
                    <StatusBadge status={i.risk_level} />
                  </div>
                ))}
                {data.accommodations.map((a) => (
                  <div key={a.id} className="rounded-xl bg-indigo-50/70 border border-indigo-200 p-3">
                    <div className="font-bold text-indigo-900">{a.student_name} — {a.category}</div>
                    <div className="text-indigo-800">{a.plan_summary}</div>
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
