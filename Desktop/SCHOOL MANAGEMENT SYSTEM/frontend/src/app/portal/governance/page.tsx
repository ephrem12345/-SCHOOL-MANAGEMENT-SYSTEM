'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { PortalShell } from '@/components/PortalShell';
import { EmptyState, ErrorState, LoadingState, StatusBadge } from '@/components/StateViews';
import { WorkflowInboxPanel } from '@/components/WorkflowInboxPanel';
import { usePortal } from '@/components/PortalContext';
import { ApiError, apiFetch } from '@/lib/api';
import { useTranslation } from '@/lib/i18n';

interface GovernanceData {
  meetings: Array<{ id: string; meeting_code: string; title: string; meeting_type: string; ethiopian_date: string; quorum_present: number; resolution_summary: string; status: string }>;
  strategicItems: Array<{ id: string; code: string; title: string; metric_label: string; metric_value: string; status: string; details: string }>;
  complianceItems: Array<{ id: string; code: string; title: string; status: string; metric_value: string }>;
  approvalsSnapshot: Array<{ id: string; request_code: string; request_type: string; title: string; status: string }>;
}

export default function GovernancePortalPage() {
  const { hasPermission } = usePortal();
  const { t } = useTranslation('operations');
  const canManage = hasPermission('governance.manage');
  const [data, setData] = useState<GovernanceData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [title, setTitle] = useState('');
  const [meetingType, setMeetingType] = useState<'PTSA_BOARD' | 'EXECUTIVE_CABINET' | 'ACADEMIC_SENATE' | 'DISCIPLINE_COMMITTEE'>('PTSA_BOARD');
  const [scheduledDate, setScheduledDate] = useState(new Date().toISOString().slice(0, 10));
  const [quorumPresent, setQuorumPresent] = useState(10);
  const [resolutionSummary, setResolutionSummary] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setData(await apiFetch<GovernanceData>('/governance/overview'));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load governance portal.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleRecordMeeting = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice('');
    setError('');
    try {
      await apiFetch('/governance/meetings', {
        method: 'POST',
        body: JSON.stringify({
          title,
          meetingType,
          scheduledDate,
          quorumPresent: Number(quorumPresent),
          resolutionSummary,
          status: 'RATIFIED',
        }),
      });
      setTitle('');
      setResolutionSummary('');
      setNotice('Governance meeting & board resolution recorded and audited.');
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to record meeting.');
    }
  };

  return (
    <PortalShell>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('navigation:portal.governance')}</h1>
          <p className="text-xs text-slate-500 mt-1">Board charter oversight, quorum resolutions, strategic milestones, and compliance governance.</p>
        </div>

        {loading && <LoadingState />}
        {!loading && error && <ErrorState message={error} onRetry={load} />}
        {notice && <p className="text-xs bg-emerald-50 text-emerald-800 px-4 py-2.5 rounded-xl">{notice}</p>}

        {!loading && data && (
          <div className="space-y-6">
            {canManage && (
              <form onSubmit={handleRecordMeeting} className="executive-card p-6 space-y-3 text-xs">
                <h2 className="text-base font-bold text-slate-900">{t('govRecordResolutionTitle')}</h2>
                <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                  <input type="text" required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Meeting title..." className="md:col-span-2 rounded-xl border border-slate-200 px-3 py-2 text-sm" />
                  <select value={meetingType} onChange={(e) => setMeetingType(e.target.value as typeof meetingType)} className="rounded-xl border border-slate-200 px-3 py-2 text-sm">
                    <option value="PTSA_BOARD">PTSA Board</option>
                    <option value="EXECUTIVE_CABINET">Executive Cabinet</option>
                    <option value="ACADEMIC_SENATE">Academic Senate</option>
                    <option value="DISCIPLINE_COMMITTEE">Discipline Committee</option>
                  </select>
                  <div className="flex gap-2">
                    <input type="date" value={scheduledDate} onChange={(e) => setScheduledDate(e.target.value)} className="flex-1 rounded-xl border border-slate-200 px-2.5 py-2 text-sm" />
                    <input type="number" min={1} max={200} value={quorumPresent} onChange={(e) => setQuorumPresent(Number(e.target.value))} className="w-20 rounded-xl border border-slate-200 px-2.5 py-2 text-sm" title="Quorum" />
                  </div>
                </div>
                <textarea rows={2} required value={resolutionSummary} onChange={(e) => setResolutionSummary(e.target.value)} placeholder={t('govResolutionPlaceholder')} className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
                <button type="submit" className="rounded-xl bg-indigo-600 text-white px-4 py-2 font-semibold hover:bg-indigo-700">{t('govSaveResolution')}</button>
              </form>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="executive-card p-6 space-y-3">
                <h2 className="text-base font-bold text-slate-900">{t('govMeetingsTitle')}</h2>
                {data.meetings.length === 0 ? <EmptyState message={t('govNoMeetings')} /> : (
                  <div className="space-y-2.5 text-xs">
                    {data.meetings.map((m) => (
                      <div key={m.id} className="rounded-xl border border-slate-100 bg-slate-50 p-3.5 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-semibold text-indigo-600">{m.meeting_code} • {m.ethiopian_date}</span>
                          <StatusBadge status={m.status} />
                        </div>
                        <div className="font-bold text-slate-900">{m.title}</div>
                        <p className="text-slate-600">{m.resolution_summary}</p>
                        <div className="text-[11px] text-slate-400">{t('govTypePrefix')} {m.meeting_type} • {t('govQuorumPrefix')} {m.quorum_present} {t('govMembersSuffix')}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="executive-card p-6 space-y-3">
                <h2 className="text-base font-bold text-slate-900">{t('govStrategicTitle')}</h2>
                <div className="space-y-2.5 text-xs">
                  {[...data.strategicItems, ...data.complianceItems].map((it) => (
                    <div key={it.id} className="rounded-xl border border-slate-100 bg-slate-50 p-3.5 flex items-center justify-between gap-3">
                      <div>
                        <span className="font-mono text-[11px] text-indigo-600">{it.code}</span>
                        <div className="font-semibold text-slate-900">{it.title}</div>
                      </div>
                      <div className="text-right shrink-0">
                        <StatusBadge status={it.status} />
                        <div className="text-[11px] font-bold text-slate-700 mt-1">{it.metric_value}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <WorkflowInboxPanel allowCreate={false} />
          </div>
        )}
      </div>
    </PortalShell>
  );
}
