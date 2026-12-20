'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { PortalShell } from '@/components/PortalShell';
import { ErrorState, LoadingState, StatusBadge } from '@/components/StateViews';
import { usePortal } from '@/components/PortalContext';
import { ApiError, apiFetch } from '@/lib/api';
import { useTranslation } from '@/lib/i18n';

interface LabData {
  equipment: Array<{ id: string; lab_name: string; asset_code: string; item_name: string; item_type: string; quantity: number; min_threshold: number; expiry_date: string | null; hazard_class: string; status: string }>;
  bookings: Array<{ id: string; lab_name: string; section_name: string; teacher_name: string; booking_date: string; period_number: number; topic: string; status: string }>;
  incidents: Array<{ id: string; lab_name: string; severity: string; description: string; action_taken: string }>;
  sections: Array<{ id: string; name: string }>;
  teachers: Array<{ id: string; full_name: string }>;
}

export default function LaboratoryPortalPage() {
  const { hasPermission } = usePortal();
  const { t } = useTranslation('operations');
  const canManage = hasPermission('laboratory.manage');
  const [data, setData] = useState<LabData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [labName, setLabName] = useState<'PHYSICS_LAB' | 'CHEMISTRY_LAB' | 'BIOLOGY_LAB'>('PHYSICS_LAB');
  const [sectionId, setSectionId] = useState('');
  const [teacherId, setTeacherId] = useState('');
  const [bookingDate, setBookingDate] = useState(new Date().toISOString().slice(0, 10));
  const [periodNumber, setPeriodNumber] = useState(2);
  const [topic, setTopic] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<LabData>('/laboratory/overview');
      setData(res);
      if (res.sections[0] && !sectionId) setSectionId(res.sections[0].id);
      if (res.teachers[0] && !teacherId) setTeacherId(res.teachers[0].id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load laboratory portal.');
    } finally {
      setLoading(false);
    }
  }, [sectionId, teacherId]);

  useEffect(() => {
    load();
  }, [load]);

  const bookLab = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice('');
    setError('');
    try {
      await apiFetch('/laboratory/bookings', {
        method: 'POST',
        body: JSON.stringify({ labName, sectionId, teacherId, bookingDate, periodNumber: Number(periodNumber), topic }),
      });
      setTopic('');
      setNotice('Practical laboratory session scheduled cleanly.');
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Lab booking failed or overlapped.');
    }
  };

  return (
    <PortalShell>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('navigation:portal.laboratory')}</h1>
          <p className="text-xs text-slate-500 mt-1">{t('labEquipmentTitle')} • {t('labBookingsTitle')}</p>
        </div>

        {loading && <LoadingState />}
        {!loading && error && <ErrorState message={error} onRetry={load} />}
        {notice && <p className="text-xs bg-emerald-50 text-emerald-800 px-4 py-2 rounded-xl">{notice}</p>}

        {!loading && data && (
          <div className="space-y-6">
            {canManage && (
              <form onSubmit={bookLab} className="executive-card p-6 space-y-3 text-xs">
                <h2 className="text-base font-bold text-slate-900">{t('bookLabSlot')}</h2>
                <div className="grid grid-cols-1 md:grid-cols-6 gap-2.5">
                  <select value={labName} onChange={(e) => setLabName(e.target.value as typeof labName)} className="rounded-xl border border-slate-200 px-3 py-2">
                    <option value="PHYSICS_LAB">Physics Lab</option>
                    <option value="CHEMISTRY_LAB">Chemistry Lab</option>
                    <option value="BIOLOGY_LAB">Biology Lab</option>
                  </select>
                  <select value={sectionId} onChange={(e) => setSectionId(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2">
                    {data.sections.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                  <select value={teacherId} onChange={(e) => setTeacherId(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2">
                    {data.teachers.map((tc) => <option key={tc.id} value={tc.id}>{tc.full_name}</option>)}
                  </select>
                  <input type="date" value={bookingDate} onChange={(e) => setBookingDate(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2" />
                  <input type="number" min={1} max={8} value={periodNumber} onChange={(e) => setPeriodNumber(Number(e.target.value))} className="rounded-xl border border-slate-200 px-3 py-2" title="Period 1-8" />
                  <button type="submit" className="rounded-xl bg-indigo-600 text-white font-semibold px-3 py-2 hover:bg-indigo-700">{t('bookLabSlot')}</button>
                </div>
                <input type="text" required value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="Experiment / practical lesson topic..." className="w-full rounded-xl border border-slate-200 px-3 py-2" />
              </form>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="executive-card p-6 overflow-x-auto text-xs">
                <h2 className="text-base font-bold text-slate-900 mb-3">Lab Equipment & Reagents</h2>
                <table className="w-full text-left">
                  <thead>
                    <tr className="border-b border-slate-100 text-slate-500">
                      <th className="py-2 pr-3">Lab / Code</th>
                      <th className="py-2 pr-3">Item</th>
                      <th className="py-2 pr-3">Qty</th>
                      <th className="py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.equipment.map((eq) => (
                      <tr key={eq.id}>
                        <td className="py-2 pr-3 font-mono text-indigo-600">{eq.asset_code}</td>
                        <td className="py-2 pr-3 font-semibold">{eq.item_name}</td>
                        <td className="py-2 pr-3">{eq.quantity}</td>
                        <td className="py-2"><StatusBadge status={eq.status} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="executive-card p-6 space-y-2.5 text-xs">
                <h2 className="text-base font-bold text-slate-900">Practical Schedule & Safety Incidents</h2>
                {data.bookings.map((b) => (
                  <div key={b.id} className="rounded-xl bg-slate-50 border border-slate-100 p-3 flex justify-between items-center">
                    <span><strong>{b.lab_name}</strong> • {b.section_name} • {b.booking_date.slice(0, 10)} (P{b.period_number}) — {b.topic}</span>
                    <StatusBadge status={b.status} />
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
