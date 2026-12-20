'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Receipt, PlusCircle, TrendingUp, TrendingDown, FileDown } from 'lucide-react';
import { PortalShell } from '@/components/PortalShell';
import { LoadingState, ErrorState, EmptyState } from '@/components/StateViews';
import { usePortal } from '@/components/PortalContext';
import { ApiError, apiFetch, apiDownloadBlob } from '@/lib/api';

type VoucherType = 'INCOME' | 'EXPENSE';

interface Voucher {
  id: string;
  voucher_code: string;
  account_id: string;
  budget_code: string;
  subcategory: string;
  voucher_type: VoucherType;
  payee: string;
  description: string;
  amount_etb: string;
  voucher_date: string;
  created_by_name: string;
  created_at: string;
}

interface Account {
  id: string;
  budget_code: string;
  category: string;
  subcategory: string;
}

interface VouchersData {
  vouchers: Voucher[];
  accounts: Account[];
}

function fmt(n: string | number) {
  return Number(n).toLocaleString('en-ET', { minimumFractionDigits: 2 });
}

export default function VouchersPortalPage() {
  const { hasPermission } = usePortal();
  const canManage = hasPermission('finance.fees.manage');

  const [data, setData] = useState<VouchersData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [filterType, setFilterType] = useState<VoucherType | ''>('');

  // Form fields
  const [accountId, setAccountId] = useState('');
  const [voucherType, setVoucherType] = useState<VoucherType>('EXPENSE');
  const [payee, setPayee] = useState('');
  const [description, setDescription] = useState('');
  const [amountEtb, setAmountEtb] = useState('');
  const [voucherDate, setVoucherDate] = useState(() => new Date().toISOString().split('T')[0]!);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<VouchersData>('/vouchers');
      setData(res);
      if (res.accounts[0] && !accountId) setAccountId(res.accounts[0].id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load vouchers.');
    } finally {
      setLoading(false);
    }
  }, [accountId]);

  useEffect(() => { load(); }, [load]);

  const createVoucher = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setNotice('');
    setError('');
    try {
      await apiFetch('/vouchers', {
        method: 'POST',
        body: JSON.stringify({ accountId, voucherType, payee, description, amountEtb: Number(amountEtb), voucherDate }),
      });
      setNotice('Voucher created successfully.');
      setPayee(''); setDescription(''); setAmountEtb('');
      setShowForm(false);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to create voucher.');
    } finally {
      setBusy(false);
    }
  };

  const downloadReport = async () => {
    try {
      const { blob, filename } = await apiDownloadBlob('/reports/summary?format=xlsx');
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = filename || 'vouchers.xlsx';
      a.click(); URL.revokeObjectURL(url);
    } catch {
      setError('Export failed.');
    }
  };

  if (loading) return <PortalShell><LoadingState /></PortalShell>;
  if (error && !data) return <PortalShell><ErrorState message={error} onRetry={load} /></PortalShell>;

  const vouchers = data?.vouchers ?? [];
  const filtered = filterType ? vouchers.filter(v => v.voucher_type === filterType) : vouchers;

  const totalIncome = vouchers.filter(v => v.voucher_type === 'INCOME').reduce((s, v) => s + Number(v.amount_etb), 0);
  const totalExpense = vouchers.filter(v => v.voucher_type === 'EXPENSE').reduce((s, v) => s + Number(v.amount_etb), 0);
  const balance = totalIncome - totalExpense;

  return (
    <PortalShell>
      <div className="max-w-6xl mx-auto p-4 space-y-6">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-bold flex items-center gap-2"><Receipt className="text-blue-600" />Budget Vouchers</h1>
          <div className="flex gap-2">
            <button onClick={downloadReport} className="border rounded-lg px-3 py-1.5 text-sm flex items-center gap-1 hover:bg-gray-50">
              <FileDown className="w-4 h-4" />Export
            </button>
            {canManage && (
              <button onClick={() => setShowForm(v => !v)} className="bg-blue-600 text-white rounded-lg px-3 py-1.5 text-sm flex items-center gap-1">
                <PlusCircle className="w-4 h-4" />{showForm ? 'Cancel' : 'New Voucher'}
              </button>
            )}
          </div>
        </div>

        {notice && <div className="bg-green-50 border border-green-200 text-green-800 rounded-lg p-3 text-sm">{notice}</div>}
        {error && <div className="bg-red-50 border border-red-200 text-red-800 rounded-lg p-3 text-sm">{error}</div>}

        {/* Summary cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="bg-green-50 border border-green-200 rounded-xl p-4">
            <div className="flex items-center gap-2 text-green-700 mb-1"><TrendingUp className="w-5 h-5" /><span className="text-sm font-medium">Total Income</span></div>
            <div className="text-2xl font-bold text-green-800">ETB {fmt(totalIncome)}</div>
          </div>
          <div className="bg-red-50 border border-red-200 rounded-xl p-4">
            <div className="flex items-center gap-2 text-red-700 mb-1"><TrendingDown className="w-5 h-5" /><span className="text-sm font-medium">Total Expense</span></div>
            <div className="text-2xl font-bold text-red-800">ETB {fmt(totalExpense)}</div>
          </div>
          <div className={`border rounded-xl p-4 ${balance >= 0 ? 'bg-blue-50 border-blue-200' : 'bg-orange-50 border-orange-200'}`}>
            <div className={`flex items-center gap-2 mb-1 ${balance >= 0 ? 'text-blue-700' : 'text-orange-700'}`}>
              <Receipt className="w-5 h-5" /><span className="text-sm font-medium">Net Balance</span>
            </div>
            <div className={`text-2xl font-bold ${balance >= 0 ? 'text-blue-800' : 'text-orange-800'}`}>ETB {fmt(balance)}</div>
          </div>
        </div>

        {/* New voucher form */}
        {showForm && canManage && (
          <section className="bg-white rounded-xl border shadow-sm p-5">
            <h2 className="font-semibold mb-4">Create Budget Voucher</h2>
            <form onSubmit={createVoucher} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-medium text-gray-600 block mb-1">Account *</label>
                <select value={accountId} onChange={e => setAccountId(e.target.value)} required className="border rounded px-3 py-1.5 w-full text-sm">
                  {data?.accounts.map(a => <option key={a.id} value={a.id}>{a.budget_code} — {a.subcategory}</option>)}
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-gray-600 block mb-1">Type *</label>
                <select value={voucherType} onChange={e => setVoucherType(e.target.value as VoucherType)} className="border rounded px-3 py-1.5 w-full text-sm">
                  <option value="INCOME">Income</option>
                  <option value="EXPENSE">Expense</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-gray-600 block mb-1">Payee / Payer *</label>
                <input required value={payee} onChange={e => setPayee(e.target.value)} placeholder="Supplier name or revenue source" className="border rounded px-3 py-1.5 w-full text-sm" />
              </div>
              <div>
                <label className="text-xs font-medium text-gray-600 block mb-1">Amount (ETB) *</label>
                <input required type="number" min={1} max={5000000} step={0.01} value={amountEtb} onChange={e => setAmountEtb(e.target.value)} className="border rounded px-3 py-1.5 w-full text-sm" />
              </div>
              <div>
                <label className="text-xs font-medium text-gray-600 block mb-1">Date *</label>
                <input required type="date" value={voucherDate} onChange={e => setVoucherDate(e.target.value)} className="border rounded px-3 py-1.5 w-full text-sm" />
              </div>
              <div>
                <label className="text-xs font-medium text-gray-600 block mb-1">Description *</label>
                <input required minLength={5} value={description} onChange={e => setDescription(e.target.value)} placeholder="Purpose of this voucher" className="border rounded px-3 py-1.5 w-full text-sm" />
              </div>
              <div className="sm:col-span-2 flex justify-end gap-2">
                <button type="button" onClick={() => setShowForm(false)} className="border rounded px-3 py-1.5 text-sm">Cancel</button>
                <button type="submit" disabled={busy} className="bg-blue-600 text-white rounded px-5 py-1.5 text-sm disabled:opacity-50">{busy ? 'Saving…' : 'Create Voucher'}</button>
              </div>
            </form>
          </section>
        )}

        {/* Filter + table */}
        <section className="bg-white rounded-xl border shadow-sm p-4">
          <div className="flex items-center gap-3 mb-4">
            <label className="text-sm font-medium text-gray-600">Filter:</label>
            <select value={filterType} onChange={e => setFilterType(e.target.value as VoucherType | '')} className="border rounded px-3 py-1.5 text-sm">
              <option value="">All types</option>
              <option value="INCOME">Income only</option>
              <option value="EXPENSE">Expense only</option>
            </select>
            <span className="text-sm text-gray-500 ml-auto">{filtered.length} records</span>
          </div>

          {filtered.length === 0 ? <EmptyState message="No vouchers found." /> : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-gray-50 border-b">
                    <th className="p-3 text-left font-medium text-gray-600">Code</th>
                    <th className="p-3 text-left font-medium text-gray-600">Date</th>
                    <th className="p-3 text-left font-medium text-gray-600">Type</th>
                    <th className="p-3 text-left font-medium text-gray-600">Payee</th>
                    <th className="p-3 text-left font-medium text-gray-600">Account</th>
                    <th className="p-3 text-right font-medium text-gray-600">Amount (ETB)</th>
                    <th className="p-3 text-left font-medium text-gray-600">Created By</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map(v => (
                    <tr key={v.id} className="border-b hover:bg-gray-50">
                      <td className="p-3 font-mono text-xs">{v.voucher_code}</td>
                      <td className="p-3 text-gray-600">{v.voucher_date}</td>
                      <td className="p-3">
                        <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${v.voucher_type === 'INCOME' ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
                          {v.voucher_type}
                        </span>
                      </td>
                      <td className="p-3">{v.payee}<div className="text-xs text-gray-400">{v.description}</div></td>
                      <td className="p-3 text-xs text-gray-500">{v.budget_code}<br />{v.subcategory}</td>
                      <td className={`p-3 text-right font-mono font-medium ${v.voucher_type === 'INCOME' ? 'text-green-700' : 'text-red-700'}`}>
                        {v.voucher_type === 'INCOME' ? '+' : '−'}{fmt(v.amount_etb)}
                      </td>
                      <td className="p-3 text-xs text-gray-500">{v.created_by_name}<div className="text-gray-400">{new Date(v.created_at).toLocaleDateString()}</div></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </PortalShell>
  );
}
