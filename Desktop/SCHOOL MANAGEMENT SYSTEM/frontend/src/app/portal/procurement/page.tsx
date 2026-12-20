'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { PortalShell } from '@/components/PortalShell';
import { ErrorState, LoadingState, StatusBadge } from '@/components/StateViews';
import { usePortal } from '@/components/PortalContext';
import { ApiError, apiFetch } from '@/lib/api';
import { formatEtbCurrency } from '@/lib/ethiopianCalendar';
import { useTranslation } from '@/lib/i18n';

interface ProcurementData {
  vendors: Array<{ id: string; vendor_code: string; name: string; category: string; tin_number: string; phone: string; status: string }>;
  inventoryItems: Array<{ id: string; item_code: string; name: string; category: string; unit: string; quantity_on_hand: number; reorder_level: number; unit_cost_etb: string; location: string }>;
  storeTransactions: Array<{ id: string; reference_code: string; item_name: string; tx_type: string; quantity: number; department_name: string | null; performed_by_name: string }>;
  procurementRequests: Array<{ id: string; item_summary: string; vendor_name: string; department_name: string; estimated_cost_etb: string; status: string }>;
  departments: Array<{ id: string; name: string }>;
}

export default function ProcurementPortalPage() {
  const { hasPermission, language } = usePortal();
  const { t } = useTranslation('operations');
  const canManage = hasPermission('procurement.manage');
  const [data, setData] = useState<ProcurementData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [itemId, setItemId] = useState('');
  const [txType, setTxType] = useState<'RECEIVE' | 'ISSUE'>('ISSUE');
  const [qty, setQty] = useState('1');
  const [deptId, setDeptId] = useState('');
  const [notes, setNotes] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<ProcurementData>('/procurement/overview');
      setData(res);
      if (res.inventoryItems[0] && !itemId) setItemId(res.inventoryItems[0].id);
      if (res.departments[0] && !deptId) setDeptId(res.departments[0].id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load procurement & store portal.');
    } finally {
      setLoading(false);
    }
  }, [itemId, deptId]);

  useEffect(() => {
    load();
  }, [load]);

  const recordStoreTx = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice('');
    setError('');
    try {
      await apiFetch('/procurement/store-transactions', {
        method: 'POST',
        body: JSON.stringify({
          itemId,
          txType,
          quantity: Number(qty),
          departmentId: deptId || null,
          notes,
        }),
      });
      setNotes('');
      setNotice('Store stock ledger updated atomically.');
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Store transaction failed.');
    }
  };

  return (
    <PortalShell>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('navigation:portal.procurement')}</h1>
          <p className="text-xs text-slate-500 mt-1">Approved Ethiopian vendors, inventory control with stock-underflow protection, and purchase requisitions.</p>
        </div>

        {loading && <LoadingState />}
        {!loading && error && <ErrorState message={error} onRetry={load} />}
        {notice && <p className="text-xs bg-emerald-50 text-emerald-800 px-4 py-2 rounded-xl">{notice}</p>}

        {!loading && data && (
          <div className="space-y-6">
            {canManage && (
              <form onSubmit={recordStoreTx} className="executive-card p-6 space-y-3 text-xs">
                <h2 className="text-base font-bold text-slate-900">{t('storeTransaction')}</h2>
                <div className="grid grid-cols-1 md:grid-cols-5 gap-2.5">
                  <select value={itemId} onChange={(e) => setItemId(e.target.value)} className="md:col-span-2 rounded-xl border border-slate-200 px-3 py-2">
                    {data.inventoryItems.map((i) => <option key={i.id} value={i.id}>{i.item_code} — {i.name} (Stock: {i.quantity_on_hand})</option>)}
                  </select>
                  <select value={txType} onChange={(e) => setTxType(e.target.value as 'RECEIVE' | 'ISSUE')} className="rounded-xl border border-slate-200 px-3 py-2">
                    <option value="ISSUE">Issue Out</option>
                    <option value="RECEIVE">Receive In</option>
                  </select>
                  <input type="number" min={1} required value={qty} onChange={(e) => setQty(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2" />
                  <select value={deptId} onChange={(e) => setDeptId(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2">
                    {data.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                  </select>
                </div>
                <div className="flex gap-2">
                  <input type="text" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={t('procVoucherPlaceholder')} className="flex-1 rounded-xl border border-slate-200 px-3 py-2" />
                  <button type="submit" className="rounded-xl bg-indigo-600 text-white px-4 py-2 font-semibold hover:bg-indigo-700">{t('procPostStock')}</button>
                </div>
              </form>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="executive-card p-6 overflow-x-auto text-xs">
                <h2 className="text-base font-bold text-slate-900 mb-3">{t('inventoryStock')}</h2>
                <table className="w-full text-left">
                  <thead>
                    <tr className="border-b border-slate-100 text-slate-500">
                      <th className="py-2 pr-3">{t('procItemCodeCol')}</th>
                      <th className="py-2 pr-3">{t('procItemCol')}</th>
                      <th className="py-2 pr-3">{t('procOnHandCol')}</th>
                      <th className="py-2">{t('common:status')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.inventoryItems.map((it) => (
                      <tr key={it.id}>
                        <td className="py-2 pr-3 font-mono text-indigo-600">{it.item_code}</td>
                        <td className="py-2 pr-3 font-semibold">{it.name} ({it.unit})</td>
                        <td className="py-2 pr-3">{it.quantity_on_hand}</td>
                        <td className="py-2"><StatusBadge status={it.quantity_on_hand <= it.reorder_level ? 'LOW_STOCK' : 'ACTIVE'} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="executive-card p-6 space-y-2.5 text-xs">
                <h2 className="text-base font-bold text-slate-900">{t('procurementVendors')}</h2>
                {data.procurementRequests.map((pr) => (
                  <div key={pr.id} className="rounded-xl bg-slate-50 border border-slate-100 p-3 flex justify-between items-center">
                    <div>
                      <div className="font-bold text-slate-900">{pr.item_summary}</div>
                      <div className="text-slate-500">{pr.vendor_name} • {pr.department_name} • {formatEtbCurrency(pr.estimated_cost_etb, language)}</div>
                    </div>
                    <StatusBadge status={pr.status} />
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
