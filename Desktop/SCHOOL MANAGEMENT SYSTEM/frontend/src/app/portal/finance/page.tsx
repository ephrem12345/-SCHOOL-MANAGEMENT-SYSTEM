'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Receipt, Wallet, Users, CheckCircle2, FileDown } from 'lucide-react';
import { PortalShell } from '@/components/PortalShell';
import { EmptyState, ErrorState, LoadingState, StatusBadge } from '@/components/StateViews';
import { WorkflowInboxPanel } from '@/components/WorkflowInboxPanel';
import { usePortal } from '@/components/PortalContext';
import { ApiError, apiDownloadBlob, apiFetch } from '@/lib/api';
import { formatEtbCurrency } from '@/lib/ethiopianCalendar';
import { useTranslation } from '@/lib/i18n';

interface FinanceOverviewRes {
  summary: {
    total_billed_etb: string;
    total_collected_etb: string;
    overdue_count: number;
    pending_verification_count: number;
  };
  pendingProofs: Array<{
    id: string;
    invoice_number: string;
    student_code: string;
    student_name: string;
    amount_etb: string;
    payment_method: string;
    external_reference: string;
    proof_note: string | null;
    paid_at: string;
  }>;
  accounts: Array<{
    id: string;
    budget_code: string;
    category: string;
    subcategory: string;
    allocated_etb: string;
    utilized_etb: string;
  }>;
  grades: Array<{ id: string; name: string; level: number }>;
}

interface InvoiceRow {
  id: string;
  invoice_number: string;
  student_code: string;
  student_name: string;
  grade_name: string;
  section_name: string;
  fee_title: string | null;
  term_label: string;
  gross_amount_etb: string;
  discount_etb: string;
  paid_amount_etb: string;
  ethiopian_due_date: string;
  status: string;
}

interface FeeStructRow {
  id: string;
  fee_code: string;
  title: string;
  fee_category: string;
  grade_name: string | null;
  amount_etb: string;
  billing_cycle: string;
}

interface PayrollRes {
  runs: Array<{
    id: string;
    payroll_code: string;
    ethiopian_month: string;
    total_gross_etb: string;
    total_income_tax_etb: string;
    total_emp_pension_etb: string;
    total_employer_pension_etb: string;
    total_net_etb: string;
    status: string;
  }>;
  latestItems: Array<{
    id: string;
    employee_code: string;
    full_name: string;
    staff_category: string;
    base_salary_etb: string;
    taxable_allowance_etb: string;
    gross_pay_etb: string;
    income_tax_etb: string;
    emp_pension_7_etb: string;
    employer_pension_11_etb: string;
    net_pay_etb: string;
  }>;
}

