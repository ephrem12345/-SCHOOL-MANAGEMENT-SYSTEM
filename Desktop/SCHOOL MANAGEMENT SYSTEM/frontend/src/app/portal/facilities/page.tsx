'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { PortalShell } from '@/components/PortalShell';
import { ErrorState, LoadingState, StatusBadge } from '@/components/StateViews';
import { usePortal } from '@/components/PortalContext';
import { ApiError, apiFetch } from '@/lib/api';
import { useTranslation } from '@/lib/i18n';

interface FacilitiesData {
  visitors: Array<{ id: string; visitor_name: string; id_reference: string; purpose: string; host_name: string; badge_number: string; checked_in_at: string; checked_out_at: string | null }>;
  maintenanceTickets: Array<{ id: string; ticket_code: string; building_area: string; issue_summary: string; priority: string; estimated_cost_etb: string; status: string }>;
}

export default function FacilitiesPortalPage() {
  const { hasPermission } = usePortal();
  const { t } = useTranslation('operations');
  const canManage = hasPermission('facilities.manage');
  const [data, setData] = useState<FacilitiesData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [visitorName, setVisitorName] = useState('');
  const [idReference, setIdReference] = useState('');
  const [purpose, setPurpose] = useState('');
  const [hostName, setHostName] = useState('');
  const [badgeNumber, setBadgeNumber] = useState('VIS-101');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setData(await apiFetch<FacilitiesData>('/facilities/overview'));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load Facilities & Security portal.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const checkInVisitor = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice('');
    try {
      await apiFetch('/facilities/visitors/check-in', {
        method: 'POST',
        body: JSON.stringify({ visitorName, idReference, purpose, hostName, badgeNumber }),
      });
      setVisitorName('');
      setIdReference('');
      setPurpose('');
      setHostName('');
      setNotice('Gate visitor checked in and badge issued.');
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Visitor check-in failed.');
    }
  };

  const checkOutVisitor = async (id: string) => {
    try {
      await apiFetch(`/facilities/visitors/${id}/check-out`, { method: 'POST' });
      setNotice('Visitor checked out cleanly.');
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Visitor check-out failed.');
    }
  };

  return (
    <PortalShell>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('navigation:portal.facilities')}</h1>
          <p className="text-xs text-slate-500 mt-1">{t('facilitiesVisitorTitle')}</p>
        </div>

        {loading && <LoadingState />}
        {!loading && error && <ErrorState message={error} onRetry={load} />}
        {notice && <p className="text-xs bg-emerald-50 text-emerald-800 px-4 py-2 rounded-xl">{notice}</p>}

        {!loading && data && (
          <div className="space-y-6">
            {canManage && (
              <form onSubmit={checkInVisitor} className="executive-card p-6 space-y-3 text-xs">
                <h2 className="text-base font-bold text-slate-900">{t('facilitiesVisitorTitle')}</h2>
                <div className="grid grid-cols-1 md:grid-cols-5 gap-2.5">
                  <input type="text" required value={visitorName} onChange={(e) => setVisitorName(e.target.value)} placeholder={t('academic:fullName')} className="rounded-xl border border-slate-200 px-3 py-2" />
                  <input type="text" value={idReference} onChange={(e) => setIdReference(e.target.value)} placeholder="ID Ref" className="rounded-xl border border-slate-200 px-3 py-2" />
                  <input type="text" required value={purpose} onChange={(e) => setPurpose(e.target.value)} placeholder={t('common:description')} className="rounded-xl border border-slate-200 px-3 py-2" />
                  <input type="text" required value={hostName} onChange={(e) => setHostName(e.target.value)} placeholder={t('common:departmentLabel')} className="rounded-xl border border-slate-200 px-3 py-2" />
                  <div className="flex gap-2">
                    <input type="text" required value={badgeNumber} onChange={(e) => setBadgeNumber(e.target.value)} placeholder="VIS" className="w-24 rounded-xl border border-slate-200 px-2.5 py-2" />
                    <button type="submit" className="flex-1 rounded-xl bg-indigo-600 text-white font-semibold px-3 py-2 hover:bg-indigo-700">{t('common:submit')}</button>
                  </div>
                </div>
              </form>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 text-xs">
              <div className="executive-card p-6 space-y-2.5">
                <h2 className="text-base font-bold text-slate-900">Gate Visitor Log</h2>
                {data.visitors.map((v) => (
                  <div key={v.id} className="rounded-xl bg-slate-50 border border-slate-100 p-3 flex flex-wrap justify-between items-center gap-2">
                    <div>
                      <div className="font-bold text-slate-900">{v.visitor_name} • Badge {v.badge_number}</div>
                      <div className="text-slate-500">{v.purpose} (Host: {v.host_name})</div>
                    </div>
                    {v.checked_out_at ? (
                      <StatusBadge status="CHECKED_OUT" />
                    ) : canManage ? (
                      <button type="button" onClick={() => checkOutVisitor(v.id)} className="px-3 py-1 rounded-lg bg-indigo-600 text-white font-semibold">Check Out</button>
                    ) : (
                      <StatusBadge status="ON_CAMPUS" />
                    )}
                  </div>
                ))}
              </div>

              <div className="executive-card p-6 space-y-2.5">
                <h2 className="text-base font-bold text-slate-900">Campus Maintenance Tickets</h2>
                {data.maintenanceTickets.map((m) => (
                  <div key={m.id} className="rounded-xl bg-slate-50 border border-slate-100 p-3 flex justify-between items-center">
                    <div>
                      <div className="font-mono font-bold text-indigo-600">{m.ticket_code} — {m.building_area}</div>
                      <div className="text-slate-700">{m.issue_summary} ({Number(m.estimated_cost_etb).toLocaleString()} ETB)</div>
                    </div>
                    <StatusBadge status={m.status} />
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
