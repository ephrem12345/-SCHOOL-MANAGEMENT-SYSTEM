'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { PortalShell } from '@/components/PortalShell';
import { ErrorState, LoadingState, StatusBadge } from '@/components/StateViews';
import { AdminLanguageConsole } from '@/components/AdminLanguageConsole';
import { usePortal } from '@/components/PortalContext';
import { ApiError, apiFetch } from '@/lib/api';
import { type LanguageCode, useTranslation } from '@/lib/i18n';

export default function SettingsPage() {
  const { language, setLanguage, availableLanguages, calendarMode, setCalendarMode, hasPermission, requestStepUp } = usePortal();
  const { t } = useTranslation('common');
  const canSystemManage = hasPermission('portal.system_admin.view');

  const [loading, setLoading] = useState(canSystemManage);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [settings, setSettings] = useState<Array<{ id: string; setting_key: string; setting_value: string; category: string }>>([]);
  const [scales, setScales] = useState<Array<{ id: string; letter_grade: string; min_score: string; max_score: string; grade_point: string; description: string }>>([]);
  const [editKey, setEditKey] = useState('');
  const [editVal, setEditVal] = useState('');

  const loadSystemSettings = useCallback(async () => {
    if (!canSystemManage) return;
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<{ settings: typeof settings; gradeScales: typeof scales }>('/system/overview');
      setSettings(res.settings);
      setScales(res.gradeScales);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [canSystemManage, t]);

  useEffect(() => {
    void loadSystemSettings();
  }, [loadSystemSettings]);

  const handleSettingUpdate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editKey) return;
    const exec = async () => {
      try {
        await apiFetch('/system/settings', {
          method: 'PATCH',
          body: JSON.stringify({ settingKey: editKey, settingValue: editVal, category: 'GENERAL' }),
        });
        setNotice(`${editKey} — ${t('updatedSuccess')}`);
        setEditKey('');
        setEditVal('');
        await loadSystemSettings();
      } catch (err) {
        if (err instanceof ApiError && err.status === 428) {
          requestStepUp(exec);
        } else {
          setError(err instanceof ApiError ? err.message : t('loadFailed'));
        }
      }
    };
    void exec();
  };

  return (
    <PortalShell>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('settingsTitle')}</h1>
          <p className="text-xs text-slate-500 mt-1">{t('settingsSubtitle')}</p>
        </div>

        <div className="executive-card p-6 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 mb-1.5">{t('preferredLanguage')}</label>
            <select value={language} onChange={(e) => void setLanguage(e.target.value as LanguageCode)} className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm">
              {availableLanguages.map((l) => <option key={l.code} value={l.code}>{l.nativeName} ({l.label})</option>)}
            </select>
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1.5">{t('calendarMode')}</label>
            <select value={calendarMode} onChange={(e) => setCalendarMode(e.target.value as 'ETHIOPIAN' | 'GREGORIAN')} className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm">
              <option value="ETHIOPIAN">{t('ethiopianCal')}</option>
              <option value="GREGORIAN">{t('gregorianCal')}</option>
            </select>
          </div>
        </div>

        {canSystemManage && (
          <>
            <AdminLanguageConsole />
            {loading && <LoadingState />}
            {!loading && error && <ErrorState message={error} onRetry={loadSystemSettings} />}
            {notice && <p className="text-xs bg-emerald-50 text-emerald-800 px-4 py-2 rounded-xl">{notice}</p>}
            {!loading && !error && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="executive-card p-6 space-y-4">
                  <h2 className="text-base font-bold text-slate-900">{t('settingsTitle')}</h2>
                  <form onSubmit={handleSettingUpdate} className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                    <select value={editKey} onChange={(e) => {
                      setEditKey(e.target.value);
                      const found = settings.find((s) => s.setting_key === e.target.value);
                      setEditVal(found?.setting_value || '');
                    }} className="rounded-lg border border-slate-200 px-2.5 py-2">
                      <option value="">{t('selectOption')}</option>
                      {settings.map((s) => <option key={s.id} value={s.setting_key}>{s.setting_key}</option>)}
                    </select>
                    <input type="text" value={editVal} onChange={(e) => setEditVal(e.target.value)} placeholder={t('valueLabel')} className="rounded-lg border border-slate-200 px-2.5 py-2" />
                    <button type="submit" disabled={!editKey} className="rounded-lg bg-indigo-600 text-white font-semibold px-3 py-2 disabled:opacity-50">{t('save')}</button>
                  </form>
                  <div className="space-y-2 text-xs">
                    {settings.map((s) => (
                      <div key={s.id} className="flex items-center justify-between border-b border-slate-100 pb-2">
                        <div>
                          <div className="font-mono font-semibold text-slate-800">{s.setting_key}</div>
                          <StatusBadge status={s.category} />
                        </div>
                        <span className="font-medium text-indigo-700">{s.setting_value}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="executive-card p-6 space-y-3">
                  <h2 className="text-base font-bold text-slate-900">{t('academic:letterGrade')}</h2>
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-100 text-slate-500">
                        <th className="py-2 pr-3">{t('academic:letterGrade')}</th>
                        <th className="py-2 pr-3">%</th>
                        <th className="py-2 pr-3">{t('academic:gpa')}</th>
                        <th className="py-2">{t('description')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {scales.map((sc) => (
                        <tr key={sc.id}>
                          <td className="py-1.5 pr-3 font-bold text-indigo-700">{sc.letter_grade}</td>
                          <td className="py-1.5 pr-3">{sc.min_score} – {sc.max_score}</td>
                          <td className="py-1.5 pr-3">{sc.grade_point}</td>
                          <td className="py-1.5 text-slate-600">{sc.description}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </PortalShell>
  );
}