export default function FinancePortalPage() {
  const { language } = usePortal();
  const { t } = useTranslation('operations');
  const [tab, setTab] = useState<'collections' | 'structures' | 'payroll'>('collections');
  const [overview, setOverview] = useState<FinanceOverviewRes | null>(null);
  const [invoices, setInvoices] = useState<InvoiceRow[]>([]);
  const [feeStructs, setFeeStructs] = useState<FeeStructRow[]>([]);
  const [payroll, setPayroll] = useState<PayrollRes | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Fee Structure form
  const [feeCode, setFeeCode] = useState('');
  const [feeTitle, setFeeTitle] = useState('');
  const [feeCategory, setFeeCategory] = useState<'TUITION' | 'REGISTRATION' | 'LAB_ICT' | 'EXAM_FEE' | 'TRANSPORT' | 'ID_CARD'>('TUITION');
  const [feeAmount, setFeeAmount] = useState('1500');

  // Batch Invoice form
  const [invStructId, setInvStructId] = useState('');
  const [invGradeId, setInvGradeId] = useState('');
  const [invTerm, setInvTerm] = useState('Semester 2');
  const [invDueDate, setInvDueDate] = useState('2026-12-30');

  // Direct Collection form
  const [collectInvoiceId, setCollectInvoiceId] = useState('');
  const [collectMethod, setCollectMethod] = useState<'CASH' | 'TELEBIRR' | 'CBE_BIRR' | 'CHAPA' | 'BANK_TRANSFER'>('TELEBIRR');
  const [collectAmount, setCollectAmount] = useState('');
  const [collectRef, setCollectRef] = useState('');

  // Payroll form
  const [ethMonth, setEthMonth] = useState('Tahsas 2019 E.C.');

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [ov, invRes, fsRes, payRes] = await Promise.all([
        apiFetch<FinanceOverviewRes>('/finance/overview'),
        apiFetch<{ invoices: InvoiceRow[] }>('/finance/invoices'),
        apiFetch<{ feeStructures: FeeStructRow[] }>('/finance/fee-structures'),
        apiFetch<PayrollRes>('/finance/payroll'),
      ]);
      setOverview(ov);
      setInvoices(invRes.invoices);
      setFeeStructs(fsRes.feeStructures);
      setPayroll(payRes);
      if (fsRes.feeStructures[0] && !invStructId) setInvStructId(fsRes.feeStructures[0].id);
      const firstOpen = invRes.invoices.find((i) => i.status !== 'PAID' && i.status !== 'WAIVED');
      if (firstOpen && !collectInvoiceId) {
        setCollectInvoiceId(firstOpen.id);
        setCollectAmount(
          String(
            Math.max(
              0,
              Number(firstOpen.gross_amount_etb) - Number(firstOpen.discount_etb) - Number(firstOpen.paid_amount_etb)
            )
          )
        );
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [collectInvoiceId, invStructId, t]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const verifyProof = async (paymentId: string, decision: 'CONFIRM' | 'REJECT') => {
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{ status: string; receiptNumber?: string }>(`/finance/payments/${paymentId}/verify`, {
        method: 'POST',
        body: JSON.stringify({ decision }),
      });
      setNotice(
        res.receiptNumber
          ? `${t('common:updatedSuccess')} (${res.receiptNumber})`
          : `${t('common:updatedSuccess')} (${res.status})`
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    }
  };

  const handleCollect = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{ receiptNumber: string; invoiceStatus: string }>('/finance/payments/collect', {
        method: 'POST',
        body: JSON.stringify({
          invoiceId: collectInvoiceId,
          amountEtb: Number(collectAmount),
          paymentMethod: collectMethod,
          externalReference: collectRef,
        }),
      });
      setNotice(`${t('common:createdSuccess')} (${res.receiptNumber})`);
      setCollectRef('');
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    }
  };

  const handleAddFeeStructure = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/finance/fee-structures', {
        method: 'POST',
        body: JSON.stringify({
          feeCode,
          title: feeTitle,
          feeCategory,
          amountEtb: Number(feeAmount),
          billingCycle: 'TERM',
        }),
      });
      setFeeCode('');
      setFeeTitle('');
      setNotice(t('common:createdSuccess'));
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    }
  };

  const handleGenerateInvoices = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{ createdCount: number }>('/finance/invoices/generate', {
        method: 'POST',
        body: JSON.stringify({
          feeStructureId: invStructId,
          gradeId: invGradeId || undefined,
          termLabel: invTerm,
          dueDate: invDueDate,
        }),
      });
      setNotice(`${t('common:createdSuccess')} (${res.createdCount})`);
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    }
  };

  const handleRunPayroll = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{ payrollCode: string; staffCount: number; totalNetEtb: number }>(
        '/finance/payroll/runs',
        {
          method: 'POST',
          body: JSON.stringify({ ethiopianMonth: ethMonth, submitForDirectorApproval: true }),
        }
      );
      setNotice(
        `${t('common:createdSuccess')} (${res.payrollCode} • ${formatEtbCurrency(res.totalNetEtb, language)})`
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    }
  };

  const openReceiptPdf = async (paymentId: string) => {
    try {
      const { blob, filename } = await apiDownloadBlob(`/finance/payments/${paymentId}/receipt.pdf`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common:loadFailed'));
    }
  };

  return (
    <PortalShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">{t('navigation:portal.finance')}</h1>
            <p className="text-xs text-slate-500 mt-1">
              {t('finSubtitle')}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {[
              ['collections', t('finTabCollections')],
              ['structures', t('finTabStructures')],
              ['payroll', t('finTabPayroll')],
            ].map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setTab(k as typeof tab)}
                className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition ${
                  tab === k ? 'bg-indigo-600 text-white' : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        {notice && (
          <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-xs text-emerald-800 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{notice}</span>
          </div>
        )}
        {error && <ErrorState message={error} onRetry={loadAll} />}
        {loading && <LoadingState />}

        {!loading && overview && (
          <>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="executive-card p-4">
                <div className="text-xs text-slate-500">{t('finTotalBilled')}</div>
                <div className="text-xl font-bold text-slate-900 mt-1">
                  {formatEtbCurrency(overview.summary.total_billed_etb, language)}
                </div>
              </div>
              <div className="executive-card p-4">
                <div className="text-xs text-slate-500">{t('finTotalCollected')}</div>
                <div className="text-xl font-bold text-emerald-700 mt-1">
                  {formatEtbCurrency(overview.summary.total_collected_etb, language)}
                </div>
              </div>
              <div className="executive-card p-4">
                <div className="text-xs text-slate-500">{t('finPendingProofs')}</div>
                <div className="text-xl font-bold text-indigo-700 mt-1">
                  {overview.summary.pending_verification_count}
                </div>
              </div>
              <div className="executive-card p-4">
                <div className="text-xs text-slate-500">{t('finOverdueInvoices')}</div>
                <div className="text-xl font-bold text-rose-600 mt-1">{overview.summary.overdue_count}</div>
              </div>
            </div>

            {tab === 'collections' && (
              <div className="space-y-6">
                {overview.pendingProofs.length > 0 && (
                  <div className="executive-card p-6 space-y-3">
                    <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                      <Receipt className="w-4 h-4 text-indigo-600" />
                      {t('finParentProofsQueue')}
                    </h2>
                    <div className="space-y-2.5 text-xs">
                      {overview.pendingProofs.map((p) => (
                        <div key={p.id} className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl bg-amber-50/70 border border-amber-200">
                          <div>
                            <div className="font-bold text-slate-900">
                              {p.student_name} ({p.student_code}) • {p.invoice_number}
                            </div>
                            <div className="text-slate-600">
                              {formatEtbCurrency(p.amount_etb, language)} • <strong>{p.payment_method}</strong> • <span className="font-mono">{p.external_reference}</span>
                            </div>
                          </div>
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={() => verifyProof(p.id, 'CONFIRM')}
                              className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold hover:bg-emerald-700"
                            >
                              {t('finConfirmIssueReceipt')}
                            </button>
                            <button
                              type="button"
                              onClick={() => verifyProof(p.id, 'REJECT')}
                              className="px-3 py-1.5 rounded-lg bg-rose-100 text-rose-700 font-semibold hover:bg-rose-200"
                            >
                              {t('common:reject')}
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                  <form onSubmit={handleCollect} className="executive-card p-6 space-y-3 text-xs">
                    <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                      <Wallet className="w-4 h-4 text-indigo-600" />
                      {t('finCounterCollection')}
                    </h2>
                    <select
                      value={collectInvoiceId}
                      onChange={(e) => setCollectInvoiceId(e.target.value)}
                      className="w-full rounded-xl border border-slate-200 px-3 py-2"
                    >
                      {invoices
                        .filter((i) => i.status !== 'PAID' && i.status !== 'WAIVED')
                        .map((i) => (
                          <option key={i.id} value={i.id}>
                            {i.invoice_number} — {i.student_name} ({formatEtbCurrency(Number(i.gross_amount_etb) - Number(i.discount_etb) - Number(i.paid_amount_etb), language)})
                          </option>
                        ))}
                    </select>
                    <select
                      value={collectMethod}
                      onChange={(e) => setCollectMethod(e.target.value as typeof collectMethod)}
                      className="w-full rounded-xl border border-slate-200 px-3 py-2"
                    >
                      <option value="TELEBIRR">{t('cashierMethodTelebirr')}</option>
                      <option value="CBE_BIRR">{t('cashierMethodCbeBirr')}</option>
                      <option value="CHAPA">{t('parChapaMethod')}</option>
                      <option value="BANK_TRANSFER">{t('parBankSlipMethod')}</option>
                      <option value="CASH">{t('cashierMethodCash')}</option>
                    </select>
                    <input
                      type="number"
                      min={1}
                      step="0.01"
                      required
                      value={collectAmount}
                      onChange={(e) => setCollectAmount(e.target.value)}
                      placeholder={t('finAmountEtbPlaceholder')}
                      className="w-full rounded-xl border border-slate-200 px-3 py-2"
                    />
                    <input
                      type="text"
                      required
                      minLength={3}
                      value={collectRef}
                      onChange={(e) => setCollectRef(e.target.value)}
                      placeholder={t('finRefPlaceholder')}
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono"
                    />
                    <button type="submit" disabled={!collectInvoiceId} className="w-full py-2 rounded-xl bg-indigo-600 text-white font-semibold hover:bg-indigo-700 disabled:opacity-40">
                      {t('finRecordSettlement')}
                    </button>
                  </form>

                  <div className="lg:col-span-2 executive-card p-6 space-y-3">
                    <h2 className="text-base font-bold text-slate-900">{t('finInvoicesLedger')}</h2>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-100 text-slate-500">
                            <th className="py-2 pr-3">{t('finInvoiceCol')}</th>
                            <th className="py-2 pr-3">{t('academic:fullName')}</th>
                            <th className="py-2 pr-3">{t('finNetBilledCol')}</th>
                            <th className="py-2 pr-3">{t('finPaidCol')}</th>
                            <th className="py-2 pr-3">{t('libDuePrefix')}</th>
                            <th className="py-2">{t('common:status')}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {invoices.slice(0, 25).map((inv) => {
                            const net = Number(inv.gross_amount_etb) - Number(inv.discount_etb);
                            return (
                              <tr key={inv.id}>
                                <td className="py-2 pr-3 font-mono text-indigo-700">{inv.invoice_number}</td>
                                <td className="py-2 pr-3 font-semibold text-slate-900">{inv.student_name} ({inv.section_name})</td>
                                <td className="py-2 pr-3">{formatEtbCurrency(net, language)}</td>
                                <td className="py-2 pr-3 font-semibold text-emerald-700">{formatEtbCurrency(inv.paid_amount_etb, language)}</td>
                                <td className="py-2 pr-3 text-slate-500">{inv.ethiopian_due_date}</td>
                                <td className="py-2"><StatusBadge status={inv.status} /></td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {tab === 'structures' && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <form onSubmit={handleAddFeeStructure} className="executive-card p-6 space-y-3 text-xs">
                  <h2 className="text-base font-bold text-slate-900">{t('finCreateStructure')}</h2>
                  <div className="grid grid-cols-2 gap-3">
                    <input type="text" required value={feeCode} onChange={(e) => setFeeCode(e.target.value)} placeholder={t('finCodePlaceholder')} className="rounded-xl border border-slate-200 px-3 py-2 font-mono" />
                    <select value={feeCategory} onChange={(e) => setFeeCategory(e.target.value as typeof feeCategory)} className="rounded-xl border border-slate-200 px-3 py-2">
                      <option value="TUITION">{t('finTuition')}</option>
                      <option value="REGISTRATION">{t('finRegistration')}</option>
                      <option value="LAB_ICT">{t('finLabIct')}</option>
                      <option value="EXAM_FEE">{t('finExamFee')}</option>
                      <option value="TRANSPORT">{t('finTransport')}</option>
                      <option value="ID_CARD">{t('finIdCard')}</option>
                    </select>
                  </div>
                  <input type="text" required value={feeTitle} onChange={(e) => setFeeTitle(e.target.value)} placeholder={t('finFeeTitlePlaceholder')} className="w-full rounded-xl border border-slate-200 px-3 py-2" />
                  <input type="number" min={0} required value={feeAmount} onChange={(e) => setFeeAmount(e.target.value)} placeholder={t('finAmountEtbPlaceholder')} className="w-full rounded-xl border border-slate-200 px-3 py-2" />
                  <button type="submit" className="px-4 py-2 rounded-xl bg-indigo-600 text-white font-semibold hover:bg-indigo-700">
                    {t('finSaveFeeStructure')}
                  </button>

                  <div className="pt-3 border-t border-slate-100 space-y-2">
                    {feeStructs.map((fs) => (
                      <div key={fs.id} className="flex justify-between p-2.5 rounded-xl bg-slate-50">
                        <div>
                          <span className="font-mono text-indigo-700 mr-2">{fs.fee_code}</span>
                          <strong>{fs.title}</strong>
                        </div>
                        <strong>{formatEtbCurrency(fs.amount_etb, language)}</strong>
                      </div>
                    ))}
                  </div>
                </form>

                <form onSubmit={handleGenerateInvoices} className="executive-card p-6 space-y-3 text-xs">
                  <h2 className="text-base font-bold text-slate-900">{t('finGenerateInvoices')}</h2>
                  <select value={invStructId} onChange={(e) => setInvStructId(e.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-2">
                    {feeStructs.map((fs) => (
                      <option key={fs.id} value={fs.id}>
                        {fs.title} ({formatEtbCurrency(fs.amount_etb, language)})
                      </option>
                    ))}
                  </select>
                  <select value={invGradeId} onChange={(e) => setInvGradeId(e.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-2">
                    <option value="">{t('finAllGradesRun')}</option>
                    {overview.grades.map((g) => (
                      <option key={g.id} value={g.id}>{g.name}</option>
                    ))}
                  </select>
                  <div className="grid grid-cols-2 gap-3">
                    <input type="text" value={invTerm} onChange={(e) => setInvTerm(e.target.value)} placeholder={t('finTermLabelPlaceholder')} className="rounded-xl border border-slate-200 px-3 py-2" />
                    <input type="date" value={invDueDate} onChange={(e) => setInvDueDate(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2" />
                  </div>
                  <button type="submit" disabled={!invStructId} className="px-4 py-2 rounded-xl bg-emerald-600 text-white font-semibold hover:bg-emerald-700">
                    {t('finIssueInvoicesBtn')}
                  </button>
                </form>
              </div>
            )}

            {tab === 'payroll' && payroll && (
              <div className="space-y-6">
                <form onSubmit={handleRunPayroll} className="executive-card p-6 flex flex-wrap items-end justify-between gap-4 text-xs">
                  <div>
                    <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                      <Users className="w-4 h-4 text-indigo-600" />
                      {t('academic:finance.payrollProclamation')}
                    </h2>
                    <p className="text-slate-500 mt-1">
                      {t('finPayrollRunSubtitle')}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <input type="text" required value={ethMonth} onChange={(e) => setEthMonth(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2" />
                    <button type="submit" className="px-4 py-2 rounded-xl bg-indigo-600 text-white font-semibold hover:bg-indigo-700">
                      {t('finCalcPayrollBtn')}
                    </button>
                  </div>
                </form>

                <div className="executive-card p-6 space-y-4">
                  <div className="flex flex-wrap gap-3">
                    {payroll.runs.map((r) => (
                      <div key={r.id} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-indigo-700">{r.payroll_code}</span>
                          <StatusBadge status={r.status} />
                        </div>
                        <div className="font-semibold text-slate-900">{r.ethiopian_month}</div>
                        <div className="text-slate-600">
                          {formatEtbCurrency(r.total_gross_etb, language)} • {t('finPayeTaxCol')}: {formatEtbCurrency(r.total_income_tax_etb, language)} • <strong>{formatEtbCurrency(r.total_net_etb, language)}</strong>
                        </div>
                      </div>
                    ))}
                  </div>

                  {payroll.latestItems.length > 0 && (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-100 text-slate-500">
                            <th className="py-2 pr-3">{t('finEmpIdCol')}</th>
                            <th className="py-2 pr-3">{t('finStaffNameCol')}</th>
                            <th className="py-2 pr-3">{t('finGrossCol')}</th>
                            <th className="py-2 pr-3">{t('finPayeTaxCol')}</th>
                            <th className="py-2 pr-3">{t('finEmp7Col')}</th>
                            <th className="py-2 pr-3">{t('finEmpr11Col')}</th>
                            <th className="py-2">{t('finNetPayCol')}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {payroll.latestItems.map((it) => (
                            <tr key={it.id}>
                              <td className="py-2 pr-3 font-mono text-indigo-700">{it.employee_code}</td>
                              <td className="py-2 pr-3 font-semibold text-slate-900">{it.full_name}</td>
                              <td className="py-2 pr-3">{formatEtbCurrency(it.gross_pay_etb, language)}</td>
                              <td className="py-2 pr-3 text-rose-700">{formatEtbCurrency(it.income_tax_etb, language)}</td>
                              <td className="py-2 pr-3">{formatEtbCurrency(it.emp_pension_7_etb, language)}</td>
                              <td className="py-2 pr-3 text-slate-500">{formatEtbCurrency(it.employer_pension_11_etb, language)}</td>
                              <td className="py-2 font-bold text-emerald-700">{formatEtbCurrency(it.net_pay_etb, language)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            )}

            <WorkflowInboxPanel
              defaultWorkflowType="FINANCE_TO_DIRECTOR"
              workflowLabel={t('finSubmitDirector')}
            />
          </>
        )}
      </div>
    </PortalShell>
  );
}
