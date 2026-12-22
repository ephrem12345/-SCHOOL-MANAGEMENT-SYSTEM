'use client';

/**
 * Notification Centre — /notifications
 *
 * Available to ALL authenticated users via the bell icon in PortalShell.
 * Fetches the user's own in-app notifications from GET /notifications/my.
 * Supports per-item mark-read and bulk mark-all-read.
 * Updates the shell badge count after every read action.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Bell, CheckCheck, CheckCircle2 } from 'lucide-react';
import { PortalShell } from '@/components/PortalShell';
import { EmptyState, ErrorState, LoadingState } from '@/components/StateViews';
import { usePortal } from '@/components/PortalContext';
import { ApiError, apiFetch } from '@/lib/api';
import { formatSchoolDate } from '@/lib/ethiopianCalendar';
import { useTranslation } from '@/lib/i18n';

interface NotificationItem {
  id: string;
  subject: string;
  body: string;
  template_key: string;
  status: string;
  read_at: string | null;
  created_at: string;
}

export default function NotificationCentrePage() {
  const { calendarMode, language, setBadgeCounts } = usePortal();
  const { t } = useTranslation('operations');
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<{ notifications: NotificationItem[]; unreadCount: number }>(
        '/notifications/my'
      );
      setItems(res.notifications);
      setUnreadCount(res.unreadCount);
      // Update the shell badge
      setBadgeCounts(0, res.unreadCount);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [t, setBadgeCounts]);

  useEffect(() => {
    load();
  }, [load]);

  const markOne = async (id: string) => {
    try {
      await apiFetch(`/notifications/${id}/read`, { method: 'POST' });
      setItems((prev) =>
        prev.map((n) => (n.id === id ? { ...n, read_at: new Date().toISOString() } : n))
      );
      const newUnread = Math.max(0, unreadCount - 1);
      setUnreadCount(newUnread);
      setBadgeCounts(0, newUnread);
    } catch {
      // non-critical — silent
    }
  };

  const markAll = async () => {
    try {
      await apiFetch('/notifications/read-all', { method: 'POST' });
      const now = new Date().toISOString();
      setItems((prev) => prev.map((n) => ({ ...n, read_at: n.read_at ?? now })));
      setUnreadCount(0);
      setBadgeCounts(0, 0);
      setNotice(t('notifMarkAllRead'));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    }
  };

  return (
    <PortalShell>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
              <Bell className="w-5 h-5 text-indigo-600" />
              {t('notifCentreTitle')}
              {unreadCount > 0 && (
                <span className="ml-2 inline-flex items-center justify-center rounded-full bg-red-500 text-white text-[11px] font-bold px-2 py-0.5">
                  {unreadCount}
                </span>
              )}
            </h1>
            <p className="text-xs text-slate-500 mt-1">{t('notifCentreSubtitle')}</p>
          </div>
          {unreadCount > 0 && (
            <button
              type="button"
              onClick={markAll}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-700 text-xs font-semibold hover:bg-indigo-100"
            >
              <CheckCheck className="w-4 h-4" />
              {t('notifMarkAllRead')}
            </button>
          )}
        </div>

        {notice && (
          <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-xs text-emerald-800 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{notice}</span>
          </div>
        )}
        {error && <ErrorState message={error} onRetry={load} />}
        {loading && <LoadingState />}

        {!loading && !error && items.length === 0 && (
          <EmptyState message={t('notifNoItems')} />
        )}

        {!loading && items.length > 0 && (
          <div className="space-y-3">
            {items.map((n) => (
              <div
                key={n.id}
                className={`executive-card p-5 flex items-start justify-between gap-4 transition ${
                  n.read_at ? 'opacity-70' : 'border-l-4 border-indigo-500'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    {!n.read_at && (
                      <span className="inline-block w-2 h-2 rounded-full bg-indigo-500 shrink-0" />
                    )}
                    <span className="text-sm font-bold text-slate-900 truncate">{n.subject}</span>
                  </div>
                  <p className="text-xs text-slate-600 mt-1 leading-relaxed">{n.body}</p>
                  <span className="text-[11px] text-slate-400 mt-1 block">
                    {formatSchoolDate(n.created_at, calendarMode, language)}
                  </span>
                </div>
                {!n.read_at && (
                  <button
                    type="button"
                    onClick={() => markOne(n.id)}
                    className="shrink-0 text-xs text-indigo-600 font-semibold hover:underline"
                    aria-label={t('inboxMarkRead')}
                  >
                    <CheckCircle2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </PortalShell>
  );
}
