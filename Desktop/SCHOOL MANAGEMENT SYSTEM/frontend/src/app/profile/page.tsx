'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { PortalShell } from '@/components/PortalShell';
import { ErrorState, LoadingState, StatusBadge } from '@/components/StateViews';
import { usePortal } from '@/components/PortalContext';
import { ApiError, apiFetch } from '@/lib/api';
import { type LanguageCode, useTranslation } from '@/lib/i18n';

interface ProfileData {
  user: {
    id: string;
    username: string;
    full_name: string;
    email: string;
    phone: string;
    preferred_language: LanguageCode;
    mfa_enabled: boolean;
    data_classification_ceiling: string;
    approval_limit_etb: string;
    assigned_academic_year: string;
    role_code: string;
    role_name: string;
    department_name: string | null;
  };
  profile: {
    emergency_contact_name: string;
    emergency_contact_phone: string;
    calendar_mode: 'ETHIOPIAN' | 'GREGORIAN';
    bio_note: string;
  } | null;
  sessions: Array<{
    id: string;
    ip_address: string;
    device_label: string;
    mfa_verified: boolean;
    last_activity_at: string;
    revoked_at: string | null;
  }>;
  currentSessionId: string;
}

export default function UserProfilePage() {
  const { setLanguage, setCalendarMode, refreshSession, availableLanguages } = usePortal();
  const { t } = useTranslation('common');
  const [data, setData] = useState<ProfileData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [phone, setPhone] = useState('');
  const [preferredLanguage, setPreferredLanguage] = useState<LanguageCode>('en');
  const [emergencyContactName, setEmergencyContactName] = useState('');
  const [emergencyContactPhone, setEmergencyContactPhone] = useState('');
  const [calMode, setCalMode] = useState<'ETHIOPIAN' | 'GREGORIAN'>('ETHIOPIAN');
  const [bioNote, setBioNote] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<ProfileData>('/profile');
      setData(res);
      setPhone(res.user.phone || '');
      setPreferredLanguage(res.user.preferred_language || 'en');
      setEmergencyContactName(res.profile?.emergency_contact_name || '');
      setEmergencyContactPhone(res.profile?.emergency_contact_phone || '');
      setCalMode(res.profile?.calendar_mode || 'ETHIOPIAN');
      setBioNote(res.profile?.bio_note || '');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice('');
    setError('');
    try {
      await apiFetch('/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          phone,
          preferredLanguage,
          emergencyContactName,
          emergencyContactPhone,
          calendarMode: calMode,
          bioNote,
        }),
      });
      await setLanguage(preferredLanguage);
      setCalendarMode(calMode);
      await refreshSession();
      setNotice(t('preferencesSaved'));
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('loadFailed'));
    }
  };

  const revokeSession = async (sessionId: string) => {
    setNotice('');
    try {
      await apiFetch(`/profile/sessions/${sessionId}/revoke`, { method: 'POST' });
      setNotice(t('updatedSuccess'));
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('loadFailed'));
    }
  };

  return (
    <PortalShell>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('profileTitle')}</h1>
          <p className="text-xs text-slate-500 mt-1">{t('profileSubtitle')}</p>
        </div>

        {loading && <LoadingState />}
        {!loading && error && <ErrorState message={error} onRetry={load} />}
        {!loading && data && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="executive-card p-6 space-y-3 text-xs">
              <h2 className="text-base font-bold text-slate-900">{t('accountSecurity')}</h2>
              <div className="flex justify-between border-b border-slate-100 pb-2"><span className="text-slate-500">{t('academic:fullName')}</span><span className="font-semibold">{data.user.full_name}</span></div>
              <div className="flex justify-between border-b border-slate-100 pb-2"><span className="text-slate-500">{t('usernameLabel')}</span><span className="font-mono">{data.user.username}</span></div>
              <div className="flex justify-between border-b border-slate-100 pb-2"><span className="text-slate-500">{t('roleLabel')}</span><StatusBadge status={data.user.role_code} /></div>
              <div className="flex justify-between border-b border-slate-100 pb-2"><span className="text-slate-500">{t('departmentLabel')}</span><span>{data.user.department_name || '—'}</span></div>
              <div className="flex justify-between border-b border-slate-100 pb-2"><span className="text-slate-500">{t('classificationLabel')}</span><StatusBadge status={data.user.data_classification_ceiling} /></div>
              <div className="flex justify-between border-b border-slate-100 pb-2"><span className="text-slate-500">{t('mfaStatusLabel')}</span><StatusBadge status={data.user.mfa_enabled ? 'ACTIVE' : 'PENDING'} /></div>
              <div className="flex justify-between"><span className="text-slate-500">{t('etbUnit')}</span><span className="font-semibold">{Number(data.user.approval_limit_etb).toLocaleString()} {t('etbUnit')}</span></div>
            </div>

            <form onSubmit={handleSave} className="executive-card p-6 space-y-3 text-xs">
              <h2 className="text-base font-bold text-slate-900">{t('settingsTitle')}</h2>
              {notice && <p className="rounded-lg bg-emerald-50 text-emerald-800 px-3 py-2">{notice}</p>}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">{t('phone')}</label>
                  <input type="text" value={phone} onChange={(e) => setPhone(e.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">{t('preferredLanguage')}</label>
                  <select value={preferredLanguage} onChange={(e) => setPreferredLanguage(e.target.value as LanguageCode)} className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm">
                    {availableLanguages.map((l) => <option key={l.code} value={l.code}>{l.nativeName} ({l.label})</option>)}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">{t('emergencyContactName')}</label>
                  <input type="text" value={emergencyContactName} onChange={(e) => setEmergencyContactName(e.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">{t('calendarMode')}</label>
                  <select value={calMode} onChange={(e) => setCalMode(e.target.value as 'ETHIOPIAN' | 'GREGORIAN')} className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm">
                    <option value="ETHIOPIAN">{t('ethiopianCal')}</option>
                    <option value="GREGORIAN">{t('gregorianCal')}</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">{t('emergencyContactPhone')}</label>
                <input type="text" value={emergencyContactPhone} onChange={(e) => setEmergencyContactPhone(e.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">{t('bioNote')}</label>
                <textarea rows={2} value={bioNote} onChange={(e) => setBioNote(e.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
              </div>
              <button type="submit" className="rounded-xl bg-indigo-600 text-white px-4 py-2 font-semibold hover:bg-indigo-700">{t('savePreferences')}</button>
            </form>

            <div className="lg:col-span-2 executive-card p-6 space-y-3">
              <h2 className="text-base font-bold text-slate-900">{t('activeSessions')}</h2>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 text-slate-500">
                      <th className="py-2 pr-4">{t('deviceLabel')}</th>
                      <th className="py-2 pr-4">{t('ipAddress')}</th>
                      <th className="py-2 pr-4">{t('mfaStatusLabel')}</th>
                      <th className="py-2 pr-4">{t('status')}</th>
                      <th className="py-2">{t('actions')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.sessions.map((s) => (
                      <tr key={s.id}>
                        <td className="py-2 pr-4 font-medium">{s.device_label} {s.id === data.currentSessionId && <span className="ml-1 text-[10px] font-bold text-indigo-600">({t('currentSession')})</span>}</td>
                        <td className="py-2 pr-4 font-mono">{s.ip_address}</td>
                        <td className="py-2 pr-4">{s.mfa_verified ? t('verified') : t('optional')}</td>
                        <td className="py-2 pr-4"><StatusBadge status={s.revoked_at ? 'REVOKED' : 'ACTIVE'} /></td>
                        <td className="py-2">
                          {!s.revoked_at && s.id !== data.currentSessionId && (
                            <button type="button" onClick={() => revokeSession(s.id)} className="text-rose-600 font-semibold hover:underline">{t('revokeSession')}</button>
                          )}
                        </td>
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
