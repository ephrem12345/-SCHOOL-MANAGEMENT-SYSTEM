'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { PortalShell } from '@/components/PortalShell';
import { ErrorState, LoadingState, StatusBadge } from '@/components/StateViews';
import { usePortal } from '@/components/PortalContext';
import { ApiError, apiFetch } from '@/lib/api';
import { useTranslation } from '@/lib/i18n';

interface IctData {
  assets: Array<{ id: string; asset_tag: string; room_name: string; device_type: string; status: string; specs: string }>;
  tickets: Array<{ id: string; ticket_code: string; requester_name: string; title: string; priority: string; status: string; resolution: string | null }>;
}

export default function IctPortalPage() {
  const { hasPermission } = usePortal();
  const { t } = useTranslation('operations');
  const canManage = hasPermission('ict.manage');
  const [data, setData] = useState<IctData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [title, setTitle] = useState('');
  const [priority, setPriority] = useState<'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT'>('MEDIUM');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setData(await apiFetch<IctData>('/ict/overview'));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load ICT portal.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const createTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice('');
    try {
      await apiFetch('/ict/tickets', { method: 'POST', body: JSON.stringify({ title, priority }) });
      setTitle('');
      setNotice('ICT support ticket logged.');
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Ticket submission failed.');
    }
  };

  const resolveTicket = async (id: string) => {
    try {
      await apiFetch(`/ict/tickets/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'RESOLVED', resolution: 'Resolved and hardware verified by ICT coordinator.' }),
      });
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Resolution update failed.');
    }
  };

  return (
    <PortalShell>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('navigation:portal.ict')}</h1>
          <p className="text-xs text-slate-500 mt-1">{t('ictWorkstationsTitle')}</p>
        </div>

        {loading && <LoadingState />}
        {!loading && error && <ErrorState message={error} onRetry={load} />}
        {notice && <p className="text-xs bg-emerald-50 text-emerald-800 px-4 py-2 rounded-xl">{notice}</p>}

        {!loading && data && (
          <div className="space-y-6">
            <form onSubmit={createTicket} className="executive-card p-6 flex flex-wrap gap-3 items-center text-xs">
              <input type="text" required value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t('common:title')} className="flex-1 min-w-[220px] rounded-xl border border-slate-200 px-3 py-2 text-sm" />
              <select value={priority} onChange={(e) => setPriority(e.target.value as typeof priority)} className="rounded-xl border border-slate-200 px-3 py-2 text-sm">
                <option value="LOW">LOW</option>
                <option value="MEDIUM">MEDIUM</option>
                <option value="HIGH">HIGH</option>
                <option value="URGENT">URGENT</option>
              </select>
              <button type="submit" className="rounded-xl bg-indigo-600 text-white px-4 py-2 font-semibold hover:bg-indigo-700">{t('common:submit')}</button>
            </form>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="executive-card p-6 overflow-x-auto text-xs">
                <h2 className="text-base font-bold text-slate-900 mb-3">{t('ictWorkstationsTitle')}</h2>
                <table className="w-full text-left">
                  <thead>
                    <tr className="border-b border-slate-100 text-slate-500">
                      <th className="py-2 pr-3">ID</th>
                      <th className="py-2 pr-3">{t('common:category')}</th>
                      <th className="py-2">{t('common:status')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.assets.map((a) => (
                      <tr key={a.id}>
                        <td className="py-2 pr-3 font-mono text-indigo-600">{a.asset_tag}</td>
                        <td className="py-2 pr-3"><strong>{a.room_name}</strong> — {a.device_type}</td>
                        <td className="py-2"><StatusBadge status={a.status} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="executive-card p-6 space-y-2.5 text-xs">
                <h2 className="text-base font-bold text-slate-900">ICT Helpdesk Queue ({data.tickets.length})</h2>
                {data.tickets.map((tk) => (
                  <div key={tk.id} className="rounded-xl bg-slate-50 border border-slate-100 p-3 flex flex-wrap justify-between items-center gap-2">
                    <div>
                      <div className="font-mono font-bold text-indigo-600">{tk.ticket_code} • {tk.priority}</div>
                      <div className="font-semibold text-slate-900">{tk.title}</div>
                      <div className="text-slate-500">Requester: {tk.requester_name}</div>
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusBadge status={tk.status} />
                      {canManage && tk.status !== 'RESOLVED' && tk.status !== 'CLOSED' && (
                        <button type="button" onClick={() => resolveTicket(tk.id)} className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-semibold">Resolve</button>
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
