'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, XCircle, RotateCcw, Clock, FileText, ShieldAlert } from 'lucide-react';
import { PortalShell } from '@/components/PortalShell';
import { EmptyState, ErrorState, LoadingState, StatusBadge } from '@/components/StateViews';
import { usePortal } from '@/components/PortalContext';
import { ApiError, apiFetch } from '@/lib/api';
import { formatEtbCurrency, formatSchoolDate } from '@/lib/ethiopianCalendar';
import { useTranslation } from '@/lib/i18n';

interface ApprovalHistoryRow {
  id: string;
  actor_name: string;
  from_status: string | null;
  to_status: string;
  action: string;
  reason: string;
  step_up_verified: boolean;
  created_at: string;
}

interface ApprovalItem {
  id: string;
  request_code: string;
  requester_id: string;
  requester_name: string;
  department_name: string;
  request_type: string;
  title: string;
  description: string;
  amount_etb: string | null;
  data_classification: string;
  supporting_docs: Array<{ name: string; verified?: boolean }>;
  current_stage: string;
  status: string;
  decision_reason: string | null;
  submitted_at: string;
  history: ApprovalHistoryRow[];
}

export default function ApprovalCenterPage() {
  const { user, language, calendarMode, requestStepUp } = usePortal();
  const { t } = useTranslation('operations');

  const [approvals, setApprovals] = useState<ApprovalItem[]>([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [selected, setSelected] = useState<ApprovalItem | null>(null);
  const [decisionType, setDecisionType] = useState<
    'APPROVED' | 'REJECTED' | 'RETURNED_FOR_CORRECTION'
  >('APPROVED');
  const [reason, setReason] = useState('');
  const [actionError, setActionError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [amendTarget, setAmendTarget] = useState<ApprovalItem | null>(null);
  const [amendType, setAmendType] = useState<'AMENDMENT' | 'REVERSAL'>('AMENDMENT');
  const [amendReason, setAmendReason] = useState('');

  const loadApprovals = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : '';
      const res = await apiFetch<{ approvals: ApprovalItem[] }>(`/approvals${qs}`);
      setApprovals(res.approvals);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load approval requests.');
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    loadApprovals();
  }, [loadApprovals]);

  const executeDecision = async (item: ApprovalItem, dec: typeof decisionType, text: string) => {
    setSubmitting(true);
    setActionError('');
    try {
      await apiFetch(`/approvals/${item.id}/decision`, {
        method: 'POST',
        body: JSON.stringify({ decision: dec, reason: text }),
      });
      setSelected(null);
      setReason('');
      await loadApprovals();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'STEP_UP_REQUIRED') {
        requestStepUp(() => executeDecision(item, dec, text));
      } else {
        setActionError(err instanceof ApiError ? err.message : 'Decision submission failed.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const executeAmendment = async (item: ApprovalItem, type: 'AMENDMENT' | 'REVERSAL', text: string) => {
    setSubmitting(true);
    setActionError('');
    try {
      await apiFetch(`/approvals/${item.id}/amend`, {
        method: 'POST',
        body: JSON.stringify({ actionType: type, reason: text }),
      });
      setAmendTarget(null);
      setAmendReason('');
      await loadApprovals();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'STEP_UP_REQUIRED') {
        requestStepUp(() => executeAmendment(item, type, text));
      } else {
        setActionError(err instanceof ApiError ? err.message : 'Amendment request failed.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <PortalShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">{t('approvalsQueueTitle')}</h1>
            <p className="text-xs text-slate-500 mt-1">
              {t('pendingApprovals')} • {t('common:stepUpModalTitle')}
            </p>
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700"
          >
            <option value="">{t('common:allStatuses')}</option>
            <option value="PENDING">{t('common:pending')}</option>
            <option value="UNDER_REVIEW">{t('common:needsReview')}</option>
            <option value="APPROVED">{t('common:approved')}</option>
            <option value="REJECTED">{t('common:rejected')}</option>
            <option value="RETURNED_FOR_CORRECTION">{t('common:back')}</option>
          </select>
        </div>

        {loading && <LoadingState />}
        {!loading && error && <ErrorState message={error} onRetry={loadApprovals} />}
        {!loading && !error && approvals.length === 0 && (
          <EmptyState />
        )}

        <div className="space-y-4">
          {approvals.map((item) => {
            const isOwnRequest = item.requester_id === user?.id;
            const isFinal = ['APPROVED', 'REJECTED', 'CANCELLED'].includes(item.status);
            return (
              <div key={item.id} className="executive-card p-6 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-indigo-600 bg-indigo-50 px-2.5 py-0.5 rounded-lg">
                        {item.request_code}
                      </span>
                      <span className="text-xs font-semibold text-slate-500">
                        {item.request_type.replace(/_/g, ' ')} • {item.department_name}
                      </span>
                      <StatusBadge status={item.status} />
                      <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-slate-100 text-slate-600">
                        {item.data_classification}
                      </span>
                    </div>
                    <h3 className="text-base font-bold text-slate-900">{item.title}</h3>
                    <p className="text-xs text-slate-600 max-w-3xl">{item.description}</p>
                  </div>

                  <div className="text-right">
                    {item.amount_etb && (
                      <div className="text-lg font-bold text-slate-900">
                        {formatEtbCurrency(item.amount_etb, language)}
                      </div>
                    )}
                    <div className="text-[11px] text-slate-500">
                      By {item.requester_name} •{' '}
                      {formatSchoolDate(item.submitted_at, calendarMode, language)}
                    </div>
                  </div>
                </div>

                {item.supporting_docs?.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    {item.supporting_docs.map((doc) => (
                      <span
                        key={doc.name}
                        className="inline-flex items-center gap-1.5 text-xs bg-slate-50 border border-slate-200 px-3 py-1 rounded-lg text-slate-700"
                      >
                        <FileText className="w-3.5 h-3.5 text-indigo-500" />
                        {doc.name}
                      </span>
                    ))}
                  </div>
                )}

                {/* Immutable Decision History */}
                <div className="bg-slate-50 rounded-xl p-3.5 space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5" /> Audit Trail ({item.history.length} events)
                  </div>
                  {item.history.map((h) => (
                    <div key={h.id} className="text-xs text-slate-700 flex flex-wrap justify-between gap-2">
                      <span>
                        <strong>{h.actor_name}</strong> [{h.action}] — {h.reason}
                        {h.step_up_verified && (
                          <span className="ml-2 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700">
                            Step-Up Verified
                          </span>
                        )}
                      </span>
                      <span className="text-slate-400">
                        {formatSchoolDate(h.created_at, calendarMode, language)}
                      </span>
                    </div>
                  ))}
                </div>

                {/* Action Buttons */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
                  {isOwnRequest ? (
                    <div className="inline-flex items-center gap-2 text-xs text-amber-700 bg-amber-50 px-3 py-1.5 rounded-xl">
                      <ShieldAlert className="w-4 h-4" />
                      Separation of Duties: You cannot approve or decide your own request.
                    </div>
                  ) : !isFinal ? (
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setSelected(item);
                          setDecisionType('APPROVED');
                          setActionError('');
                        }}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700"
                      >
                        <CheckCircle2 className="w-4 h-4" /> {t('common:approve')}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSelected(item);
                          setDecisionType('RETURNED_FOR_CORRECTION');
                          setActionError('');
                        }}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-500 text-white text-xs font-semibold hover:bg-amber-600"
                      >
                        <RotateCcw className="w-4 h-4" /> {t('common:back')}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSelected(item);
                          setDecisionType('REJECTED');
                          setActionError('');
                        }}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700"
                      >
                        <XCircle className="w-4 h-4" /> {t('common:reject')}
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between w-full">
                      <span className="text-xs text-slate-500">
                        Finalized records are locked. Changes require an audited amendment or reversal.
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setAmendTarget(item);
                          setActionError('');
                        }}
                        className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        Initiate Amendment / Reversal
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Decision Confirmation Modal */}
      {selected && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl space-y-4">
            <h3 className="text-lg font-bold text-slate-900">
              Confirm {decisionType.replace(/_/g, ' ')} — {selected.request_code}
            </h3>
            <p className="text-xs text-slate-600">{selected.title}</p>
            <textarea
              rows={3}
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Provide mandatory official justification (minimum 5 characters)..."
              className="w-full rounded-xl border border-slate-200 p-3 text-sm outline-none focus:border-indigo-500"
            />
            {actionError && (
              <p className="text-xs text-rose-600 bg-rose-50 px-3 py-2 rounded-lg">
                {actionError}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="px-4 py-2 rounded-xl text-xs font-medium text-slate-600 hover:bg-slate-100"
              >
                {t('common:cancel')}
              </button>
              <button
                type="button"
                disabled={submitting || reason.trim().length < 5}
                onClick={() => executeDecision(selected, decisionType, reason.trim())}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {submitting ? t('common:submitting') : t('common:confirm')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Amendment / Reversal Modal */}
      {amendTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl space-y-4">
            <h3 className="text-lg font-bold text-slate-900">
              Amendment / Reversal — {amendTarget.request_code}
            </h3>
            <select
              value={amendType}
              onChange={(e) => setAmendType(e.target.value as 'AMENDMENT' | 'REVERSAL')}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
            >
              <option value="AMENDMENT">Amendment Workflow</option>
              <option value="REVERSAL">Reversal Workflow</option>
            </select>
            <textarea
              rows={3}
              value={amendReason}
              onChange={(e) => setAmendReason(e.target.value)}
              placeholder="Explain why an amendment or reversal is required (min 10 chars)..."
              className="w-full rounded-xl border border-slate-200 p-3 text-sm outline-none focus:border-indigo-500"
            />
            {actionError && (
              <p className="text-xs text-rose-600 bg-rose-50 px-3 py-2 rounded-lg">
                {actionError}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAmendTarget(null)}
                className="px-4 py-2 rounded-xl text-xs font-medium text-slate-600 hover:bg-slate-100"
              >
                {t('common:cancel')}
              </button>
              <button
                type="button"
                disabled={submitting || amendReason.trim().length < 10}
                onClick={() => executeAmendment(amendTarget, amendType, amendReason.trim())}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {t('common:submit')}
              </button>
            </div>
          </div>
        </div>
      )}
    </PortalShell>
  );
}
