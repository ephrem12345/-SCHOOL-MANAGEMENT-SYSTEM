'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { PortalShell } from '@/components/PortalShell';
import { ErrorState, LoadingState, StatusBadge } from '@/components/StateViews';
import { usePortal } from '@/components/PortalContext';
import { ApiError, apiFetch } from '@/lib/api';
import { useTranslation } from '@/lib/i18n';

interface TransportData {
  vehicles: Array<{ id: string; plate_number: string; model: string; capacity: number; driver_name: string; driver_phone: string; inspection_expires_at: string; status: string }>;
  routes: Array<{ id: string; route_code: string; route_name: string; stops_json: string[]; departure_time: string; plate_number: string | null; capacity: number | null; assigned_count: number }>;
  assignments: Array<{ id: string; route_code: string; rider_type: string; student_name: string | null; staff_name: string | null; stop_name: string; status: string }>;
}

export default function TransportPortalPage() {
  const { hasPermission } = usePortal();
  const { t } = useTranslation('operations');
  const canManage = hasPermission('transport.manage');
  const [data, setData] = useState<TransportData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [plateNumber, setPlateNumber] = useState('');
  const [model, setModel] = useState('');
  const [capacity, setCapacity] = useState(40);
  const [driverName, setDriverName] = useState('');
  const [driverPhone, setDriverPhone] = useState('+251-918-');
  const [inspectionExpiresAt, setInspectionExpiresAt] = useState('2027-08-30');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setData(await apiFetch<TransportData>('/transport/overview'));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load transport portal.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const addVehicle = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice('');
    try {
      await apiFetch('/transport/vehicles', {
        method: 'POST',
        body: JSON.stringify({ plateNumber, model, capacity: Number(capacity), driverName, driverPhone, inspectionExpiresAt }),
      });
      setPlateNumber('');
      setModel('');
      setDriverName('');
      setNotice('Vehicle registered in fleet inventory.');
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to register vehicle.');
    }
  };

  return (
    <PortalShell>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('navigation:portal.transport')}</h1>
          <p className="text-xs text-slate-500 mt-1">{t('transportRoutesTitle')}</p>
        </div>

        {loading && <LoadingState />}
        {!loading && error && <ErrorState message={error} onRetry={load} />}
        {notice && <p className="text-xs bg-emerald-50 text-emerald-800 px-4 py-2 rounded-xl">{notice}</p>}

        {!loading && data && (
          <div className="space-y-6">
            {canManage && (
              <form onSubmit={addVehicle} className="executive-card p-6 space-y-3 text-xs">
                <h2 className="text-base font-bold text-slate-900">{t('common:create')} — {t('transportRoutesTitle')}</h2>
                <div className="grid grid-cols-1 md:grid-cols-6 gap-2.5">
                  <input type="text" required value={plateNumber} onChange={(e) => setPlateNumber(e.target.value)} placeholder="Plate No." className="rounded-xl border border-slate-200 px-3 py-2" />
                  <input type="text" required value={model} onChange={(e) => setModel(e.target.value)} placeholder={t('common:category')} className="rounded-xl border border-slate-200 px-3 py-2" />
                  <input type="number" min={4} max={90} value={capacity} onChange={(e) => setCapacity(Number(e.target.value))} placeholder="Seats" className="rounded-xl border border-slate-200 px-3 py-2" />
                  <input type="text" required value={driverName} onChange={(e) => setDriverName(e.target.value)} placeholder={t('academic:fullName')} className="rounded-xl border border-slate-200 px-3 py-2" />
                  <input type="text" required value={driverPhone} onChange={(e) => setDriverPhone(e.target.value)} placeholder={t('common:phone')} className="rounded-xl border border-slate-200 px-3 py-2" />
                  <div className="flex gap-2">
                    <input type="date" value={inspectionExpiresAt} onChange={(e) => setInspectionExpiresAt(e.target.value)} className="flex-1 rounded-xl border border-slate-200 px-2 py-2" />
                    <button type="submit" className="rounded-xl bg-indigo-600 text-white font-semibold px-3 py-2 hover:bg-indigo-700">{t('common:create')}</button>
                  </div>
                </div>
              </form>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 text-xs">
              <div className="executive-card p-6 space-y-3">
                <h2 className="text-base font-bold text-slate-900">{t('transportRoutesTitle')} ({data.vehicles.length})</h2>
                {data.vehicles.map((v) => (
                  <div key={v.id} className="rounded-xl bg-slate-50 border border-slate-100 p-3 flex justify-between items-center">
                    <div>
                      <div className="font-mono font-bold text-indigo-700">{v.plate_number} — {v.model}</div>
                      <div className="text-slate-600">Driver: {v.driver_name} ({v.driver_phone}) • Seats: {v.capacity} • Insp exp: {v.inspection_expires_at.slice(0, 10)}</div>
                    </div>
                    <StatusBadge status={v.status} />
                  </div>
                ))}
              </div>

              <div className="executive-card p-6 space-y-3">
                <h2 className="text-base font-bold text-slate-900">Routes & Stoppages</h2>
                {data.routes.map((r) => (
                  <div key={r.id} className="rounded-xl bg-slate-50 border border-slate-100 p-3 space-y-1">
                    <div className="flex justify-between font-bold">
                      <span className="text-indigo-700">{r.route_code}: {r.route_name}</span>
                      <span>{r.assigned_count} / {r.capacity ?? '—'} riders</span>
                    </div>
                    <div className="text-slate-500">Departure: {r.departure_time} • Vehicle: {r.plate_number || 'Unassigned'}</div>
                    <div className="text-[11px] text-slate-600">Stops: {(r.stops_json || []).join(' → ')}</div>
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
