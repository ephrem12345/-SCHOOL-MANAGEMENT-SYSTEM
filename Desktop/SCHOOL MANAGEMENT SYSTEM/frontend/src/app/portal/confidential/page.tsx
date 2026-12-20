'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { ShieldAlert, Lock, Eye, AlertTriangle, Clock, CheckCircle2, FileText } from 'lucide-react';
import { PortalShell } from '@/components/PortalShell';
import { LoadingState, ErrorState, EmptyState, StatusBadge } from '@/components/StateViews';
import { usePortal } from '@/components/PortalContext';
import { ApiError, apiFetch } from '@/lib/api';

interface ConfidentialRecord {
  id: string;
  record_domain: string;
  classification: string;
  title: string;
  restricted_payload: unknown;
  created_at: string;
}

interface EmergencyGrant {
  id: string;
  grantee_id: string;
  record_id: string;
  justification: string;
  expires_at: string;
  created_at: string;
}

export default function ConfidentialPortalPage() {
  const { hasPermission, user } = usePortal();
  const canView = hasPermission('confidential_welfare.view') || hasPermission('confidential_finance_secrets.view');
  const canGrant = user?.roleCode === 'COUNSELOR' || user?.roleCode === 'FINANCE_OFFICER';

  const [records, setRecords] = useState<ConfidentialRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Emergency grant form
  const [showGrantForm, setShowGrantForm] = useState(false);
  const [granteeId, setGranteeId] = useState('');
  const [recordId, setRecordId] = useState('');
  const [justification, setJustification] = useState('');
  const [minutesValid, setMinutesValid] = useState(30);
  const [grantBusy, setGrantBusy] = useState(false);

  const [viewRecord, setViewRecord] = useState<ConfidentialRecord | null>(null);

  const loadRecords = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<{ records: ConfidentialRecord[] }>('/confidential/records');
      setRecords(res.records);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to access confidential records.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadRecords(); }, [loadRecords]);

  const issueGrant = async (e: React.FormEvent) => {
    e.preventDefault();
    setGrantBusy(true);
    setNotice('');
    setError('');
    try {
      const res = await apiFetch<{ grant: EmergencyGrant }>('/confidential/emergency-grants', {
        method: 'POST',
        body: JSON.stringify({ granteeId, recordId, justification, minutesValid }),
      });
      setNotice(`Emergency access granted. Expires at ${new Date(res.grant.expires_at).toLocaleTimeString()}.`);
      setShowGrantForm(false);
      setGranteeId('');
      setRecordId('');
      setJustification('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to issue emergency grant.');
    } finally {
      setGrantBusy(false);
    }
  };

  const domainColor: Record<string, string> = {
    HEALTH: 'bg-red-100 text-red-700',
    COUNSELING: 'bg-purple-100 text-purple-700',
    SAFEGUARDING: 'bg-orange-100 text-orange-700',
    SENSITIVE_DISCIPLINE: 'bg-yellow-100 text-yellow-700',
    BANK_SECRET: 'bg-blue-100 text-blue-700',
  };

  if (loading) return <PortalShell><LoadingState /></PortalShell>;

  return (
    <PortalShell>
      <div className="max-w-5xl mx-auto p-4 space-y-6">
        <div className="flex items-center gap-3">
          <ShieldAlert className="w-8 h-8 text-red-600" />
          <div>
            <h1 className="text-2xl font-bold">Confidential Records</h1>
            <p className="text-sm text-gray-500">Restricted access — all views are logged in the audit trail.</p>
          </div>
        </div>

        {notice && <div className="bg-green-50 border border-green-200 text-green-800 rounded-lg p-3 text-sm flex items-center gap-2"><CheckCircle2 className="w-4 h-4" />{notice}</div>}
        {error && (
          <div className="bg-red-50 border border-red-200 text-red-800 rounded-lg p-4">
            <div className="flex items-center gap-2 font-medium mb-1"><Lock className="w-4 h-4" />Access Restricted</div>
            <p className="text-sm">{error}</p>
          </div>
        )}

        {/* Access warning */}
        <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 flex items-start gap-2 text-sm text-amber-800">
          <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
          <div>
            <strong>Confidentiality Notice:</strong> These records contain sensitive health, counseling, safeguarding and financial information. Access is governed by the minimum necessary principle. Every access is recorded in the immutable audit log.
          </div>
        </div>

        {/* Emergency Access Grant */}
        {canGrant && (
          <section className="bg-white rounded-xl border shadow-sm p-4">
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-semibold flex items-center gap-2"><Clock className="w-5 h-5 text-orange-500" />Emergency Access Grants</h2>
              <button onClick={() => setShowGrantForm(v => !v)} className="text-sm bg-orange-500 text-white rounded-lg px-3 py-1.5 hover:bg-orange-600">
                {showGrantForm ? 'Cancel' : 'Issue Emergency Grant'}
              </button>
            </div>
            <p className="text-sm text-gray-500 mb-3">Issue a time-limited emergency access grant to another user for a specific record. You cannot grant access to yourself.</p>

            {showGrantForm && (
              <form onSubmit={issueGrant} className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 bg-gray-50 rounded-lg">
                <div>
                  <label className="text-xs font-medium text-gray-600 block mb-1">Grantee User ID (UUID) *</label>
                  <input required value={granteeId} onChange={e => setGranteeId(e.target.value)} placeholder="User UUID" className="border rounded px-3 py-1.5 w-full text-sm font-mono" />
                </div>
                <div>
                  <label className="text-xs font-medium text-gray-600 block mb-1">Record ID (UUID) *</label>
                  <select value={recordId} onChange={e => setRecordId(e.target.value)} className="border rounded px-3 py-1.5 w-full text-sm">
                    <option value="">— Select record —</option>
                    {records.map(r => <option key={r.id} value={r.id}>{r.title} ({r.record_domain})</option>)}
                  </select>
                </div>
                <div>
                  <label className="text-xs font-medium text-gray-600 block mb-1">Valid for (minutes) *</label>
                  <input type="number" min={5} max={120} value={minutesValid} onChange={e => setMinutesValid(Number(e.target.value))} className="border rounded px-3 py-1.5 w-full text-sm" />
                </div>
                <div>
                  <label className="text-xs font-medium text-gray-600 block mb-1">Justification * (min 15 chars)</label>
                  <input required minLength={15} value={justification} onChange={e => setJustification(e.target.value)} placeholder="Clinical emergency requiring immediate access…" className="border rounded px-3 py-1.5 w-full text-sm" />
                </div>
                <div className="sm:col-span-2 flex justify-end gap-2">
                  <button type="button" onClick={() => setShowGrantForm(false)} className="border rounded px-3 py-1.5 text-sm">Cancel</button>
                  <button type="submit" disabled={grantBusy} className="bg-orange-500 text-white rounded px-4 py-1.5 text-sm disabled:opacity-50">
                    {grantBusy ? 'Issuing…' : 'Issue Grant'}
                  </button>
                </div>
              </form>
            )}
          </section>
        )}

        {/* Record detail modal */}
        {viewRecord && (
          <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4" onClick={() => setViewRecord(null)}>
            <div className="bg-white rounded-xl shadow-xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6" onClick={e => e.stopPropagation()}>
              <div className="flex items-center justify-between mb-4">
                <h2 className="font-bold text-lg flex items-center gap-2"><FileText className="w-5 h-5" />{viewRecord.title}</h2>
                <button onClick={() => setViewRecord(null)} className="text-gray-400 hover:text-gray-600">✕</button>
              </div>
              <div className="grid grid-cols-2 gap-3 mb-4">
                <div className="bg-gray-50 rounded p-2">
                  <div className="text-xs text-gray-500">Domain</div>
                  <div className={`inline-block mt-1 text-xs font-medium px-2 py-0.5 rounded-full ${domainColor[viewRecord.record_domain] ?? 'bg-gray-100 text-gray-700'}`}>
                    {viewRecord.record_domain}
                  </div>
                </div>
                <div className="bg-gray-50 rounded p-2">
                  <div className="text-xs text-gray-500">Classification</div>
                  <div className="text-sm font-medium mt-1 text-red-700">{viewRecord.classification}</div>
                </div>
              </div>
              <div className="bg-red-50 border border-red-100 rounded-lg p-3">
                <div className="text-xs font-medium text-red-700 mb-2 flex items-center gap-1"><Lock className="w-3 h-3" />Restricted Payload (do not share)</div>
                <pre className="text-xs text-gray-700 whitespace-pre-wrap font-mono">{JSON.stringify(viewRecord.restricted_payload, null, 2)}</pre>
              </div>
              <div className="text-xs text-gray-400 mt-3">Record created: {new Date(viewRecord.created_at).toLocaleString()}</div>
            </div>
          </div>
        )}

        {/* Records table */}
        <section className="bg-white rounded-xl border shadow-sm p-4">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-semibold flex items-center gap-2"><Eye className="w-5 h-5" />Accessible Records ({records.length})</h2>
          </div>

          {records.length === 0 ? (
            <EmptyState message={canView ? "No confidential records found for your access level." : "You do not have standing access. An emergency grant may be required."} />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-gray-50 border-b">
                    <th className="p-3 text-left font-medium text-gray-600">Title</th>
                    <th className="p-3 text-left font-medium text-gray-600">Domain</th>
                    <th className="p-3 text-left font-medium text-gray-600">Classification</th>
                    <th className="p-3 text-left font-medium text-gray-600">Created</th>
                    <th className="p-3 text-left font-medium text-gray-600">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {records.map(r => (
                    <tr key={r.id} className="border-b hover:bg-gray-50">
                      <td className="p-3 font-medium">{r.title}</td>
                      <td className="p-3">
                        <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${domainColor[r.record_domain] ?? 'bg-gray-100 text-gray-700'}`}>
                          {r.record_domain}
                        </span>
                      </td>
                      <td className="p-3">
                        <span className="text-xs bg-red-50 text-red-700 font-medium px-2 py-0.5 rounded">
                          {r.classification}
                        </span>
                      </td>
                      <td className="p-3 text-gray-500 text-xs">{new Date(r.created_at).toLocaleDateString()}</td>
                      <td className="p-3">
                        <button onClick={() => setViewRecord(r)} className="text-xs bg-blue-50 text-blue-700 hover:bg-blue-100 border border-blue-200 rounded px-2 py-1 flex items-center gap-1">
                          <Eye className="w-3 h-3" />View (Audited)
                        </button>
                      </td>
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
