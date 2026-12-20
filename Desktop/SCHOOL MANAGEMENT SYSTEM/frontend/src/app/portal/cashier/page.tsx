'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { PortalShell } from '@/components/PortalShell';
import { ErrorState, LoadingState, StatusBadge } from '@/components/StateViews';
import { WorkflowInboxPanel } from '@/components/WorkflowInboxPanel';
import { usePortal } from '@/components/PortalContext';
import { ApiError, apiFetch } from '@/lib/api';
import { formatEtbCurrency } from '@/lib/ethiopianCalendar';
import { useTranslation } from '@/lib/i18n';

interface CashierData {
  shifts: Array<{ id: string; shift_code: string; cashier_name: string; opening_cash_etb: string; collected_cash_etb: string; collected_bank_etb: string; closing_cash_counted_etb: string | null; variance_etb: string; status: string }>;
  pendingProofs: Array<{ id: string; invoice_number: string; student_name: string; student_code: string; amount_etb: string; payment_method: string; external_reference: string }>;
  unpaidInvoices: Array<{ id: string; invoice_number: string; student_name: string; fee_title: string; gross_amount_etb: string; paid_amount_etb: string; status: string }>;
  recentReceipts: Array<{ id: string; receipt_number: string; student_name: string; amount_etb: string; payment_method: string }>;
}

