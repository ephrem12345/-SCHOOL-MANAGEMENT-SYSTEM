'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Send, CheckCircle2, RotateCcw, ChevronDown, ChevronUp, MessageSquare } from 'lucide-react';
import { usePortal } from '@/components/PortalContext';
import { ApiError, apiFetch } from '@/lib/api';
import { useTranslation } from '@/lib/i18n';
import { StatusBadge } from './StateViews';

interface WorkflowRow {
  id: string;
  workflow_code: string;
  workflow_type: string;
  sender_user_id?: string;
  sender_name: string;
  sender_role: string;
  recipient_user_id?: string | null;
  recipient_role: string;
  student_name?: string | null;
  title: string;
  summary: string;
  status: string;
  review_note: string | null;
  created_at: string;
}

export function WorkflowInboxPanel({
  defaultWorkflowType,
  workflowLabel,
  allowCreate = true,
  relatedStudentId,
}: {
  defaultWorkflowType?: string;
  workflowLabel?: string;
  allowCreate?: boolean;
  relatedStudentId?: string;
}) {
  const { user, hasPermission } = usePortal();
  const { t } = useTranslation('operations');
  const [workflows, setWorkflows] = useState<WorkflowRow[]>([]);
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [errStatus, setErrStatus] = useState<number | null>(null);
  const [openWorkflowId, setOpenWorkflowId] = useState<string | null>(null);
  const [responseNotes, setResponseNotes] = useState<Record<string, string>>({});

  const canUseWorkflows = hasPermission('workflows.use');

  const load = useCallback(async () => {
    if (!canUseWorkflows) {
      setWorkflows([]);
      return;
    }
    try {
      const res = await apiFetch<{ workflows: WorkflowRow[] }>('/workflows');
      setWorkflows(res.workflows);
    } catch (e2) {
      if (e2 instanceof ApiError) {
        if (e2.status === 401 || e2.status === 403) {
          setErrStatus(e2.status);
          setErr(e2.message);
        }
      }
    }
  }, [canUseWorkflows]);

  useEffect(() => {
    void load();
  }, [load]);

  const canRespondToWorkflow = (wf: WorkflowRow) => {
    if (!user || !['SUBMITTED', 'IN_REVIEW'].includes(wf.status)) return false;
    if (wf.sender_user_id && wf.sender_user_id === user.id) return false;
    if (wf.recipient_user_id) {
      if (wf.recipient_user_id === user.id) return true;
      return user.roleCode === 'DIRECTOR' && wf.recipient_role === 'DIRECTOR';
    }
    if (wf.recipient_role === user.roleCode) return true;
    if (user.roleCode === 'DIRECTOR' && wf.workflow_type !== 'SYSADMIN_TO_SECURITY_OFFICER') return true;
    if (
      user.roleCode === 'VICE_DIRECTOR' &&
      ['TEACHER_TO_ACADEMIC_AFFAIRS', 'REGISTRAR_TO_ACADEMIC_AFFAIRS', 'VICE_DIRECTOR_TO_TEACHER'].includes(wf.workflow_type)
    ) {
      return true;
    }
    return false;
  };

  const submitWorkflow = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!defaultWorkflowType) return;
    setBusy(true);
    setMsg('');
    setErr('');
    setErrStatus(null);
    try {
      const res = await apiFetch<{ workflow: WorkflowRow }>('/workflows', {
        method: 'POST',
        body: JSON.stringify({
          workflowType: defaultWorkflowType,
          relatedStudentId,
          title,
          summary,
        }),
      });
      setTitle('');
      setSummary('');
      setMsg(`${res.workflow.workflow_code} -> ${res.workflow.recipient_role}`);
      await load();
    } catch (e2) {
      if (e2 instanceof ApiError) {
        setErrStatus(e2.status);
        setErr(e2.message);
      } else {
        setErr(t('common:loadFailed'));
      }
    } finally {
      setBusy(false);
    }
  };

  const decideWorkflow = async (id: string, status: 'ACKNOWLEDGED' | 'APPROVED' | 'RETURNED') => {
    setErr('');
    setErrStatus(null);
    setMsg('');
    const customNote = (responseNotes[id] || '').trim();
    const reviewNote =
      customNote.length >= 3 ? customNote : `Marked ${status} from portal workspace.`;
    try {
      await apiFetch(`/workflows/${id}/decision`, {
        method: 'POST',
        body: JSON.stringify({ status, reviewNote }),
      });
      setResponseNotes((prev) => ({ ...prev, [id]: '' }));
      setMsg(t('common:updatedSuccess'));
      await load();
    } catch (e2) {
      if (e2 instanceof ApiError) {
        setErrStatus(e2.status);
        setErr(e2.message);
      } else {
        setErr(t('common:loadFailed'));
      }
    }
  };

  return (
    <div className="executive-card p-5 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-slate-900">{t('workflowsTitle')}</h3>
          <p className="text-xs text-slate-500">
            {t('common:records')} ({workflows.length})
          </p>
        </div>
        <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700">
          {workflows.length} {t('common:records')}
        </span>
      </div>

      {allowCreate && defaultWorkflowType && (
        <form onSubmit={submitWorkflow} className="grid grid-cols-1 md:grid-cols-3 gap-2.5 bg-slate-50 p-3 rounded-xl border border-slate-200">
          <input
            type="text"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={workflowLabel || t('common:title')}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs outline-none focus:border-indigo-500"
          />
          <input
            type="text"
            required
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            placeholder={t('common:summary')}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs outline-none focus:border-indigo-500"
          />
          <button
            type="submit"
            disabled={busy}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold px-3 py-1.5 hover:bg-indigo-700 disabled:opacity-60"
          >
            <Send className="w-3.5 h-3.5" />
            {busy ? t('common:submitting') : t('submitWorkflowBtn')}
          </button>
        </form>
      )}

      {msg && <p className="text-xs text-emerald-700 bg-emerald-50 px-3 py-2 rounded-lg">{msg}</p>}
      {err && (
        <div className="text-xs text-rose-800 bg-rose-50 border border-rose-200 px-3 py-2 rounded-lg flex flex-wrap items-center justify-between gap-2">
          <span>
            {errStatus === 401 ? t('inboxErrorSession') : err}
          </span>
          {errStatus === 401 && (
            <Link href="/login" className="font-semibold underline text-rose-900">
              {t('auth:signInBtn')}
            </Link>
          )}
        </div>
      )}

      {workflows.length === 0 ? (
        <p className="text-xs text-slate-400 py-2">{t('common:emptyDescription')}</p>
      ) : (
        <div className="space-y-2 max-h-96 overflow-y-auto">
          {workflows.slice(0, 12).map((wf) => {
            const isExpanded = openWorkflowId === wf.id;
            const allowRespond = canRespondToWorkflow(wf);
            return (
              <div key={wf.id} className="rounded-xl border border-slate-100 bg-slate-50/70 p-3 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-[11px] font-semibold text-indigo-600">{wf.workflow_code}</span>
                      <StatusBadge status={wf.status} />
                      <span className="text-[11px] text-slate-400">
                        {wf.sender_role} → {wf.recipient_role}
                      </span>
                    </div>
                    <div className="font-semibold text-slate-900 mt-0.5">{wf.title}</div>
                    <div className="text-slate-600 truncate">{wf.summary}</div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setOpenWorkflowId(isExpanded ? null : wf.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-slate-700 font-semibold hover:bg-slate-100"
                    >
                      <MessageSquare className="w-3 h-3" />
                      {allowRespond ? t('workflowRespondBtn') : t('workflowOpenBtn')}
                      {isExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                    </button>
                    {allowRespond && (
                      <>
                        <button
                          type="button"
                          onClick={() => decideWorkflow(wf.id, 'ACKNOWLEDGED')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 font-semibold hover:bg-emerald-100"
                        >
                          <CheckCircle2 className="w-3 h-3" /> {t('common:acknowledge')}
                        </button>
                        <button
                          type="button"
                          onClick={() => decideWorkflow(wf.id, 'RETURNED')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 text-amber-700 font-semibold hover:bg-amber-100"
                        >
                          <RotateCcw className="w-3 h-3" /> {t('common:back')}
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {isExpanded && (
                  <div className="pt-2 border-t border-slate-200 space-y-2">
                    <p className="text-slate-700 whitespace-pre-wrap">{wf.summary}</p>
                    <div className="text-[11px] text-slate-500">
                      {t('common:from')}: <strong>{wf.sender_name}</strong> ({wf.sender_role})
                      {wf.student_name && ` • ${wf.student_name}`}
                    </div>
                    {wf.review_note && (
                      <div className="rounded-lg bg-white border border-slate-200 p-2 text-slate-700">
                        <span className="font-semibold">{t('common:status')}:</span> {wf.review_note}
                      </div>
                    )}
                    {allowRespond && (
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="text"
                          value={responseNotes[wf.id] ?? ''}
                          onChange={(e) => setResponseNotes((prev) => ({ ...prev, [wf.id]: e.target.value }))}
                          placeholder={t('workflowResponsePlaceholder')}
                          className="flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-indigo-500"
                        />
                        <button
                          type="button"
                          onClick={() => decideWorkflow(wf.id, 'APPROVED')}
                          className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white font-semibold hover:bg-indigo-700"
                        >
                          {t('common:approve')}
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
