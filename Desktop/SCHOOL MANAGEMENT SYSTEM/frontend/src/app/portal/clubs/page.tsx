'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { PortalShell } from '@/components/PortalShell';
import { ErrorState, LoadingState, StatusBadge } from '@/components/StateViews';
import { usePortal } from '@/components/PortalContext';
import { ApiError, apiFetch } from '@/lib/api';
import { useTranslation } from '@/lib/i18n';

interface ClubsData {
  clubs: Array<{ id: string; code: string; name: string; category: string; advisor_name: string | null; meeting_day: string; meeting_time: string; room_location: string; max_members: number; active_members: number; status: string }>;
  teachers: Array<{ id: string; full_name: string }>;
}

export default function ClubsPortalPage() {
  const { hasPermission } = usePortal();
  const { t } = useTranslation('operations');
  const canManage = hasPermission('clubs.manage');
  const [data, setData] = useState<ClubsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [name, setName] = useState('');
  const [category, setCategory] = useState<'SPORTS' | 'STEM' | 'DEBATE' | 'ARTS' | 'CIVICS' | 'ENVIRONMENT'>('STEM');
  const [advisorTeacherId, setAdvisorTeacherId] = useState('');
  const [meetingDay, setMeetingDay] = useState('WED');
  const [meetingTime, setMeetingTime] = useState('15:30 EAT');
  const [roomLocation, setRoomLocation] = useState('Room 101');
  const [maxMembers, setMaxMembers] = useState(40);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<ClubsData>('/clubs/overview');
      setData(res);
      if (res.teachers[0] && !advisorTeacherId) setAdvisorTeacherId(res.teachers[0].id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load Sports & Clubs portal.');
    } finally {
      setLoading(false);
    }
  }, [advisorTeacherId]);

  useEffect(() => {
    load();
  }, [load]);

  const createClub = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice('');
    try {
      await apiFetch('/clubs', {
        method: 'POST',
        body: JSON.stringify({ name, category, advisorTeacherId: advisorTeacherId || null, meetingDay, meetingTime, roomLocation, maxMembers: Number(maxMembers) }),
      });
      setName('');
      setNotice('Co-curricular club / sports team registered.');
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Club creation failed.');
    }
  };

  return (
    <PortalShell>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('navigation:portal.clubs')}</h1>
          <p className="text-xs text-slate-500 mt-1">{t('clubsActivitiesTitle')}</p>
        </div>

        {loading && <LoadingState />}
        {!loading && error && <ErrorState message={error} onRetry={load} />}
        {notice && <p className="text-xs bg-emerald-50 text-emerald-800 px-4 py-2 rounded-xl">{notice}</p>}

        {!loading && data && (
          <div className="space-y-6">
            {canManage && (
              <form onSubmit={createClub} className="executive-card p-6 space-y-3 text-xs">
                <h2 className="text-base font-bold text-slate-900">{t('common:create')} — {t('clubsActivitiesTitle')}</h2>
                <div className="grid grid-cols-1 md:grid-cols-6 gap-2.5">
                  <input type="text" required value={name} onChange={(e) => setName(e.target.value)} placeholder={t('common:title')} className="md:col-span-2 rounded-xl border border-slate-200 px-3 py-2" />
                  <select value={category} onChange={(e) => setCategory(e.target.value as typeof category)} className="rounded-xl border border-slate-200 px-3 py-2">
                    <option value="STEM">STEM</option>
                    <option value="SPORTS">Sports</option>
                    <option value="DEBATE">Debate</option>
                    <option value="ARTS">Arts</option>
                    <option value="CIVICS">Civics</option>
                    <option value="ENVIRONMENT">Environment</option>
                  </select>
                  <select value={advisorTeacherId} onChange={(e) => setAdvisorTeacherId(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2">
                    {data.teachers.map((tc) => <option key={tc.id} value={tc.id}>{tc.full_name}</option>)}
                  </select>
                  <input type="text" value={`${meetingDay} ${meetingTime}`} onChange={(e) => { setMeetingDay(e.target.value.slice(0, 8)); setMeetingTime('15:30 EAT'); }} className="rounded-xl border border-slate-200 px-3 py-2" />
                  <div className="flex gap-2">
                    <input type="number" min={5} max={200} value={maxMembers} onChange={(e) => setMaxMembers(Number(e.target.value))} className="w-20 rounded-xl border border-slate-200 px-2 py-2" />
                    <button type="submit" className="flex-1 rounded-xl bg-indigo-600 text-white font-semibold px-3 py-2 hover:bg-indigo-700">{t('common:create')}</button>
                  </div>
                </div>
              </form>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
              {data.clubs.map((c) => (
                <div key={c.id} className="executive-card p-5 space-y-2.5">
                  <div className="flex justify-between items-start gap-2">
                    <span className="font-mono text-indigo-600 font-semibold">{c.code} • {c.category}</span>
                    <StatusBadge status={c.status} />
                  </div>
                  <h3 className="text-sm font-bold text-slate-900">{c.name}</h3>
                  <div className="text-slate-600">Advisor: {c.advisor_name || 'Assigned'} • {c.meeting_day} {c.meeting_time} ({c.room_location})</div>
                  <div className="pt-2 border-t border-slate-100 flex justify-between font-semibold">
                    <span>Members</span>
                    <span className="text-indigo-700">{c.active_members} / {c.max_members}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </PortalShell>
  );
}
