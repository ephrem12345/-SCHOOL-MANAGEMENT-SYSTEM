'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Send, CheckCircle2, RotateCcw } from 'lucide-react';
import { ApiError, apiFetch } from '@/lib/api';
import { useTranslation } from '@/lib/i18n';
import { StatusBadge } from './StateViews';

interface WorkflowRow {
  id: string;
  workflow_code: string;
  workflow_type: string;
  sender_name: string;
  sender_role: string;
  recipient_role: string;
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
  const { t: tr } = useTranslation('operations');
  const [workflows, setWorkflows] = useState<WorkflowRow[]>([]);
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await apiFetch<{ workflows: WorkflowRow[] }>('/workflows');
      setWorkflows(res.workflows);
    } catch {
      // Ignore if role does not hold workflows.use
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const submitWorkflow = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!defaultWorkflowType) return;
    setBusy(true);
    setMsg('');
    setErr('');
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
      setErr(e2 instanceof ApiError ? e2.message : tr('common:loadFailed'));
    } finally {
      setBusy(false);
    }
  };

  const decideWorkflow = async (id: string, status: 'ACKNOWLEDGED' | 'APPROVED' | 'RETURNED') => {
    setErr('');
    try {
      await apiFetch(`/workflows/${id}/decision`, {
        method: 'POST',
        body: JSON.stringify({ status, reviewNote: `Marked ${status} from portal workspace.` }),
      });
      await load();
    } catch (e2) {
      setErr(e2 instanceof ApiError ? e2.message : tr('common:loadFailed'));
    }
  };

  return (
    <div className="executive-card p-5 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-slate-900">{tr('workflowsTitle')}</h3>
          <p className="text-xs text-slate-500">
            {tr('common:records')} ({workflows.length})
          </p>
        </div>
        <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700">
          {workflows.length} {tr('common:records')}
        </span>
      </div>

      {allowCreate && defaultWorkflowType && (
        <form onSubmit={submitWorkflow} className="grid grid-cols-1 md:grid-cols-3 gap-2.5 bg-slate-50 p-3 rounded-xl border border-slate-200">
          <input
            type="text"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={workflowLabel || tr('common:title')}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs outline-none focus:border-indigo-500"
          />
          <input
            type="text"
            required
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            placeholder={tr('common:summary')}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs outline-none focus:border-indigo-500"
          />
          <button
            type="submit"
            disabled={busy}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold px-3 py-1.5 hover:bg-indigo-700 disabled:opacity-60"
          >
            <Send className="w-3.5 h-3.5" />
            {busy ? tr('common:submitting') : tr('submitWorkflowBtn')}
          </button>
        </form>
      )}

      {msg && <p className="text-xs text-emerald-700 bg-emerald-50 px-3 py-2 rounded-lg">{msg}</p>}
      {err && <p className="text-xs text-rose-700 bg-rose-50 px-3 py-2 rounded-lg">{err}</p>}

      {workflows.length === 0 ? (
        <p className="text-xs text-slate-400 py-2">{tr('common:emptyDescription')}</p>
      ) : (
        <div className="space-y-2 max-h-64 overflow-y-auto">
          {workflows.slice(0, 8).map((wf) => (
            <div key={wf.id} className="rounded-xl border border-slate-100 bg-slate-50/70 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[11px] font-semibold text-indigo-600">{wf.workflow_code}</span>
                  <StatusBadge status={wf.status} />
                  <span className="text-[11px] text-slate-400">
                    {wf.sender_role} → {wf.recipient_role}
                  </span>
                </div>
                <div className="font-semibold text-slate-900 mt-0.5">{wf.title}</div>
                <div className="text-slate-600 truncate">{wf.summary}</div>
              </div>
              {wf.status === 'SUBMITTED' && (
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => decideWorkflow(wf.id, 'ACKNOWLEDGED')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 font-semibold hover:bg-emerald-100"
                  >
                    <CheckCircle2 className="w-3 h-3" /> {tr('common:acknowledge')}
                  </button>
                  <button
                    type="button"
                    onClick={() => decideWorkflow(wf.id, 'RETURNED')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 text-amber-700 font-semibold hover:bg-amber-100"
                  >
                    <RotateCcw className="w-3 h-3" /> {tr('common:back')}
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
