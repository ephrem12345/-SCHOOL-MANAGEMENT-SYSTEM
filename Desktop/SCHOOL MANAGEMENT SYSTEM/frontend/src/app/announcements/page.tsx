'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Megaphone } from 'lucide-react';
import { PortalShell } from '@/components/PortalShell';
import { ErrorState, LoadingState, StatusBadge } from '@/components/StateViews';
import { usePortal } from '@/components/PortalContext';
import { ApiError, apiFetch } from '@/lib/api';
import { useTranslation } from '@/lib/i18n';
import { formatSchoolDate } from '@/lib/ethiopianCalendar';

interface AnnouncementRow {
  id: string;
  title: string;
  body: string;
  audience: string;
  priority: string;
  status: string;
  published_at: string | null;
  created_at: string;
}

export default function AnnouncementsPage() {
  const { language, calendarMode, hasPermission } = usePortal();
  const [items, setItems] = useState<AnnouncementRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [audience, setAudience] = useState('ALL_SCHOOL');
  const [priority, setPriority] = useState('NORMAL');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<{ announcements: AnnouncementRow[] }>('/director/announcements');
      setItems(res.announcements);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load announcements.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const { t } = useTranslation('academic');
  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch('/director/announcements', {
        method: 'POST',
        body: JSON.stringify({ title, body, audience, priority, publishNow: true }),
      });
      setTitle('');
      setBody('');
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to publish announcement.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <PortalShell>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('operations:announcementsTitle')}</h1>
          <p className="text-xs text-slate-500 mt-1">
            {t('operations:publishAnnouncement')}
          </p>
        </div>

        {(hasPermission('announcements.create') || hasPermission('announcements.publish')) && (
          <form onSubmit={handlePublish} className="executive-card p-6 space-y-4">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <Megaphone className="w-4 h-4 text-indigo-600" />
              <span>{t('operations:publishAnnouncement')}</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <input
                type="text"
                required
                minLength={4}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={t('common:title')}
                className="md:col-span-1 rounded-xl border border-slate-200 px-3.5 py-2 text-sm outline-none focus:border-indigo-500"
              />
              <select
                value={audience}
                onChange={(e) => setAudience(e.target.value)}
                className="rounded-xl border border-slate-200 px-3 py-2 text-sm"
              >
                <option value="ALL_SCHOOL">{t('common:all')}</option>
                <option value="STAFF">{t('academic:totalStaff')}</option>
                <option value="TEACHERS">{t('navigation:nav.teachers')}</option>
                <option value="PARENTS">{t('navigation:nav.parents')}</option>
                <option value="STUDENTS">{t('navigation:nav.students')}</option>
                <option value="LEADERSHIP">{t('navigation:groupExecutive')}</option>
              </select>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
                className="rounded-xl border border-slate-200 px-3 py-2 text-sm"
              >
                <option value="NORMAL">{t('common:priority')}: Normal</option>
                <option value="HIGH">{t('common:priority')}: High</option>
                <option value="URGENT">{t('common:priority')}: Urgent</option>
              </select>
            </div>
            <textarea
              rows={3}
              required
              minLength={10}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder={t('common:description')}
              className="w-full rounded-xl border border-slate-200 p-3 text-sm outline-none focus:border-indigo-500"
            />
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 disabled:opacity-50"
            >
              {saving ? t('common:submitting') : t('operations:publishAnnouncement')}
            </button>
          </form>
        )}

        {loading && <LoadingState />}
        {!loading && error && <ErrorState message={error} onRetry={load} />}
        {!loading && (
          <div className="space-y-3">
            {items.map((a) => (
              <div key={a.id} className="executive-card p-5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-base font-bold text-slate-900">{a.title}</h3>
                  <div className="flex items-center gap-2">
                    <StatusBadge status={a.priority} />
                    <StatusBadge status={a.status} />
                  </div>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">{a.body}</p>
                <div className="text-[11px] text-slate-400">
                  Audience: {a.audience} • {formatSchoolDate(a.published_at || a.created_at, calendarMode, language)}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </PortalShell>
  );
}
