'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { PortalShell } from '@/components/PortalShell';
import { ErrorState, LoadingState, StatusBadge } from '@/components/StateViews';
import { ApiError, apiFetch } from '@/lib/api';
import { usePortal } from '@/components/PortalContext';
import { formatEtbCurrency } from '@/lib/ethiopianCalendar';
import { useTranslation } from '@/lib/i18n';

interface FinanceData {
  accounts: Array<{
    id: string;
    budget_code: string;
    category: string;
    subcategory: string;
    department_name: string;
    allocated_etb: string;
    utilized_etb: string;
    committed_etb: string;
  }>;
  transactions: Array<{
    id: string;
    tx_code: string;
    tx_type: string;
    description: string;
    amount_etb: string;
    tx_date: string;
    approval_status: string;
    budget_code: string;
  }>;
  procurementRequests: Array<{
    id: string;
    item_summary: string;
    vendor_name: string;
    department_name: string;
    estimated_cost_etb: string;
    status: string;
  }>;
}

export default function FinancePage() {
  const [data, setData] = useState<FinanceData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setData(await apiFetch<FinanceData>('/director/finance'));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load financial summaries.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const { language } = usePortal();
  const { t } = useTranslation('operations');

  return (
    <PortalShell>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('financialSummary')}</h1>
          <p className="text-xs text-slate-500 mt-1">
            {t('allocatedBudget')} • {t('utilizedBudget')} • {t('budgetVouchers')}
          </p>
        </div>

        {loading && <LoadingState />}
        {!loading && error && <ErrorState message={error} onRetry={load} />}
        {!loading && data && (
          <div className="space-y-6">
            <div className="executive-card p-6">
              <h2 className="text-base font-bold text-slate-900 mb-4">{t('financialSummary')}</h2>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 text-slate-500">
                      <th className="py-2 pr-4">Code</th>
                      <th className="py-2 pr-4">{t('common:category')}</th>
                      <th className="py-2 pr-4">{t('common:description')}</th>
                      <th className="py-2 pr-4">{t('common:departmentLabel')}</th>
                      <th className="py-2 pr-4">{t('allocatedBudget')}</th>
                      <th className="py-2 pr-4">{t('utilizedBudget')}</th>
                      <th className="py-2">{t('common:pending')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.accounts.map((a) => (
                      <tr key={a.id}>
                        <td className="py-2.5 pr-4 font-mono text-indigo-600">{a.budget_code}</td>
                        <td className="py-2.5 pr-4"><StatusBadge status={a.category} /></td>
                        <td className="py-2.5 pr-4 font-semibold text-slate-900">{a.subcategory}</td>
                        <td className="py-2.5 pr-4 text-slate-600">{a.department_name}</td>
                        <td className="py-2.5 pr-4">{formatEtbCurrency(a.allocated_etb, language)}</td>
                        <td className="py-2.5 pr-4 font-semibold">{formatEtbCurrency(a.utilized_etb, language)}</td>
                        <td className="py-2.5 text-amber-700">{formatEtbCurrency(a.committed_etb, language)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="executive-card p-6">
                <h2 className="text-base font-bold text-slate-900 mb-3">{t('feePayments')}</h2>
                <div className="space-y-2.5">
                  {data.transactions.map((tx) => (
                    <div key={tx.id} className="flex items-center justify-between p-3 rounded-xl bg-slate-50 text-xs">
                      <div>
                        <div className="font-semibold text-slate-900">{tx.description}</div>
                        <div className="text-slate-500">{tx.tx_code} • {tx.budget_code}</div>
                      </div>
                      <div className="text-right">
                        <div className="font-bold text-slate-900">{formatEtbCurrency(tx.amount_etb, language)}</div>
                        <StatusBadge status={tx.approval_status} />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="executive-card p-6">
                <h2 className="text-base font-bold text-slate-900 mb-3">{t('procurementVendors')}</h2>
                <div className="space-y-2.5">
                  {data.procurementRequests.map((pr) => (
                    <div key={pr.id} className="flex items-center justify-between p-3 rounded-xl bg-slate-50 text-xs">
                      <div>
                        <div className="font-semibold text-slate-900">{pr.item_summary}</div>
                        <div className="text-slate-500">{pr.department_name} • {pr.vendor_name}</div>
                      </div>
                      <div className="text-right">
                        <div className="font-bold text-indigo-700">{formatEtbCurrency(pr.estimated_cost_etb, language)}</div>
                        <StatusBadge status={pr.status} />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </PortalShell>
  );
}