export default function CashierPortalPage() {
  const { language } = usePortal();
  const { t } = useTranslation('operations');
  const [data, setData] = useState<CashierData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [openingCash, setOpeningCash] = useState('500');
  const [closingCash, setClosingCash] = useState('');
  const [payInvoiceId, setPayInvoiceId] = useState('');
  const [payAmount, setPayAmount] = useState('1850');
  const [payMethod, setPayMethod] = useState<'CASH' | 'BANK_TRANSFER' | 'TELEBIRR' | 'CBE_BIRR'>('CASH');
  const [payRef, setPayRef] = useState('CSH-DESK-001');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<CashierData>('/cashier/overview');
      setData(res);
      if (res.unpaidInvoices[0] && !payInvoiceId) setPayInvoiceId(res.unpaidInvoices[0].id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [payInvoiceId, t]);

  useEffect(() => {
    load();
  }, [load]);

  const openShift = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice('');
    try {
      await apiFetch('/cashier/shifts/open', { method: 'POST', body: JSON.stringify({ openingCashEtb: Number(openingCash) }) });
      setNotice(t('common:updatedSuccess'));
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    }
  };

  const closeShift = async (shiftId: string) => {
    setNotice('');
    try {
      await apiFetch(`/cashier/shifts/${shiftId}/close`, {
        method: 'POST',
        body: JSON.stringify({ closingCashCountedEtb: Number(closingCash || 0) }),
      });
      setClosingCash('');
      setNotice(t('common:updatedSuccess'));
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    }
  };

  const collectPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice('');
    try {
      await apiFetch('/finance/payments/collect', {
        method: 'POST',
        body: JSON.stringify({
          invoiceId: payInvoiceId,
          amountEtb: Number(payAmount),
          paymentMethod: payMethod,
          externalReference: payRef,
        }),
      });
      setNotice(t('common:createdSuccess'));
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    }
  };

  const verifyProof = async (paymentId: string, decision: 'CONFIRMED' | 'REJECTED') => {
    try {
      await apiFetch(`/finance/payments/${paymentId}/verify`, { method: 'POST', body: JSON.stringify({ decision }) });
      setNotice(t('common:updatedSuccess'));
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    }
  };

  const openDrawer = data?.shifts.find((s) => s.status === 'OPEN');

  return (
    <PortalShell>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('navigation:portal.cashier')}</h1>
          <p className="text-xs text-slate-500 mt-1">{t('cashierSubtitle')}</p>
        </div>

        {loading && <LoadingState />}
        {!loading && error && <ErrorState message={error} onRetry={load} />}
        {notice && <p className="text-xs bg-emerald-50 text-emerald-800 px-4 py-2 rounded-xl">{notice}</p>}

        {!loading && data && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="executive-card p-6 space-y-3 text-xs">
                <h2 className="text-base font-bold text-slate-900">{t('cashierShiftTitle')}</h2>
                {openDrawer ? (
                  <div className="space-y-3 bg-indigo-50/60 border border-indigo-200 rounded-xl p-4">
                    <div className="flex justify-between items-center">
                      <span className="font-mono font-bold text-indigo-700">{openDrawer.shift_code}</span>
                      <StatusBadge status="OPEN" />
                    </div>
                    <div>{t('cashierOpeningFloat')}: <strong>{formatEtbCurrency(openDrawer.opening_cash_etb, language)}</strong></div>
                    <div className="flex gap-2">
                      <input type="number" min={0} step="0.01" value={closingCash} onChange={(e) => setClosingCash(e.target.value)} placeholder={t('cashierCountedCashPlaceholder')} className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2" />
                      <button type="button" onClick={() => closeShift(openDrawer.id)} className="rounded-lg bg-indigo-600 text-white font-semibold px-4 py-2 hover:bg-indigo-700">{t('closeShift')}</button>
                    </div>
                  </div>
                ) : (
                  <form onSubmit={openShift} className="flex gap-2">
                    <input type="number" min={0} required value={openingCash} onChange={(e) => setOpeningCash(e.target.value)} placeholder={t('openingCash')} className="flex-1 rounded-xl border border-slate-200 px-3 py-2 text-sm" />
                    <button type="submit" className="rounded-xl bg-indigo-600 text-white font-semibold px-4 py-2 hover:bg-indigo-700">{t('openShift')}</button>
                  </form>
                )}
                <div className="space-y-1.5 pt-2">
                  {data.shifts.slice(0, 4).map((s) => (
                    <div key={s.id} className="flex justify-between items-center border-b border-slate-100 pb-1.5">
                      <span>{s.shift_code} ({s.cashier_name})</span>
                      <StatusBadge status={s.status} />
                    </div>
                  ))}
                </div>
              </div>

              <form onSubmit={collectPayment} className="executive-card p-6 space-y-3 text-xs">
                <h2 className="text-base font-bold text-slate-900">{t('collectPayment')}</h2>
                <select value={payInvoiceId} onChange={(e) => setPayInvoiceId(e.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm">
                  {data.unpaidInvoices.map((inv) => <option key={inv.id} value={inv.id}>{inv.invoice_number} — {inv.student_name} ({formatEtbCurrency(inv.gross_amount_etb, language)})</option>)}
                </select>
                <div className="grid grid-cols-3 gap-2">
                  <input type="number" min={1} required value={payAmount} onChange={(e) => setPayAmount(e.target.value)} placeholder={t('common:etbUnit')} className="rounded-xl border border-slate-200 px-3 py-2 text-sm" />
                  <select value={payMethod} onChange={(e) => setPayMethod(e.target.value as typeof payMethod)} className="rounded-xl border border-slate-200 px-2.5 py-2 text-sm">
                    <option value="CASH">{t('cashierMethodCash')}</option>
                    <option value="CBE_BIRR">{t('cashierMethodCbeBirr')}</option>
                    <option value="TELEBIRR">{t('cashierMethodTelebirr')}</option>
                    <option value="BANK_TRANSFER">{t('cashierMethodBank')}</option>
                  </select>
                  <input type="text" required value={payRef} onChange={(e) => setPayRef(e.target.value)} placeholder={t('cashierRefPlaceholder')} className="rounded-xl border border-slate-200 px-3 py-2 text-sm" />
                </div>
                <button type="submit" disabled={!payInvoiceId} className="rounded-xl bg-emerald-600 text-white px-4 py-2 font-semibold hover:bg-emerald-700 disabled:opacity-50">{t('cashierCollectReceiptBtn')}</button>
              </form>
            </div>

            {data.pendingProofs.length > 0 && (
              <div className="executive-card p-6 space-y-3 text-xs">
                <h2 className="text-base font-bold text-slate-900">{t('cashierPendingProofsTitle')} ({data.pendingProofs.length})</h2>
                {data.pendingProofs.map((p) => (
                  <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-amber-50/70 border border-amber-200 p-3">
                    <span><strong>{p.student_name}</strong> • {p.invoice_number} • {formatEtbCurrency(p.amount_etb, language)} ({p.payment_method} • {p.external_reference})</span>
                    <div className="flex gap-2">
                      <button type="button" onClick={() => verifyProof(p.id, 'CONFIRMED')} className="px-3 py-1 rounded-lg bg-emerald-600 text-white font-semibold">{t('common:confirm')}</button>
                      <button type="button" onClick={() => verifyProof(p.id, 'REJECTED')} className="px-3 py-1 rounded-lg bg-rose-600 text-white font-semibold">{t('common:reject')}</button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <WorkflowInboxPanel defaultWorkflowType="CASHIER_TO_FINANCE" workflowLabel={t('cashierSubmitFinance')} />
          </div>
        )}
      </div>
    </PortalShell>
  );
}
